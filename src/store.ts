import { DatabaseSync } from 'node:sqlite';
import { mkdirSync,readFileSync,existsSync,openSync,writeSync,fsyncSync,closeSync,renameSync,unlinkSync,copyFileSync,chmodSync,constants } from 'node:fs';
import { join,resolve } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { postSchema,idSchema,type Post,type ParsedImport,type LibraryItem,type Annotation } from './domain.ts';
import { reconstruct } from './threads.ts';
import { MAX_ASSET_BYTES,inspectAssetFile,verifyAssetFile } from './security.ts';
import {xPostId,linkedPostIds} from './x-post.ts';
import {citationOwners} from './citation-owners.ts';
import {postTextRuns} from './post-links.ts';
export class Store {
 db:DatabaseSync;dir:string;private inTransaction=false;
 constructor(dir=process.env.MARGIN_DATA_DIR||join(process.cwd(),'data')){
 this.dir=resolve(/* turbopackIgnore: true */ dir);mkdirSync(this.dir,{recursive:true,mode:0o700});mkdirSync(join(this.dir,'assets'),{recursive:true,mode:0o700});this.db=new DatabaseSync(join(this.dir,'margin.sqlite'));this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
 this.db.function('x_post_id',{deterministic:true},value=>typeof value==='string'?xPostId(value)||null:null);
 this.db.exec(`CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS authors(id TEXT PRIMARY KEY,name TEXT NOT NULL,handle TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY,author_id TEXT REFERENCES authors(id),text TEXT NOT NULL,document TEXT NOT NULL,reply_to TEXT,quote_id TEXT,inferred_reply_to TEXT,published_at TEXT,updated_at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS reply_idx ON posts(reply_to);
 CREATE TABLE IF NOT EXISTS bookmarks(id TEXT PRIMARY KEY,saved_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'unread',queued INTEGER NOT NULL DEFAULT 0,favorite INTEGER NOT NULL DEFAULT 0,hidden INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,progress REAL NOT NULL DEFAULT 0,position REAL NOT NULL DEFAULT 0,collection TEXT NOT NULL DEFAULT '',tags TEXT NOT NULL DEFAULT '[]');
 CREATE TABLE IF NOT EXISTS annotations(id TEXT PRIMARY KEY,post_id TEXT NOT NULL REFERENCES posts(id),quote TEXT NOT NULL,start INTEGER,end INTEGER,note TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sources(hash TEXT PRIMARY KEY,name TEXT NOT NULL,format TEXT NOT NULL,document TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS imports(id TEXT PRIMARY KEY,source_hash TEXT NOT NULL REFERENCES sources(hash),created_at TEXT NOT NULL,report TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS assets(hash TEXT PRIMARY KEY,mime TEXT NOT NULL,size INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS remote_assets(url TEXT PRIMARY KEY,hash TEXT NOT NULL REFERENCES assets(hash));
 CREATE TABLE IF NOT EXISTS articles(url TEXT PRIMARY KEY,title TEXT NOT NULL,text TEXT NOT NULL,byline TEXT,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,url TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,error TEXT,lease_until INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,UNIQUE(kind,url));
 CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED,text,author,articles,tokenize='unicode61');
 INSERT OR IGNORE INTO migrations(version) VALUES(1);`);
 if(!this.db.prepare('SELECT version FROM migrations WHERE version=2').get())this.transaction(()=>{if(this.db.prepare('SELECT version FROM migrations WHERE version=2').get())return;for(const p of this.allPosts())this.index(p);this.db.prepare('INSERT INTO migrations(version) VALUES(2)').run();});
 if(!this.db.prepare('SELECT version FROM migrations WHERE version=3').get())this.transaction(()=>{if(this.db.prepare('SELECT version FROM migrations WHERE version=3').get())return;for(const p of this.allPosts())this.index(p);this.db.prepare('INSERT INTO migrations(version) VALUES(3)').run();});
 // Newly recognized punctuation boundaries expose original URLs in old posts.
 if(!this.db.prepare('SELECT version FROM migrations WHERE version=4').get())this.transaction(()=>{if(this.db.prepare('SELECT version FROM migrations WHERE version=4').get())return;for(const p of this.allPosts())this.index(p);this.db.prepare('INSERT INTO migrations(version) VALUES(4)').run();});
 // Source replacement characters can follow a known original-URL entity.
 if(!this.db.prepare('SELECT version FROM migrations WHERE version=5').get())this.transaction(()=>{if(this.db.prepare('SELECT version FROM migrations WHERE version=5').get())return;for(const p of this.allPosts())this.index(p);this.db.prepare('INSERT INTO migrations(version) VALUES(5)').run();});
 }
 transaction<T>(fn:()=>T):T {if(this.inTransaction)return fn();this.db.exec('BEGIN IMMEDIATE');this.inTransaction=true;try{const result=fn();this.db.exec('COMMIT');return result;}catch(e){this.db.exec('ROLLBACK');throw e;}finally{this.inTransaction=false;}}
 getPost(id:string):Post|undefined{const row=this.db.prepare('SELECT document FROM posts WHERE id=?').get(id);return row?postSchema.parse(JSON.parse(String(row.document))):undefined;}
 allPosts():Post[]{return this.db.prepare('SELECT document FROM posts').all().map(r=>postSchema.parse(JSON.parse(String(r.document))));}
 component(id:string):Post[]{return this.db.prepare(`WITH RECURSIVE connected(id) AS (SELECT id FROM posts WHERE id=? UNION SELECT p.id FROM posts p JOIN connected c JOIN posts parent ON parent.id=c.id WHERE p.author_id IS NOT NULL AND p.author_id=parent.author_id AND (p.reply_to=parent.id OR parent.reply_to=p.id OR p.reply_to IS NULL AND p.inferred_reply_to=parent.id OR parent.reply_to IS NULL AND parent.inferred_reply_to=p.id)) SELECT document FROM posts WHERE id IN connected LIMIT 5001`).all(id).map(r=>postSchema.parse(JSON.parse(String(r.document))));}
 citing(id:string){return this.db.prepare(`WITH RECURSIVE citing(id) AS (SELECT id FROM posts WHERE id=? UNION SELECT p.id FROM posts p JOIN citing c JOIN posts current ON current.id=c.id WHERE p.quote_id=c.id OR p.reply_to=c.id OR EXISTS(SELECT 1 FROM json_each(p.document,'$.embeddedIds') WHERE value=c.id) OR EXISTS(SELECT 1 FROM json_each(p.document,'$.links') WHERE x_post_id(value)=c.id) OR p.author_id IS NOT NULL AND p.author_id=current.author_id AND (current.reply_to=p.id OR p.reply_to IS NULL AND p.inferred_reply_to=current.id OR current.reply_to IS NULL AND current.inferred_reply_to=p.id)) SELECT id FROM citing LIMIT 5001`).all(id);}

