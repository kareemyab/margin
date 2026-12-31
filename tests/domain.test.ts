import { describe,it,expect,beforeEach,afterEach,vi } from 'vitest';
import { mkdtempSync,rmSync,readFileSync,writeFileSync,renameSync,symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { postSchema } from '../src/domain';
import { parseImport } from '../src/importers';
import { Store } from '../src/store';
import { reconstruct } from '../src/threads';
import { exportLibrary,restoreLibrary } from '../src/backup';
import { localRequest,publicAddress,mediaMime,boundedBody,safeFetch } from '../src/security';
import * as security from '../src/security';
import { runOne,mediaDownloadUrl } from '../src/jobs';
import { withinDeadline } from '../src/deadline';
import { exportDirectory,restoreDirectory } from '../src/portable';
const author={id:'alice',name:'Alice Example',handle:'alice'};
const p=(id:string,extra:Record<string,unknown>={})=>postSchema.parse({id,author,text:'Systems improve when feedback is explicit.',...extra});
const input=(posts:unknown[],bookmarkIds?:string[])=>parseImport(JSON.stringify({format:'margin-import',version:1,posts,...(bookmarkIds?{bookmarkIds}:{})}));
it('normalizes repeated link entities on first import and round trips without enrichment',()=>{
 const pair={shortUrl:'https://t.co/one',expandedUrl:'https://example.org/full'};
 const parsed=input([p('repeated-link',{text:'Read https://t.co/one.',linkEntities:[pair,pair]})]);
 store.import(parsed,'source with overlapping note and legacy entities');
 expect(store.getPost('repeated-link')?.linkEntities).toEqual([pair]);
 store.annotate({postId:'repeated-link',quote:'Read',start:0,end:4,note:'Preserve this annotation'});
 store.update('repeated-link',{status:'reading',progress:0.4,position:120});
 const original=store.getPost('repeated-link');
 expect(store.import(parsed,'same source again').enriched).toBe(0);
 expect(store.import(input(store.allPosts()),'canonical round trip').enriched).toBe(0);
 expect(store.getPost('repeated-link')).toEqual(original);
 expect(store.reader('repeated-link').annotations[0]).toMatchObject({quote:'Read',start:0,end:4});
 expect(store.reader('repeated-link').item).toMatchObject({status:'reading',progress:0.4,position:120});
});
it('enriches link entities without changing text, existing annotations, or repeated imports',()=>{const text='Read https://t.co/one. Keep this.';store.import(input([p('linked',{text})]),'before');const start=text.indexOf('Keep');store.annotate({postId:'linked',quote:'Keep',start,end:start+4,note:'Retain offsets'});const richer=input([p('linked',{text,linkEntities:[{shortUrl:'https://t.co/one',expandedUrl:'https://example.org/full'}]})]);expect(store.import(richer,'expanded').enriched).toBe(1);expect(store.import(richer,'repeat').enriched).toBe(0);expect(store.reader('linked').annotations[0]).toMatchObject({quote:'Keep',start,end:start+4});expect(store.getPost('linked')?.text).toBe(text);});
it('reads original URL entities from account tweet archives',()=>{const imported=parseImport(JSON.stringify([{tweet:{id_str:'101',full_text:'Read https://t.co/one',entities:{urls:[{url:'https://t.co/one',expanded_url:'https://example.org/full'}]}}}]),'tweets.json');expect(imported.posts[0].linkEntities).toEqual([{shortUrl:'https://t.co/one',expandedUrl:'https://example.org/full'}]);expect(imported.posts[0].links).toEqual(['https://example.org/full']);});
it('round trips open directory backups and rejects corruption, symlink folders, and overwrites',()=>{
 const bytes=readFileSync(join(process.cwd(),'fixtures/feedback.png'));const hash=store.saveAsset(bytes,'image/png');store.import(input([p('a',{media:[{hash,type:'image',mime:'image/png'}]})]),'source');store.annotate({postId:'a',quote:'',note:'Keep this'});
 const directory=join(dir,'portable');expect(exportDirectory(store,directory).assets).toBe(1);expect(()=>exportDirectory(store,directory)).toThrow('never overwritten');
 const restored=new Store(join(dir,'restored'));try{restoreDirectory(restored,directory);restoreDirectory(restored,directory);expect(restored.health().bookmarks).toBe(1);expect(restored.reader('a').annotations).toHaveLength(1);expect(restored.reader('a').posts[0].media[0].status).toBe('archived');
  writeFileSync(join(directory,'assets',hash),Buffer.alloc(bytes.length));expect(readFileSync(join(store.dir,'assets',hash))).toEqual(bytes);expect(readFileSync(join(restored.dir,'assets',hash))).toEqual(bytes);expect(()=>restoreDirectory(restored,directory)).toThrow('verification');expect(restored.reader('a').annotations).toHaveLength(1);
  renameSync(join(directory,'assets'),join(directory,'real-assets'));symlinkSync(join(directory,'real-assets'),join(directory,'assets'),'dir');expect(()=>restoreDirectory(restored,directory)).toThrow('symbolic links');
 }finally{restored.close();}
});
it('requests original X images while retaining other media destinations',()=>{expect(mediaDownloadUrl('https://pbs.twimg.com/media/example?format=jpg&name=360x360')).toBe('https://pbs.twimg.com/media/example?format=jpg&name=orig');expect(mediaDownloadUrl('https://example.com/media/example?name=small')).toBe('https://example.com/media/example?name=small');});
it('bounds a stalled lookup and propagates completed operations and failures',async()=>{
 await expect(withinDeadline(new Promise<never>(()=>{}),Date.now()+10)).rejects.toThrow('timed out');
 await expect(withinDeadline(Promise.resolve('resolved'),Date.now()+1000)).resolves.toBe('resolved');
 await expect(withinDeadline(Promise.reject(new Error('lookup failed')),Date.now()+1000)).rejects.toThrow('lookup failed');
});
let store:Store,dir:string;
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'margin-test-'));store=new Store(dir);});afterEach(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
describe('import trust boundary',()=>{
 it('accepts Next internal loopback URLs only with a validated browser Host and matching origin',()=>{
  const request=(host:string,origin:string)=>new Request('http://localhost:3210/api/import',{headers:{host,origin}});
  expect(()=>localRequest(request('127.0.0.1:3210','http://127.0.0.1:3210'),true)).not.toThrow();
  for(const host of ['evil.test:3210','127.0.0.1:9999','evil@127.0.0.1:3210','127.0.0.1:3210/path'])expect(()=>localRequest(request(host,'http://'+host),true)).toThrow();
  expect(()=>localRequest(request('127.0.0.1:3210','http://localhost:3210'),true)).toThrow();
 });
 it('parses official bookmark.js without evaluating executable source',()=>{const out=parseImport('window.YTD.bookmark.part0 = [{"bookmark":{"tweetId":"19000000000000000001"}}];');expect(out.posts[0].id).toBe('19000000000000000001');expect(out.posts[0].capture).toBe('missing');expect(()=>parseImport('window.YTD.bookmark.part0 = process.exit();')).toThrow();});
 it('isolates malformed rows and rejects numeric IDs, unknown schemas and credential URLs',()=>{const out=input([p('a'),{id:123,text:'invalid'},{id:'b',url:'https://username:secret@example.com'}]);expect(out.posts).toHaveLength(1);expect(out.issues).toHaveLength(2);expect(()=>parseImport('{"tweets":[]}')).toThrow('Unrecognized');});
 it('handles empty archives, malformed JSON, multiline quoted CSV, Unicode and Arabic',()=>{expect(parseImport('[]').posts).toHaveLength(0);expect(()=>parseImport('{broken')).toThrow('valid JSON');const out=parseImport('id,text,author,handle\n19000000000000000001,"hello, world\nمرحبا 🌹",Alice,alice\n','bookmarks.csv');expect(out.posts[0].text).toContain('مرحبا');});
 it('accepts manual URLs as missing content, never a fabricated capture',()=>{expect(parseImport('https://x.com/test/status/19000000000000000001').posts[0].capture).toBe('missing');});
});
describe('persistence and enrichment',()=>{
 it('reads explicit linked X posts locally with attribution, search and notes, without joining their author threads',()=>{
  const cited={id:'linked-author',name:'Linked Author',handle:'linked'};
  store.import(input([p('linked-owner',{links:['https://x.com/linked/status/55101/video/1','https://example.org/status/55102']}),p('55101',{author:cited,text:'Linkedneedle is a separately attributed source.',links:['https://x.com/alice/status/55103']}),p('55103',{text:'A nested linked source.',links:['https://x.com/linked/status/55101']})],['linked-owner']),'explicit post links');
  const reader=store.reader('linked-owner');expect(reader.posts.map(p=>p.id)).toEqual(['linked-owner']);expect(reader.quoted.map(p=>p.id)).toEqual(['55101','55103']);expect(reader.posts[0].linkedPostIds).toEqual(['55101']);expect(reader.quoted.find(p=>p.id==='55101')!.linkedPostIds).toEqual(['55103']);expect(reader.quoted[0].author?.id).toBe('linked-author');expect(store.list({q:'Linkedneedle'}).items.map(p=>p.id)).toEqual(['linked-owner']);store.annotate({postId:'55103',quote:'',note:'Keep this linked source'});expect(store.highlights()[0].bookmarkId).toBe('linked-owner');
 });
 it('includes quoted authors’ connected continuations in reading, search and note ownership',()=>{
  const cited={id:'cited',name:'Cited Author',handle:'cited'};store.import(input([p('saved',{quoteId:'quoted-root'}),p('quoted-root',{author:cited}),p('quoted-continuation',{author:cited,replyTo:'quoted-root',embeddedIds:['clip']}),p('clip',{text:'Continuationneedle is an embedded source.'})],['saved']),'quoted author context');
  const reader=store.reader('saved');expect(reader.quoted.find(p=>p.id==='quoted-root')!.authorContextIds).toEqual(['quoted-continuation']);expect(reader.quoted.some(p=>p.id==='clip')).toBe(true);expect(store.list({q:'Continuationneedle'}).items.map(p=>p.id)).toEqual(['saved']);store.annotate({postId:'clip',quote:'',note:'Remember this continuation'});expect(store.highlights()[0].bookmarkId).toBe('saved');
 });
 it('finds embedded passages and notes through their saved owner while bounding citation cycles',()=>{
  store.import(input([p('saved',{quoteId:'article'}),p('article',{embeddedIds:['embedded'],links:Array.from({length:204},(_,i)=>`https://example.com/link-${i}`)}),p('embedded',{text:'Embeddedneedle is a cited separate post.',quoteId:'saved'})],['saved']),'embedded sources');
  expect(store.list({q:'Embeddedneedle'}).items.map(p=>p.id)).toEqual(['saved']);expect(store.reader('saved').posts.map(p=>p.id)).toEqual(['saved']);expect(store.reader('saved').quoted.map(p=>p.id)).toEqual(['article','embedded','saved']);
  store.annotate({postId:'embedded',quote:'Embeddedneedle',start:0,end:14,note:'Remember the embedded source'});expect(store.highlights()[0].bookmarkId).toBe('saved');expect(store.reader('saved').annotations).toHaveLength(1);
  store.import(input([p('article',{text:'A preview',capture:'partial'})],[]),'older preview');expect(store.getPost('article')!.embeddedIds).toEqual(['embedded']);
 });
 it('is idempotent and preserves annotations and reading state across restart',()=>{const parsed=input([p('a'),p('a')]);store.import(parsed,'fixture');store.update('a',{status:'reading',progress:.45,collection:'Systems',tags:['architecture'],queued:true});store.annotate({postId:'a',quote:'Systems',start:0,end:7,note:'Keep this'});store.import(parsed,'fixture');expect(store.health().posts).toBe(1);expect(store.health().bookmarks).toBe(1);store.close();store=new Store(dir);expect(store.reader('a').item.progress).toBe(.45);expect(store.reader('a').annotations).toHaveLength(1);});
 it('enriches ID-only posts without replacing full text with a partial capture',()=>{store.import(input([p('a',{text:'',capture:'missing'})]),'ids');expect(store.health().missing).toEqual(['a']);store.import(input([p('a')]),'full');store.import(input([p('a',{text:'preview',capture:'partial'})]),'partial');expect(store.getPost('a')?.text).toContain('feedback');expect(store.health().missing).toEqual([]);});
 it('reconciles an independent bookmark ID list, including absent records',()=>{const result=store.import(input([p('a')],['a','missing']),'list');expect(result.missing).toEqual(['missing']);expect(store.list().total).toBe(2);expect(store.reader('missing').item.capture).toBe('missing');});
 it('FTS returns a bookmarked mid-thread post when a parent passage matches',()=>{store.import(input([p('a',{text:'Robotics generalization requires new environments.'}),p('b',{text:'Try unfamiliar conditions.',replyTo:'a'})],['b']),'thread');expect(store.list({q:'robotics generalization'}).items[0].id).toBe('b');expect(store.list({q:'" AND OR NEAR *'}).items).toEqual([]);});
 it('searches saved titles and upgrades old indexes without changing notes',()=>{
  store.import(input([p('a',{title:'Robotics beyond training'})]),'title');store.annotate({postId:'a',quote:'',note:'Preserve this note'});
  expect(store.list({q:'robot'}).items.map(p=>p.id)).toEqual(['a']);
  store.db.prepare('UPDATE search SET text=? WHERE id=?').run('Systems improve when feedback is explicit.','a');store.db.prepare('DELETE FROM migrations WHERE version=2').run();store.close();store=new Store(dir);
  expect(store.list({q:'robot'}).items.map(p=>p.id)).toEqual(['a']);expect(store.reader('a').annotations).toHaveLength(1);
 });
 it('finds displayed original URLs in saved and quoted posts, including after an index upgrade',()=>{
  const text='Study https://t.co/paper',linkEntities=[{shortUrl:'https://t.co/paper',expandedUrl:'https://example.org/fiction-reading-study'}];
  store.import(input([p('source',{text,linkEntities}),p('saved',{quoteId:'source'})],['saved']),'original URLs');
  store.annotate({postId:'source',quote:'Study',start:0,end:5,note:'Keep canonical offsets'});
  expect(store.list({q:'fiction-reading-study'}).items.map(p=>p.id)).toEqual(['saved']);
  expect(store.list({q:'t.co/paper'}).items.map(p=>p.id)).toEqual(['saved']);
  store.db.prepare('UPDATE search SET text=? WHERE id=?').run(text,'source');store.db.prepare('DELETE FROM migrations WHERE version=3').run();store.close();store=new Store(dir);
  expect(store.list({q:'fiction-reading-study'}).items.map(p=>p.id)).toEqual(['saved']);
  expect(store.getPost('source')?.text).toBe(text);expect(store.reader('saved').annotations[0]).toMatchObject({quote:'Study',start:0,end:5});
 });
 it('upgrades indexes for known links followed by closing punctuation without changing personal state',()=>{
  const text='Study https://t.co/paper” Keep this.',expandedUrl='https://example.org/punctuation-resource',linkEntities=[{shortUrl:'https://t.co/paper',expandedUrl}];
  store.import(input([p('source',{text,linkEntities}),p('saved',{quoteId:'source'})],['saved']),'punctuated original URL');
  const start=text.indexOf('Keep');store.annotate({postId:'source',quote:'Keep this',start,end:start+9,note:'Preserve offsets'});store.update('saved',{status:'reading',progress:.4});
  expect(store.list({q:expandedUrl}).items.map(p=>p.id)).toEqual(['saved']);
  store.db.prepare('UPDATE search SET text=? WHERE id=?').run(text,'source');store.db.prepare('DELETE FROM migrations WHERE version=4').run();store.close();store=new Store(dir);
  expect(store.list({q:expandedUrl}).items.map(p=>p.id)).toEqual(['saved']);
  expect(store.getPost('source')?.text).toBe(text);expect(store.reader('saved').item.progress).toBe(.4);expect(store.reader('saved').annotations[0]).toMatchObject({quote:'Keep this',start,end:start+9});
 });

 it('upgrades the original-URL index when a replacement character follows a mapped link',()=>{
  const text='Study https://t.co/paper\uFFFD Keep this.',expandedUrl='https://example.org/replacement-resource',linkEntities=[{shortUrl:'https://t.co/paper',expandedUrl}];
  store.import(input([p('source',{text,linkEntities}),p('saved',{quoteId:'source'})],['saved']),'replacement character');
  const start=text.indexOf('Keep');store.annotate({postId:'source',quote:'Keep this',start,end:start+9,note:'Retain offsets'});store.update('saved',{status:'reading',progress:.4});
  store.db.prepare('UPDATE search SET text=? WHERE id=?').run(text,'source');store.db.prepare('DELETE FROM migrations WHERE version=5').run();store.close();store=new Store(dir);
  expect(store.list({q:expandedUrl}).items.map(p=>p.id)).toEqual(['saved']);expect(store.getPost('source')?.text).toBe(text);expect(store.reader('saved').item.progress).toBe(.4);expect(store.reader('saved').annotations[0]).toMatchObject({quote:'Keep this',start,end:start+9});
 });
 it('opens a passage on an unbookmarked thread member through its owning bookmark',()=>{store.import(input([p('root'),p('saved',{replyTo:'root'})],['saved']),'thread');store.annotate({postId:'root',quote:'Systems',start:0,end:7,note:'Remember'});expect(store.highlights()[0].bookmarkId).toBe('saved');});
 it('keeps an explicitly empty bookmark list and finds quoted passages',()=>{expect(input([p('quote')],[]).bookmarkIds).toEqual([]);store.import(input([p('quote',{text:'Rare phrase in a quoted post.'}),p('saved',{quoteId:'quote',text:'My response'})],['saved']),'quotes');expect(store.list({q:'Rare phrase'}).items[0].id).toBe('saved');});
 it('queues persist and duplicate URLs have one job; expired leases are recoverable',async()=>{store.enqueue('media','https://127.0.0.1/a.png');store.enqueue('media','https://127.0.0.1/a.png');expect(store.jobs()).toHaveLength(1);await runOne(store);expect(store.jobs()[0].status).toBe('failed');expect(String(store.jobs()[0].error)).toContain('blocked');store.enqueue('media','https://127.0.0.1/a.png');expect(store.jobs()[0].status).toBe('pending');store.db.prepare("UPDATE jobs SET status='running',lease_until=0").run();await runOne(store);expect(store.jobs()[0].status).toBe('failed');});
});
describe('thread graph',()=>{
 it('orders explicit self-replies despite timestamps and excludes outside conversation replies',()=>{const posts=[p('c',{replyTo:'b',publishedAt:'2020-01-01'}),p('other',{replyTo:'a',author:{id:'bob',name:'Bob',handle:'bob'},conversationId:'a'}),p('b',{replyTo:'a'}),p('a')];expect(reconstruct(posts,'b').posts.map(p=>p.id)).toEqual(['a','b','c']);});
 it('never joins disconnected posts by conversation ID',()=>{expect(reconstruct([p('a',{conversationId:'a'}),p('b',{conversationId:'a'})],'a').posts).toHaveLength(1);});
 it('reports missing parents, unknown authors, branches and cycles',()=>{expect(reconstruct([p('a',{replyTo:'gone'})],'a').warnings.join()).toContain('missing');expect(reconstruct([p('a'),p('b',{replyTo:'a',author:null})],'b').posts.map(p=>p.id)).toEqual(['b']);expect(reconstruct([p('a'),p('b',{replyTo:'a'}),p('c',{replyTo:'a'})],'b').branches).toEqual(['a']);expect(reconstruct([p('a',{replyTo:'b'}),p('b',{replyTo:'a'})],'a').warnings.join()).toContain('cycle');});
 it('requires source verification and full text before describing a thread as complete',()=>{expect(reconstruct([p('a')],'a').complete).toBe(false);expect(reconstruct([p('a',{threadComplete:true}),p('b',{replyTo:'a',threadComplete:true})],'b').complete).toBe(true);expect(reconstruct([p('a',{threadComplete:true,capture:'partial'})],'a').complete).toBe(false);});
});
describe('portable ownership',()=>{
 it('repairs corrupt content-addressed files when verified bytes are imported again',()=>{const bytes=Buffer.from('89504e470d0a1a0a0000000049454e44','hex');const hash=store.saveAsset(bytes,'image/png');writeFileSync(join(store.dir,'assets',hash),'corrupt');expect(store.saveAsset(bytes,'image/png')).toBe(hash);expect(readFileSync(join(store.dir,'assets',hash))).toEqual(bytes);expect(store.db.prepare('SELECT count(*) AS n FROM assets').get()?.n).toBe(1);});
 it('round trips text, reading state, annotations and media; duplicate restore retains notes',()=>{const bytes=Buffer.from('89504e470d0a1a0a0000000049454e44','hex');const hash=store.saveAsset(bytes,'image/png');store.import(input([p('a',{media:[{hash,type:'image'}]})]),'fixture');store.update('a',{queued:true,collection:'Systems'});store.annotate({postId:'a',quote:'Systems',start:0,end:7,note:'A thought'});const backup=exportLibrary(store);const otherDir=mkdtempSync(join(tmpdir(),'margin-restore-'));const other=new Store(otherDir);try{restoreLibrary(other,backup);restoreLibrary(other,backup);expect(other.reader('a').annotations).toHaveLength(1);expect(other.reader('a').item.collection).toBe('Systems');expect(other.reader('a').posts[0].media[0].status).toBe('archived');expect(readFileSync(join(other.dir,'assets',hash))).toEqual(bytes);}finally{other.close();rmSync(otherDir,{recursive:true,force:true});}});
 it('rejects corrupted backup bytes before persisting any posts',()=>{const backup=exportLibrary(store);backup.posts=[p('new')];backup.bookmarkIds=['new'];backup.assets=[{hash:'a'.repeat(64),mime:'image/png',base64:Buffer.from('bad').toString('base64')}];expect(()=>restoreLibrary(store,backup)).toThrow('verification');expect(store.health().posts).toBe(0);});
 it('marks corrupt media unavailable rather than exposing a broken player',()=>{store.import(input([p('a',{media:[{hash:'a'.repeat(64),type:'video'}]})]),'fixture');expect(store.reader('a').posts[0].media[0].status).toBe('missing or corrupt');});
});
describe('security mechanisms',()=>{
 it('rejects foreign origins, cross-site access and untrusted hostnames',()=>{const good=new Request('http://127.0.0.1:3210/api/import',{headers:{host:'127.0.0.1:3210',origin:'http://127.0.0.1:3210'}});expect(()=>localRequest(good,true)).not.toThrow();expect(()=>localRequest(new Request(good,{headers:{host:'127.0.0.1:3210',origin:'https://evil.test'}}),true)).toThrow();expect(()=>localRequest(new Request('http://evil.test/api/backup',{headers:{host:'evil.test'}}))).toThrow();});
 it('blocks private/reserved IPv4 and conservative IPv6, including numeric URL normalization',async()=>{for(const ip of ['127.0.0.1','10.2.3.4','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','0.0.0.0','::1','::ffff:127.0.0.1','fc00::1','fe80::1','2001:db8::1'])expect(publicAddress(ip)).toBe(false);expect(publicAddress('1.1.1.1')).toBe(true);await expect(safeFetch('https://2130706433/a')).rejects.toThrow('blocked');await expect(safeFetch('http://example.com')).rejects.toThrow('HTTPS');});
 it('sniffs media bytes and rejects active HTML/SVG content',()=>{expect(mediaMime(Buffer.from('<svg onload="alert(1)">'))).toBeUndefined();expect(mediaMime(Buffer.from('<!doctype html><html>'))).toBeUndefined();});
 it('rejects large streamed input without trusting content-length',async()=>{const request=new Request('http://localhost',{method:'POST',body:'abcdef'});await expect(boundedBody(request,3)).rejects.toThrow('large');});
 it('binds highlights to exact passage offsets',()=>{store.import(input([p('a')]),'fixture');expect(()=>store.annotate({postId:'a',quote:'Wrong',start:0,end:5,note:''})).toThrow('matches');});
});
describe('XClipper source-validated adapter',()=>{
 it('preserves string IDs, quotes and inferred order without claiming verified completion',()=>{const parsed=parseImport(readFileSync(join(process.cwd(),'fixtures/xclipper.json'),'utf8'));store.import(parsed,'xclipper fixture');const result=store.reader('19000000000000000001');expect(result.posts.map(p=>p.id)).toEqual(['19000000000000000001','19000000000000000002']);expect(result.posts[1].inferredReplyTo).toBe('19000000000000000001');expect(result.complete).toBe(false);expect(result.warnings.join()).toContain('inferred');expect(result.quoted[0]?.text).toContain('separate quoted');});
 it('does not label a downloaded poster as an offline video',()=>{const bytes=Buffer.from('89504e470d0a1a0a0000000049454e44','hex');const hash=store.saveAsset(bytes,'image/png');store.import(input([p('poster',{media:[{type:'video',hash}]})]),'poster');expect(store.reader('poster').posts[0].media[0].hash).toBeUndefined();expect(store.reader('poster').posts[0].media[0].status).toBe('unsupported media type');});
});

it('preserves HTTP article references through HTTPS without changing their identity or permitting plaintext downloads',async()=>{
 const original='http://example.org/study',secure='https://example.org/study';
 store.import(input([p('http-article',{links:[original]})]),'HTTP resource');store.enqueue('article',original);
 const html='<html><head><title>Archived study</title><meta name="author" content="Study Author"/></head><body><article>'+Array.from({length:8},()=>'<p>Encryptedretrieval keeps the original resource reference while preserving its readable study text. The saved source remains searchable and available independently of its website.</p>').join('')+'</article></body></html>';
 const fetch=vi.spyOn(security,'safeFetch').mockImplementation(async raw=>{if(raw!==secure)throw new Error('Only public HTTPS URLs on port 443 can be archived.');return {bytes:Buffer.from(html),mime:'text/html',url:secure};});
 try{
  await runOne(store);expect(store.jobs()[0].status).toBe('succeeded');expect(fetch).toHaveBeenCalledWith(secure,4*1024*1024);
  const reader=store.reader('http-article');expect(reader.posts[0].links).toEqual([original]);expect(reader.articles[0]).toMatchObject({url:original,title:'Archived study'});expect(reader.articles[0]!.byline).toContain('Study Author');expect(reader.articles[0]!.byline).toContain(secure);expect(store.list({q:'Encryptedretrieval'}).items[0]?.id).toBe('http-article');
 }finally{fetch.mockRestore();}
});

it('keeps private destinations, credentials and custom HTTP ports blocked during article upgrades',async()=>{
 for(const url of ['http://127.0.0.1/private','http://169.254.169.254/latest/meta-data','http://user:pass@example.org/study','http://example.org:8080/study']){
  store.enqueue('article',url);await runOne(store);
  const job=store.db.prepare("SELECT status,error FROM jobs WHERE kind='article' AND url=?").get(url)!;
  expect(job.status).toBe('failed');expect(String(job.error)).toMatch(/blocked|Only public HTTPS|without credentials/);
 }
 expect(store.db.prepare('SELECT count(*) n FROM articles').get()!.n).toBe(0);
});

it('preserves extracted article text and attribution without scripts, and indexes its owning bookmark',async()=>{
 const url='https://example.com/essay';store.import(input([p('article',{links:[url]})]),'article fixture');store.enqueue('article',url);
 const html=`<html><head><title>Boundaries and recovery</title><meta name="author" content="Alice Example"/></head><body><nav>Ignore navigation</nav><article><h1>Boundaries and recovery</h1>${Array.from({length:8},()=>'<p>Quasistatic recovery depends on preserving the last durable state. A retry must use the same identity and inspect the previous result before changing anything. This lets a reader recover the original evidence after a process stops.</p>').join('')}<script>window.stolenSecret = 'executable payload';</script></article></body></html>`;
 const fetch=vi.spyOn(security,'safeFetch').mockResolvedValueOnce({bytes:Buffer.from(html),mime:'text/html',url});
 try{await runOne(store);expect(store.jobs()[0].status).toBe('succeeded');const reader=store.reader('article');const article=reader.articles[0]!;expect(article.title).toBe('Boundaries and recovery');expect(article.text).toContain('Quasistatic recovery');expect(article.text).not.toContain('executable payload');expect(article.byline).toBe('Alice Example');expect(store.list({q:'quasistatic'}).items[0].id).toBe('article');}finally{fetch.mockRestore();}
});
