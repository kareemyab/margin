import { it,expect } from 'vitest';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseXBrowserCapture } from '../src/x-browser';
import { parseImport } from '../src/importers';
import { postSchema } from '../src/domain';
import { Store } from '../src/store';
import { reconstruct } from '../src/threads';
const author={id:'11',name:'Alice Example',handle:'alice'};
const row=(id:string,extra:Record<string,unknown>={})=>({id,author,text:'Preserve explicit relationships.',truncated:false,publishedAt:'2026-01-01T00:00:00Z',replyTo:null,replyToAuthor:null,conversationId:'100',quoteId:null,links:[],media:[],...extra});
const capture=(posts:unknown[],extra:Record<string,unknown>={})=>({format:'margin-x-browser',version:1,sourceUrl:'https://x.com/alice/status/100',capturedAt:'2026-01-01T00:00:00.000Z',posts,...extra});
it('imports actual out-of-order edges without inferring order or thread endings',()=>{
 const parsed=parseImport(JSON.stringify(capture([row('102',{replyTo:'101',replyToAuthor:'11'}),row('100'),row('101',{replyTo:'100',replyToAuthor:'11'})])));
 expect(reconstruct(parsed.posts,'101').posts.map(p=>p.id)).toEqual(['100','101','102']);expect(parsed.posts.find(p=>p.id==='102')?.replyTo).toBe('101');expect(parsed.posts.every(p=>!p.inferredReplyTo&&!p.threadComplete)).toBe(true);expect(parsed.bookmarkIds).toEqual([]);
});
it('excludes outsiders, disconnected conversation peers and the author replying to outsiders',()=>{
 const parsed=parseXBrowserCapture(capture([row('100'),row('101',{replyTo:'100',replyToAuthor:'11'}),row('102',{replyTo:'100',replyToAuthor:'11',author:{id:'22',name:'Bob',handle:'bob'}}),row('103',{replyTo:'102',replyToAuthor:'22'}),row('104')]));
 expect(parsed.posts.map(p=>p.id)).toEqual(['100','101']);
});
it('preserves missing-parent fragments independently without inventing the absent edge',()=>{
 const parsed=parseXBrowserCapture(capture([row('100'),row('103',{replyTo:'102',replyToAuthor:'11'})],{unavailable:[{id:'102',observation:'The source reports this page does not exist.'}]}));
 expect(parsed.posts.find(p=>p.id==='103')?.replyTo).toBe('102');expect(parsed.posts.some(p=>p.id==='102')).toBe(false);expect(parsed.issues).toHaveLength(2);
 const dir=mkdtempSync(join(tmpdir(),'margin-fragments-test-')),store=new Store(dir);
 try{store.import({...parsed,bookmarkIds:['100']},'source');const reader=store.reader('100');expect(reader.posts.map(p=>p.id)).toEqual(['100']);expect(reader.fragments.map(f=>f.posts.map(p=>p.id))).toEqual([['103']]);expect(reader.fragments[0].warnings.join()).toContain('102');expect(reader.complete).toBe(false);store.import({...parsed,posts:parsed.posts.map(p=>p.id==='103'?{...p,text:'Quasistatic recovery in a disconnected fragment.'}:p)},'searchable fragment');expect(store.list({q:'Quasistatic recovery'}).items[0].id).toBe('100');
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
it('retains an archived original image when browser source metadata changes its URL spelling',()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-image-alias-test-')),store=new Store(dir);
 try{const bytes=Buffer.from('89504e470d0a1a0a0000000049454e44','hex'),hash=store.saveAsset(bytes,'image/png'),oldUrl='https://pbs.twimg.com/media/example?format=png&name=120x120';store.db.prepare('INSERT INTO remote_assets VALUES(?,?)').run(oldUrl,hash);store.import({format:'old source',posts:[postSchema.parse({id:'100',author,media:[{type:'image',url:oldUrl}]})],bookmarkIds:['100'],issues:[],duplicates:0},'old');store.import(parseXBrowserCapture(capture([row('100',{media:[{type:'photo',id_str:'500',media_url_https:'https://pbs.twimg.com/media/example.png'}]})])),'source');expect(store.reader('100').posts[0].media).toHaveLength(1);expect(store.reader('100').posts[0].media[0].hash).toBe(hash);expect(store.reader('100').posts[0].media[0].status).toBe('archived');
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
it('rejects an oversized merged context atomically before it can corrupt preserved records',()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-context-limit-test-')),store=new Store(dir);
 try{const posts=[postSchema.parse({id:'100',author,text:'Keep this preserved passage.',capturedFor:Array.from({length:100},(_,i)=>`source-${i}`)})];const input={format:'context',posts,bookmarkIds:['100'],issues:[],duplicates:0};store.import(input,'original');store.annotate({postId:'100',quote:'',note:'Keep this note'});expect(()=>store.import({...input,posts:[{...posts[0],capturedFor:['another-source']}]},'oversized merge')).toThrow();expect(store.getPost('100')?.capturedFor).toHaveLength(100);expect(store.reader('100').annotations[0].note).toBe('Keep this note');expect(store.health().posts).toBe(1);
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
it('keeps quoted full text separate from the self-reply graph',()=>{
 const parsed=parseXBrowserCapture(capture([row('100',{quoteId:'200'}),row('200',{author:{id:'22',name:'Bob',handle:'bob'},conversationId:'200',text:'The separate source passage.'})]));
 expect(parsed.posts.find(p=>p.id==='100')?.quoteId).toBe('200');expect(parsed.posts.find(p=>p.id==='200')?.text).toBe('The separate source passage.');
 const dir=mkdtempSync(join(tmpdir(),'margin-quote-notes-test-')),store=new Store(dir);
 try{store.import({...parsed,bookmarkIds:['100']},'source');store.annotate({postId:'200',quote:'separate',start:4,end:12,note:'A note on the cited source.'});expect(store.reader('100').annotations[0].postId).toBe('200');expect(store.highlights()[0].bookmarkId).toBe('100');expect(store.list({q:'separate source'}).items[0].id).toBe('100');
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
it('finds and opens a quote cited from an independently displayed missing-parent fragment',()=>{
 const parsed=parseXBrowserCapture(capture([row('100'),row('103',{replyTo:'102',replyToAuthor:'11',quoteId:'200'}),row('200',{author:{id:'22',name:'Bob',handle:'bob'},conversationId:'200',text:'Quoteinsidefragment survives.'})]));const dir=mkdtempSync(join(tmpdir(),'margin-fragment-quote-test-')),store=new Store(dir);
 try{store.import({...parsed,bookmarkIds:['100']},'source');expect(store.list({q:'Quoteinsidefragment'}).items[0].id).toBe('100');store.annotate({postId:'200',quote:'',note:'Read this citation again.'});expect(store.highlights()[0].bookmarkId).toBe('100');expect(store.reader('100').annotations[0].postId).toBe('200');expect(store.reader('100').fragments).toHaveLength(1);
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
it('keeps same-author nested quotations out of thread fragments and follows citations for search and notes',()=>{
 const parsed=parseXBrowserCapture(capture([row('100',{quoteId:'200'}),row('200',{conversationId:'200',quoteId:'300',text:'An earlier post by this author.'}),row('300',{conversationId:'300',text:'Nestedcitationneedle preserves the original example.'})]));expect(parsed.posts.map(p=>p.id)).toEqual(['100','200','300']);expect(parsed.posts.find(p=>p.id==='200')?.capturedFor).toBeUndefined();const dir=mkdtempSync(join(tmpdir(),'margin-nested-quotes-test-')),store=new Store(dir);
 try{store.import({...parsed,bookmarkIds:['100']},'source');expect(store.reader('100').posts).toHaveLength(1);expect(store.reader('100').fragments).toHaveLength(0);expect(store.reader('100').quoted.map(p=>p?.id)).toEqual(['200','300']);expect(store.list({q:'Nestedcitationneedle'}).items[0].id).toBe('100');store.annotate({postId:'300',quote:'',note:'Keep the original example.'});expect(store.reader('100').annotations[0].postId).toBe('300');expect(store.highlights()[0].bookmarkId).toBe('100');
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
it('preserves card videos from whitelisted browser media entities without retaining the whole card',()=>{
 const parsed=parseXBrowserCapture(capture([row('100',{cardMedia:[{id_str:'700',type:'video',media_url_https:'https://pbs.twimg.com/card.jpg',video_info:{duration_millis:1500,variants:[{url:'https://video.twimg.com/card.mp4',content_type:'video/mp4',bitrate:1000000}]}}]})]));expect(parsed.posts[0].media[0].mediaId).toBe('100_card_700');expect(parsed.posts[0].media[0].url).toBe('https://video.twimg.com/card.mp4');
});
it('bounds cyclic quote lookup and returns each annotation only once',()=>{
 const parsed=parseXBrowserCapture(capture([row('100',{quoteId:'200'}),row('200',{conversationId:'200',quoteId:'100'})]));const dir=mkdtempSync(join(tmpdir(),'margin-quote-cycle-test-')),store=new Store(dir);
 try{store.import({...parsed,bookmarkIds:['100']},'source');store.annotate({postId:'100',quote:'',note:'A single note.'});expect(store.reader('100').quoted).toHaveLength(2);expect(store.reader('100').annotations).toHaveLength(1);expect(store.list({q:'explicit relationships'}).items).toHaveLength(1);
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
it('marks truncated source text partial even when it is nonempty',()=>{
 expect(parseXBrowserCapture(capture([row('100',{truncated:true})])).posts[0].capture).toBe('partial');
});
it('requires source identity and a known author and rejects numeric IDs',()=>{
 expect(()=>parseXBrowserCapture(capture([row('101')]))).toThrow('saved post');expect(()=>parseXBrowserCapture(capture([row('100',{author:null})]))).toThrow('author');expect(()=>parseXBrowserCapture(capture([row('100',{id:100})]))).toThrow();expect(()=>parseXBrowserCapture(capture([row('100')],{sourceUrl:'https://evil.test/alice/status/100'}))).toThrow('HTTPS X');
});
it('validates media destinations and bounds nested source work',()=>{
 const photo={id_str:'500',type:'photo',media_url_https:'https://pbs.twimg.com/media/example.jpg'};
 expect(parseXBrowserCapture(capture([row('100',{media:[photo]})])).posts[0].media[0].type).toBe('image');
 expect(()=>parseXBrowserCapture(capture([row('100',{media:[{...photo,media_url_https:'https://127.0.0.1/a.jpg'}]})]))).toThrow('destination');expect(()=>parseXBrowserCapture(capture(Array.from({length:5001},()=>row('100'))))).toThrow();
});
it('enriches a saved handle-based author with verified numeric identity while retaining notes and local media',()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-browser-test-')),store=new Store(dir);
 try{store.import({format:'old capture',posts:[postSchema.parse({id:'100',author:{...author,id:'alice'},text:'Existing full passage.',media:[{type:'image',hash:'a'.repeat(64)}]})],bookmarkIds:['100'],issues:[],duplicates:0},'old');store.update('100',{queued:true,progress:.4});store.annotate({postId:'100',quote:'',note:'Keep this thought'});
 const parsed=parseXBrowserCapture(capture([row('101',{replyTo:'100',replyToAuthor:'11'}),row('100')]));store.import(parsed,'source');store.import(parsed,'source');
 expect(store.health().bookmarks).toBe(1);expect(store.reader('100').posts.map(p=>p.id)).toEqual(['100','101']);expect(store.reader('100').annotations[0].note).toBe('Keep this thought');expect(store.reader('100').item.progress).toBe(.4);expect(store.getPost('100')?.media[0].hash).toBe('a'.repeat(64));expect(store.reader('100').complete).toBe(false);
 }finally{store.close();rmSync(dir,{recursive:true,force:true});}
});