 index(p:Post){const articleText=p.links.map(url=>this.db.prepare('SELECT text FROM articles WHERE url=?').get(url)?.text||'').join('\n'),originalUrls=postTextRuns(p.text,p.linkEntities).filter(run=>run.href&&run.text!==p.text.slice(run.start,run.end)).map(run=>run.text);this.db.prepare('DELETE FROM search WHERE id=?').run(p.id);this.db.prepare('INSERT INTO search(id,text,author,articles) VALUES(?,?,?,?)').run(p.id,[p.title||'',p.text,...originalUrls,p.quoteSnapshot?.text||''].join('\n'),`${p.author?.name||''} ${p.author?.handle||''}`,articleText);}
 import(parsed:ParsedImport,name:string){
 const canonical=JSON.stringify(parsed);const hash=createHash('sha256').update(canonical).digest('hex');let enriched=0,skipped=0;
 const report=this.transaction(()=>{
 this.db.prepare('INSERT OR IGNORE INTO sources VALUES(?,?,?,?,?)').run(hash,name.slice(0,300),parsed.format,canonical,new Date().toISOString());
 const unique=new Map<string,Post>();for(const p of parsed.posts){const prior=unique.get(p.id);if(!prior||rank(p.capture)>=rank(prior.capture))unique.set(p.id,p);}
 for(const incoming of unique.values()){
 const old=this.getPost(incoming.id);let p=incoming.linkEntities?{...incoming,linkEntities:[...new Map(incoming.linkEntities.map(entity=>[entity.shortUrl,entity])).values()]}:incoming;
 if(old){skipped++;const richer=rank(incoming.capture)>rank(old.capture)||(incoming.capture===old.capture&&incoming.text&&incoming.text!==old.text);p={...old,...(richer?incoming:{}),author:incoming.author||old.author,replyTo:incoming.replyTo||old.replyTo,quoteId:incoming.quoteId||old.quoteId,linkEntities:incoming.linkEntities||old.linkEntities?[...new Map([...(old.linkEntities||[]),...(incoming.linkEntities||[])].map(e=>[e.shortUrl,e])).values()]:undefined,embeddedIds:incoming.embeddedIds||old.embeddedIds?[...new Set([...(old.embeddedIds||[]),...(incoming.embeddedIds||[])])]:undefined,quoteSnapshot:incoming.quoteSnapshot||old.quoteSnapshot,inferredReplyTo:incoming.inferredReplyTo||old.inferredReplyTo,conversationId:incoming.conversationId||old.conversationId,capturedFor:incoming.capturedFor||old.capturedFor?[...new Set([...(old.capturedFor||[]),...(incoming.capturedFor||[])])]:undefined,threadComplete:old.threadComplete||incoming.threadComplete,media:mergeMedia(old.media,incoming.media,url=>String(this.db.prepare('SELECT hash FROM remote_assets WHERE url=?').get(url)?.hash||'')||undefined),links:[...new Set([...old.links,...incoming.links])]};if(JSON.stringify(p)!==JSON.stringify(old))enriched++;}
 p=postSchema.parse(p);
 if(p.author)this.db.prepare('INSERT INTO authors VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,handle=excluded.handle').run(p.author.id,p.author.name,p.author.handle);
 this.db.prepare('INSERT INTO posts VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET author_id=excluded.author_id,text=excluded.text,document=excluded.document,reply_to=excluded.reply_to,quote_id=excluded.quote_id,inferred_reply_to=excluded.inferred_reply_to,published_at=excluded.published_at,updated_at=excluded.updated_at').run(p.id,p.author?.id||null,p.text,JSON.stringify(p),p.replyTo,p.quoteId,p.inferredReplyTo,p.publishedAt,new Date().toISOString());this.index(p);
 }
 for(const id of parsed.bookmarkIds)this.db.prepare('INSERT OR IGNORE INTO bookmarks(id,saved_at) VALUES(?,?)').run(id,new Date().toISOString());
 const missing=parsed.bookmarkIds.filter(id=>!this.getPost(id)||this.getPost(id)?.capture==='missing');
 const incompleteText=[...unique.values()].filter(p=>p.capture==='partial').map(p=>p.id);const result={incompleteText,format:parsed.format,discovered:parsed.bookmarkIds.length,records:unique.size,inserted:unique.size-skipped,enriched,skipped,duplicates:parsed.duplicates,missing,issues:parsed.issues,status:missing.length||incompleteText.length||parsed.issues.length?'partial':'succeeded'};
 this.db.prepare('INSERT INTO imports VALUES(?,?,?,?)').run(randomUUID(),hash,new Date().toISOString(),JSON.stringify(result));return result;
 });return report;
 }
 health(){
  const missing=this.db.prepare(`SELECT b.id FROM bookmarks b LEFT JOIN posts p ON p.id=b.id WHERE p.id IS NULL OR json_extract(p.document,'$.capture')='missing'`).all().map(r=>String(r.id));
  const hasJobControl=!!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='job_control'").get();
  const cooldownUntil=hasJobControl?Number(this.db.prepare("SELECT value FROM job_control WHERE key='x-next-request'").get()?.value||0):0;
  return {
   unverifiedEndings:Number(this.db.prepare("SELECT count(*) AS n FROM bookmarks b LEFT JOIN posts p ON p.id=b.id WHERE p.id IS NULL OR COALESCE(json_extract(p.document,'$.threadComplete'),0)!=1").get()!.n),
   bookmarks:Number(this.db.prepare('SELECT count(*) AS n FROM bookmarks').get()!.n),
   posts:Number(this.db.prepare('SELECT count(*) AS n FROM posts').get()!.n),
   missing,
   partial:Number(this.db.prepare("SELECT count(*) AS n FROM posts WHERE json_extract(document,'$.capture')='partial'").get()!.n),
   unarchivedMedia:this.allPosts().reduce((n,p)=>n+p.media.filter(m=>{const hash=m.hash||String(m.url?this.db.prepare('SELECT hash FROM remote_assets WHERE url=?').get(m.url)?.hash||'':'');const row=hash?this.db.prepare('SELECT mime FROM assets WHERE hash=?').get(hash):undefined;return !row||!existsSync(join(this.dir,'assets',hash))||m.type==='video'&&!String(row.mime).startsWith('video/');}).length,0),
   unreadCount:Number(this.db.prepare("SELECT count(*) AS n FROM bookmarks WHERE hidden=0 AND status!='completed'").get()!.n),
   hiddenCount:Number(this.db.prepare('SELECT count(*) AS n FROM bookmarks WHERE hidden=1').get()!.n),
   archivedAssets:Number(this.db.prepare('SELECT count(*) AS n FROM assets').get()!.n),
   cooldownUntil,
   jobs:this.db.prepare('SELECT status,count(*) AS n FROM jobs GROUP BY status').all()
  };
 }
 list(options:{q?:string;view?:string;status?:string;readState?:string;collection?:string;tag?:string;author?:string;type?:string;after?:string;before?:string;sort?:string;page?:number}={}){
 const clauses:string[]=[],args:(string|number)[]=[];let matching:Map<string,string>|undefined;
 if(options.q){const tokens=options.q.match(/[\p{L}\p{N}_]+/gu)?.slice(0,20)||[];if(!tokens.length)return {items:[],total:0,page:1};const query=tokens.map(t=>`"${t}"*`).join(' AND ');const hits=this.db.prepare('SELECT id,snippet(search,-1,\'\',\'\',\' … \',24) AS snippet FROM search WHERE search MATCH ? LIMIT 5000').all(query);if(!hits.length)return {items:[],total:0,page:1};matching=new Map();
 const strings=(raw:unknown):string[]=>{const value=JSON.parse(String(raw||'[]'));if(!Array.isArray(value)||value.some(v=>typeof v!=='string'))throw new Error('Invalid archived relationship metadata');return value;};
 const nullable=(value:unknown)=>value===null?null:String(value);
 const records=this.db.prepare("SELECT id,author_id,reply_to,inferred_reply_to,quote_id,json_extract(document,'$.embeddedIds') embedded_ids,json_extract(document,'$.links') links,json_extract(document,'$.capturedFor') captured_for FROM posts").all().map(row=>({id:String(row.id),authorId:nullable(row.author_id),replyTo:nullable(row.reply_to),inferredReplyTo:nullable(row.inferred_reply_to),quoteId:nullable(row.quote_id),embeddedIds:strings(row.embedded_ids),links:strings(row.links),capturedFor:strings(row.captured_for)}));
 const owners=citationOwners(records,new Set(this.db.prepare('SELECT id FROM bookmarks').all().map(row=>String(row.id))));
 for(const hit of hits)for(const owner of owners(String(hit.id)))matching.set(owner,String(hit.snippet));
 if(!matching.size)return {items:[],total:0,page:1};clauses.push('b.id IN (SELECT value FROM json_each(?))');args.push(JSON.stringify([...matching.keys()]));}
 const view=options.view||'library';if(view==='hidden')clauses.push('b.hidden=1');else clauses.push('b.hidden=0');if(view==='archive')clauses.push('b.archived=1');else if(view!=='library'&&view!=='hidden')clauses.push('b.archived=0');if(view==='queue')clauses.push('b.queued=1');if(view==='favorites')clauses.push('b.favorite=1');
 if(options.readState==='read')clauses.push("b.status='completed'");else if(options.readState==='unread')clauses.push("b.status!='completed'");
 if(options.status){clauses.push('b.status=?');args.push(options.status);}if(options.collection){clauses.push('b.collection=?');args.push(options.collection);}if(options.tag){clauses.push('EXISTS (SELECT 1 FROM json_each(b.tags) WHERE value=?)');args.push(options.tag);}if(options.author){clauses.push('p.author_id IN (SELECT id FROM authors WHERE handle LIKE ? OR name LIKE ?)');args.push(`%${options.author}%`,`%${options.author}%`);}if(options.after){clauses.push('p.published_at>=?');args.push(options.after);}if(options.before){clauses.push('p.published_at<=?');args.push(options.before+'T23:59:59Z');}
 if(options.type==='media')clauses.push("json_array_length(json_extract(p.document,'$.media'))>0");if(options.type==='article')clauses.push("json_array_length(json_extract(p.document,'$.links'))>0");if(options.type==='thread')clauses.push('p.reply_to IS NOT NULL OR p.inferred_reply_to IS NOT NULL OR EXISTS(SELECT 1 FROM posts c WHERE (c.reply_to=p.id OR c.inferred_reply_to=p.id) AND c.author_id=p.author_id)');
 const where=clauses.join(' AND ');const total=Number(this.db.prepare(`SELECT count(*) AS n FROM bookmarks b LEFT JOIN posts p ON p.id=b.id WHERE ${where}`).get(...args)!.n);const page=Number.isFinite(options.page)?Math.max(1,Math.min(100000,Math.floor(options.page!))):1;const order=options.sort==='published'?'p.published_at DESC':options.sort==='oldest'?'b.saved_at ASC,b.rowid ASC':'b.saved_at DESC,b.rowid DESC';
 const items=this.db.prepare(`SELECT b.* FROM bookmarks b LEFT JOIN posts p ON p.id=b.id WHERE ${where} ORDER BY ${order} LIMIT 24 OFFSET ?`).all(...args,(page-1)*24).map(r=>this.item(r,matching?.get(String(r.id))));return {items,total,page};
 }
 item(r:Record<string,unknown>,snippet?:string):LibraryItem {const p=this.getPost(String(r.id))||postSchema.parse({id:r.id,capture:'missing'});return {...p,status:String(r.status),queued:Boolean(r.queued),favorite:Boolean(r.favorite),hidden:Boolean(r.hidden),archived:Boolean(r.archived),progress:Number(r.progress),position:Number(r.position),collection:String(r.collection),tags:JSON.parse(String(r.tags)),savedAt:String(r.saved_at),threadCount:this.component(p.id).length||1,snippet};}
 private readingThread(id:string){
  const group=this.component(id),ids=new Set(group.map(p=>p.id)),boundaries=new Map<string,Post>();
  // A known parent by another author explains the boundary; it does not join
  // the author's thread. Passing it to reconstruction avoids a false gap.
  for(const post of group){const parentId=post.replyTo||post.inferredReplyTo;if(!parentId||ids.has(parentId))continue;const parent=this.getPost(parentId);if(parent&&(!parent.author||!post.author||parent.author.id!==post.author.id))boundaries.set(parent.id,parent);}
  return {group,thread:reconstruct([...group,...boundaries.values()],id)};
 }
 private buildReader(id:string,verifyAssets:boolean){
  idSchema.parse(id);const r=this.db.prepare('SELECT * FROM bookmarks WHERE id=?').get(id);if(!r)throw new Error('Bookmark not found');
  const {group,thread}=this.readingThread(id);if(group.length>5000)thread.warnings.push('Thread exceeds the 5,000-post display limit.');
  const bookmarkPost=this.getPost(id),owner=bookmarkPost?.author?.id,seen=new Set(group.map(p=>p.id));
  const context=this.db.prepare("SELECT document FROM posts WHERE author_id=? AND EXISTS(SELECT 1 FROM json_each(document,'$.capturedFor') WHERE value=?) LIMIT 5001").all(owner||'',id).map(row=>postSchema.parse(JSON.parse(String(row.document)))).filter(p=>!seen.has(p.id)&&(p.replyTo||p.inferredReplyTo)&&(!bookmarkPost?.conversationId||!p.conversationId||bookmarkPost.conversationId===p.conversationId));
  const fragments:ReturnType<typeof reconstruct>[]=[];
  for(const p of context){if(seen.has(p.id))continue;const fragment=reconstruct(context,p.id);fragments.push(fragment);for(const member of fragment.posts)seen.add(member.id);}
  if(context.length>5000)thread.warnings.push('Additional source context exceeds the 5,000-post display limit.');
  const displayed=[...thread.posts,...fragments.flatMap(f=>f.posts)],displayedIds=new Set(displayed.map(p=>p.id));
  const replyContext=(post:Post,members:Set<string>)=>post.replyTo&&!members.has(post.replyTo)?post.replyTo:undefined;
  if(fragments.length)thread.warnings.push(`${fragments.length} additional captured fragment(s) have missing relationships. They are shown separately, without an invented connection.`);
  const quoted:(Post&{authorContextIds?:string[];replyContextId?:string})[]=[],quoteQueue=[...new Set(displayed.flatMap(p=>[p.quoteId,replyContext(p,displayedIds),...(p.embeddedIds||[]),...linkedPostIds(p)]).filter((id):id is string=>!!id))],quoteSeen=new Set<string>();
  for(let index=0;index<quoteQueue.length&&quoted.length<5000;index++){const quoteId=quoteQueue[index];if(quoteSeen.has(quoteId))continue;quoteSeen.add(quoteId);const quote=this.getPost(quoteId);if(!quote)continue;const members=this.readingThread(quote.id).thread.posts,context=members.map(p=>p.id).filter(id=>id!==quote.id),replyContextId=replyContext(quote,new Set(members.map(p=>p.id)));quoted.push({...quote,authorContextIds:context.length?context:undefined,replyContextId});quoteQueue.push(...context);if(quote.quoteId)quoteQueue.push(quote.quoteId);if(replyContextId)quoteQueue.push(replyContextId);quoteQueue.push(...(quote.embeddedIds||[]),...linkedPostIds(quote));}
  if(quoted.length>=5000)thread.warnings.push('Quoted context exceeds the 5,000-post display limit.');
  const resolveMediaFn=(m:Post['media'][number])=>verifyAssets?this.resolveMedia(m):this.resolveMediaFast(m);
  const resolve=(p:Post&{authorContextIds?:string[];replyContextId?:string})=>({...p,linkedPostIds:linkedPostIds(p),media:p.media.map(resolveMediaFn)});
  const resolveMain=(p:Post)=>resolve({...p,replyContextId:replyContext(p,displayedIds)});
  const seenUrls=new Set<string>();
  const articles=[...displayed,...quoted].flatMap(p=>p.links.filter(url=>{if(seenUrls.has(url))return false;seenUrls.add(url);return true;}).map(url=>this.db.prepare('SELECT * FROM articles WHERE url=?').get(url)).filter(Boolean));
  return {item:this.item(r),...thread,complete:thread.complete&&!fragments.length,posts:thread.posts.map(resolveMain),fragments:fragments.map(f=>({...f,posts:f.posts.map(resolveMain)})),quoted:quoted.map(resolve),annotations:this.annotations([...new Set([...displayed,...quoted].map(p=>p.id))]),articles};
 }
 reader(id:string){return this.buildReader(id,true);}
 streamHydrate(ids:string[]){
  const unique=[...new Set(ids.filter(Boolean))].slice(0,24);
  const items:Record<string,ReturnType<Store['reader']>>={};
  for(const raw of unique){
   const parsed=idSchema.safeParse(raw);
   if(!parsed.success)continue;
   if(!this.db.prepare('SELECT id FROM bookmarks WHERE id=?').get(parsed.data))continue;
   items[parsed.data]=this.buildReader(parsed.data,false);
  }
  return {items};
 }
 resolveMediaFast(m:Post['media'][number]){
  const failure=this.db.prepare("SELECT error FROM jobs WHERE kind='media' AND (url=? OR url=?) AND error IS NOT NULL ORDER BY created_at DESC LIMIT 1").get(m.url||'',m.sourceUrl||'');const error=failure?String(failure.error):undefined;
  let posterHash:string|undefined;
  if(m.type==='video'&&m.posterUrl){const mapping=this.db.prepare('SELECT hash FROM remote_assets WHERE url=?').get(m.posterUrl);if(mapping){const h=String(mapping.hash);const poster=this.db.prepare('SELECT mime FROM assets WHERE hash=?').get(h);if(poster&&String(poster.mime).startsWith('image/')&&existsSync(join(this.dir,'assets',h)))posterHash=h;}}
  const hash=m.hash||String(m.url?this.db.prepare('SELECT hash FROM remote_assets WHERE url=?').get(m.url)?.hash||'':'');if(!hash)return {...m,posterHash,error,status:'external-only'};
  const row=this.db.prepare('SELECT mime FROM assets WHERE hash=?').get(hash);
  if(!row||!existsSync(join(this.dir,'assets',hash)))return {...m,posterHash,error,hash:undefined,status:'missing or corrupt'};
  const mime=String(row.mime);
  if(m.type==='video'&&!mime.startsWith('video/')||m.type==='image'&&!mime.startsWith('image/'))return {...m,posterHash,error,hash:undefined,status:'unsupported media type'};
  return {...m,posterHash,error,hash,mime,status:'archived'};
 }
 resolveMedia(m:Post['media'][number]){
  const failure=this.db.prepare("SELECT error FROM jobs WHERE kind='media' AND (url=? OR url=?) AND error IS NOT NULL ORDER BY created_at DESC LIMIT 1").get(m.url||'',m.sourceUrl||'');const error=failure?String(failure.error):undefined;
  let posterHash:string|undefined;
  if(m.type==='video'&&m.posterUrl){const mapping=this.db.prepare('SELECT hash FROM remote_assets WHERE url=?').get(m.posterUrl);if(mapping){const poster=this.db.prepare('SELECT * FROM assets WHERE hash=?').get(mapping.hash!);try{if(poster&&String(poster.mime).startsWith('image/')){verifyAssetFile(join(this.dir,'assets',String(mapping.hash)),{hash:String(mapping.hash),mime:String(poster.mime),size:Number(poster.size)});posterHash=String(mapping.hash);}}catch{}}}
  const hash=m.hash||String(m.url?this.db.prepare('SELECT hash FROM remote_assets WHERE url=?').get(m.url)?.hash||'':'');if(!hash)return {...m,posterHash,error,status:'external-only'};
  const row=this.db.prepare('SELECT * FROM assets WHERE hash=?').get(hash);
  try{if(!row)return {...m,posterHash,error,hash:undefined,status:'missing or corrupt'};verifyAssetFile(join(this.dir,'assets',hash),{hash,mime:String(row.mime),size:Number(row.size)});if(m.type==='video'&&!String(row.mime).startsWith('video/')||m.type==='image'&&!String(row.mime).startsWith('image/'))return {...m,posterHash,error,hash:undefined,status:'unsupported media type'};return {...m,posterHash,hash,mime:String(row.mime),status:'archived'};}
  catch{return {...m,posterHash,error,hash:undefined,status:'missing or corrupt'};}
 }
 update(id:string,patch:Record<string,unknown>){idSchema.parse(id);if(!this.db.prepare('SELECT id FROM bookmarks WHERE id=?').get(id))throw new Error('Bookmark not found');const fields:Record<string,unknown>={};for(const key of ['queued','favorite','hidden','archived'])if(typeof patch[key]==='boolean')fields[key]=patch[key]?1:0;
 if(typeof patch.status==='string'&&['unread','reading','completed','revisit'].includes(patch.status))fields.status=patch.status;if(typeof patch.progress==='number'&&Number.isFinite(patch.progress))fields.progress=Math.min(1,Math.max(0,patch.progress));if(typeof patch.position==='number'&&Number.isFinite(patch.position))fields.position=Math.max(0,Math.min(1e7,patch.position));if(typeof patch.collection==='string')fields.collection=patch.collection.slice(0,100);if(Array.isArray(patch.tags))fields.tags=JSON.stringify([...new Set(patch.tags.filter(t=>typeof t==='string').map(t=>t.slice(0,60)))].slice(0,30));const entries=Object.entries(fields);if(entries.length)this.db.prepare(`UPDATE bookmarks SET ${entries.map(([k])=>`${k}=?`).join(',')} WHERE id=?`).run(...entries.map(([,v])=>v as string|number),id);
 }
 annotations(ids:string[]):Annotation[]{const result:Annotation[]=[];for(let offset=0;offset<ids.length;offset+=500){const chunk=ids.slice(offset,offset+500);result.push(...this.db.prepare(`SELECT id,post_id AS postId,quote,start,end,note,created_at AS createdAt FROM annotations WHERE post_id IN (${chunk.map(()=>'?').join(',')}) ORDER BY created_at`).all(...chunk) as unknown as Annotation[]);}return result;}
 annotate(input:{postId:string;quote:string;start?:number;end?:number;note:string}){const p=this.getPost(input.postId);if(!p)throw new Error('Post unavailable');if(input.quote&&(!Number.isInteger(input.start)||!Number.isInteger(input.end)||p.text.slice(input.start,input.end)!==input.quote))throw new Error('The selected passage no longer matches this post. Select it again.');const id=randomUUID();this.db.prepare('INSERT INTO annotations VALUES(?,?,?,?,?,?,?)').run(id,input.postId,input.quote,input.start??null,input.end??null,input.note,new Date().toISOString());return id;}
 highlights(){
  return this.db.prepare('SELECT a.id,a.post_id AS postId,a.quote,a.note,a.created_at AS createdAt,p.document FROM annotations a JOIN posts p ON p.id=a.post_id ORDER BY a.created_at DESC LIMIT 500').all().map(r=>{
   const candidates=new Set(this.component(String(r.postId)).map(p=>p.id));
   for(const source of this.getPost(String(r.postId))?.capturedFor||[])candidates.add(source);
   for(const quoteOwner of this.citing(String(r.postId))){const p=this.getPost(String(quoteOwner.id));for(const member of this.component(String(quoteOwner.id)))candidates.add(member.id);for(const source of p?.capturedFor||[])candidates.add(source);}
   const owner=this.db.prepare('SELECT id FROM bookmarks WHERE id IN (SELECT value FROM json_each(?)) ORDER BY saved_at DESC LIMIT 1').get(JSON.stringify([...candidates]));
   return {...r,bookmarkId:owner?String(owner.id):undefined,post:JSON.parse(String(r.document))};
  });
 }
 recordFailure(name:string,message:string){this.transaction(()=>{const document=JSON.stringify({error:message.slice(0,400)}),hash=createHash('sha256').update(document).digest('hex');this.db.prepare('INSERT OR IGNORE INTO sources VALUES(?,?,?,?,?)').run(hash,name.slice(0,300),'Rejected input',document,new Date().toISOString());this.db.prepare('INSERT INTO imports VALUES(?,?,?,?)').run(randomUUID(),hash,new Date().toISOString(),JSON.stringify({status:'failed',format:'Rejected input',discovered:0,inserted:0,enriched:0,issues:[{index:0,message:message.slice(0,400)}]}));});}
 imports(){return this.db.prepare('SELECT i.id,i.created_at AS createdAt,s.name,i.report FROM imports i JOIN sources s ON i.source_hash=s.hash ORDER BY i.created_at DESC LIMIT 100').all().map(r=>({...r,report:JSON.parse(String(r.report))}));}
 collections(){return this.db.prepare("SELECT collection,count(*) AS n FROM bookmarks WHERE collection<>'' GROUP BY collection ORDER BY collection").all();}
 saveAsset(bytes:Buffer,mime:string){
  if(bytes.length>MAX_ASSET_BYTES)throw new Error('Asset exceeds the 512 MB file size limit');
  const hash=createHash('sha256').update(bytes).digest('hex');
  const path=join(this.dir,'assets',hash);
  let valid=false;
  try{valid=createHash('sha256').update(readFileSync(path)).digest('hex')===hash;}catch{}
  if(!valid){
   const temporary=join(this.dir,'assets',`.pending-${randomUUID()}`);
   const fd=openSync(temporary,'wx',0o600);
   try{
    let written=0;
    while(written<bytes.length)written+=writeSync(fd,bytes,written,bytes.length-written);
    fsyncSync(fd);
   }catch(error){closeSync(fd);try{unlinkSync(temporary);}catch{}throw error;}
   closeSync(fd);
   try{renameSync(temporary,path);}catch(error){try{unlinkSync(temporary);}catch{}throw error;}
   const directory=openSync(join(this.dir,'assets'),'r');
   try{fsyncSync(directory);}finally{closeSync(directory);}
  }
  this.db.prepare('INSERT OR IGNORE INTO assets VALUES(?,?,?)').run(hash,mime,bytes.length);
  return hash;
 }
 saveAssetFile(source:string,mime:string){
  const asset=inspectAssetFile(source);if(!asset.mime||asset.mime!==mime)throw new Error('Asset failed media-type verification');
  const path=join(this.dir,'assets',asset.hash);let valid=false;try{verifyAssetFile(path,asset);valid=true;}catch{}
  if(!valid){
   const temporary=join(this.dir,'assets',`.pending-${randomUUID()}`);
   try{copyFileSync(source,temporary,constants.COPYFILE_FICLONE);chmodSync(temporary,0o600);verifyAssetFile(temporary,asset);const fd=openSync(temporary,'r');try{fsyncSync(fd);}finally{closeSync(fd);}renameSync(temporary,path);const directory=openSync(join(this.dir,'assets'),'r');try{fsyncSync(directory);}finally{closeSync(directory);}}
   catch(error){try{unlinkSync(temporary);}catch{}throw error;}
  }
  this.db.prepare('INSERT INTO assets VALUES(?,?,?) ON CONFLICT(hash) DO UPDATE SET mime=excluded.mime,size=excluded.size').run(asset.hash,mime,asset.size);return asset.hash;
 }
 enqueue(kind:'media'|'article',url:string){
  this.db.prepare("INSERT OR IGNORE INTO jobs(id,kind,url,status,created_at) VALUES(?,?,?,'pending',?)").run(randomUUID(),kind,url,new Date().toISOString());
  if(kind==='media'&&this.db.prepare("SELECT id FROM jobs WHERE kind=? AND url=? AND status='succeeded'").get(kind,url)){
   const parsed=new URL(url),isXPost=['x.com','www.x.com','twitter.com','www.twitter.com'].includes(parsed.hostname)&&/\/status\/\d+(?:\/|$)/.test(parsed.pathname);let repair=false;
   if(isXPost)repair=this.allPosts().some(p=>p.media.some(m=>m.type==='video'&&((!m.mediaId&&!m.hash&&m.url===url)||(m.sourceUrl===url&&!this.resolveMedia(m).hash))));
   else {const mapping=this.db.prepare('SELECT a.* FROM remote_assets r JOIN assets a ON a.hash=r.hash WHERE r.url=?').get(url);try{if(!mapping)repair=true;else verifyAssetFile(join(this.dir,'assets',String(mapping.hash)),{hash:String(mapping.hash),mime:String(mapping.mime),size:Number(mapping.size)});}catch{repair=true;}}
   if(repair)this.db.prepare("UPDATE jobs SET status='failed' WHERE kind=? AND url=? AND status='succeeded'").run(kind,url);
  }
  this.db.prepare("UPDATE jobs SET status='pending',error=NULL,attempts=0,lease_until=0 WHERE kind=? AND url=? AND status='failed'").run(kind,url);
 }
 jobs(){return this.db.prepare("SELECT * FROM jobs ORDER BY CASE status WHEN 'failed' THEN 0 WHEN 'running' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,created_at DESC LIMIT 100").all();}
 close(){this.db.close();}
}
function rank(c:Post['capture']){return {missing:0,partial:1,full:2}[c];}
function imageIdentity(raw:string){try{const u=new URL(raw);if(u.protocol!=='https:'||u.hostname!=='pbs.twimg.com'||!u.pathname.startsWith('/media/'))return raw;const ext=u.pathname.match(/\.(jpg|jpeg|png|webp|gif)$/)?.[1],format=u.searchParams.get('format')||ext||'';return `https://pbs.twimg.com${u.pathname.replace(/\.(jpg|jpeg|png|webp|gif)$/,'')}?format=${format==='jpeg'?'jpg':format}`;}catch{return raw;}}
function mergeMedia(a:Post['media'],b:Post['media'],resolveHash:(url:string)=>string|undefined){const key=(m:Post['media'][number])=>m.mediaId||(m.type==='image'&&m.url?imageIdentity(m.url):m.url)||m.hash;const map=new Map(a.map(m=>[key(m),m]));for(const m of b){const k=key(m);const prior=map.get(k);map.set(k,{...prior,...m,hash:m.hash||prior?.hash||(prior?.url&&m.url&&prior.url!==m.url?resolveHash(prior.url):undefined)});}const media=[...map.values()],resolvedSources=new Set(media.filter(m=>m.type==='video'&&m.mediaId&&m.sourceUrl).map(m=>m.sourceUrl));return media.filter(m=>!(m.type==='video'&&!m.mediaId&&!m.hash&&m.url&&resolvedSources.has(m.url)));}
export function openStore(){return new Store();}
