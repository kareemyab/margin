import { it,expect,vi,afterEach } from 'vitest';
import { mkdtempSync,rmSync,copyFileSync,readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { Store } from '../src/store';
import { parseImport } from '../src/importers';
import { parseXVideos,xPostId,recordXVideos } from '../src/x-video';
import { runOne } from '../src/jobs';
import * as security from '../src/security';

const source='https://x.com/example/status/123456';
const clip=(name:string)=>({type:'video',media_url_https:`https://pbs.twimg.com/media/${name}.jpg`,video_info:{duration_millis:2000,variants:[{content_type:'application/x-mpegURL',url:'https://video.twimg.com/a.m3u8'},{content_type:'video/mp4',bitrate:1000,url:`https://video.twimg.com/${name}-small.mp4`},{content_type:'video/mp4',bitrate:2000,url:`https://video.twimg.com/${name}.mp4`}]}});
const unifiedCard=(entities:Record<string,unknown>)=>({binding_values:{unified_card:{string_value:JSON.stringify({media_entities:entities})}}});
const metadata={id_str:'123456',mediaDetails:[clip('first'),clip('second')],quoted_tweet:{id_str:'999999',mediaDetails:[clip('unrelated')]}};
const dirs:string[]=[];
afterEach(()=>{vi.restoreAllMocks();for(const dir of dirs.splice(0))rmSync(dir,{force:true,recursive:true});});
it('selects each own video once, preserves ordering/attribution/posters, and separately attributes quoted videos',()=>{
 const clips=parseXVideos(metadata,source);expect(clips).toHaveLength(3);expect(clips.map(c=>c.url)).toEqual(['https://video.twimg.com/first.mp4','https://video.twimg.com/second.mp4','https://video.twimg.com/unrelated.mp4']);expect(clips[2].sourcePostId).toBe('999999');expect(clips[0]).toMatchObject({mediaId:'123456_0',sourceUrl:source,sourcePostId:'123456',durationMs:2000,posterUrl:'https://pbs.twimg.com/media/first.jpg'});
 const quoted=parseXVideos({...metadata,mediaDetails:[]},source);expect(quoted).toHaveLength(1);expect(quoted[0].sourcePostId).toBe('999999');expect(quoted[0].alt).toContain('quoted');
});
it('rejects mismatched identities, hostile URLs and streams without downloadable files',()=>{
 expect(xPostId('https://evil.test/example/status/123456')).toBeUndefined();expect(xPostId('https://x.com/i/status/123456')).toBe('123456');
 expect(()=>parseXVideos({...metadata,id_str:'234567'},source)).toThrow('match');
 expect(()=>parseXVideos({id_str:'123456',mediaDetails:[{...clip('a'),video_info:{variants:[{content_type:'video/mp4',url:'https://127.0.0.1/a.mp4'}]}}]},source)).toThrow('destination');
 expect(parseXVideos({id_str:'123456',mediaDetails:[{...clip('a'),video_info:{variants:[{content_type:'application/x-mpegURL',url:'https://video.twimg.com/a.m3u8'}]}}]},source)[0].acquisitionError).toContain('stream');
});
it('resolves the real job seam to independently retryable local videos and posters without losing notes or restoring placeholders',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-x-video-'));dirs.push(dir);let store=new Store(dir);
 const original=parseImport(JSON.stringify({format:'margin-import',version:1,posts:[{id:'123456',text:'Two useful videos',media:[{type:'video',url:source}]}]}));store.import(original,'original');store.annotate({postId:'123456',quote:'',note:'Keep this thought'});store.update('123456',{position:42,progress:.3,status:'reading'});store.enqueue('media',source);
 vi.spyOn(security,'safeFetch').mockResolvedValue({bytes:Buffer.from(JSON.stringify(metadata)),mime:'application/json',url:source});
 await runOne(store);expect(store.getPost('123456')!.media).toHaveLength(3);expect(store.getPost('123456')!.media.some(m=>m.url===source)).toBe(false);
 let fail=true;const calls:string[]=[];
 vi.spyOn(security,'safeFetchToFile').mockImplementation(async(url,directory)=>{calls.push(url);if(url.endsWith('/second.mp4')&&fail){fail=false;throw new Error('Temporary network failure');}const path=join(directory,`download-${calls.length}`),mime=url.endsWith('.mp4')?'video/mp4':'image/png';copyFileSync(join(process.cwd(),'fixtures',mime==='video/mp4'?'reading-progress.mp4':'feedback.png'),path);const bytes=readFileSync(path);return {path,mime,url,hash:createHash('sha256').update(bytes).digest('hex'),size:bytes.length};});
 while(await runOne(store)){}expect(store.jobs().filter(j=>j.status==='failed')).toHaveLength(1);store.close();store=new Store(dir);store.enqueue('media','https://video.twimg.com/second.mp4');await runOne(store);
 const reader=store.reader('123456');expect(reader.posts[0].media.every(m=>m.hash&&m.posterHash)).toBe(true);expect(reader.annotations[0].note).toBe('Keep this thought');expect(reader.item.position).toBe(42);
 store.import(original,'original again');expect(store.getPost('123456')!.media).toHaveLength(3);expect(store.health().unarchivedMedia).toBe(0);expect(calls.filter(c=>c.endsWith('/first.mp4'))).toHaveLength(1);store.close();
});
it('pauses source discovery on 429 while allowing already discovered media to finish',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-video-quota-'));dirs.push(dir);const store=new Store(dir);store.enqueue('media',source);store.enqueue('media','https://x.com/example/status/234567');const fetch=vi.spyOn(security,'safeFetch').mockRejectedValue(new security.SourceHttpError(429,3600000));await runOne(store);expect(Number(store.db.prepare("SELECT value FROM job_control WHERE key='x-next-request'").get()!.value)).toBeGreaterThan(Date.now()+3500000);expect(await runOne(store)).toBe(false);expect(fetch).toHaveBeenCalledTimes(1);store.close();
});
it('an expired attempt cannot publish a result or overwrite the newer job state',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-video-fence-'));dirs.push(dir);const store=new Store(dir);store.import(parseImport(JSON.stringify({format:'margin-import',version:1,posts:[{id:'123456',media:[{type:'video',url:source}]}]})),'original');store.enqueue('media',source);vi.spyOn(security,'safeFetch').mockImplementation(async()=>{store.db.prepare("UPDATE jobs SET attempts=2,status='pending',lease_until=0").run();return {bytes:Buffer.from(JSON.stringify(metadata)),mime:'application/json',url:source};});await runOne(store);expect(store.jobs()[0].status).toBe('pending');expect(store.getPost('123456')!.media[0].url).toBe(source);store.close();
});
it('explicitly retries a completed stream-only discovery and enriches it when a public MP4 becomes available',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-video-source-retry-'));dirs.push(dir);const store=new Store(dir);
 try{
  store.import(parseImport(JSON.stringify({format:'margin-import',version:1,posts:[{id:'123456',media:[{type:'video',url:source}]}]})),'original');store.enqueue('media',source);
  const fetch=vi.spyOn(security,'safeFetch').mockResolvedValue({bytes:Buffer.from(JSON.stringify({id_str:'123456',mediaDetails:[{type:'video',video_info:{variants:[{content_type:'application/x-mpegURL',url:'https://video.twimg.com/only.m3u8'}]}}]})),mime:'application/json',url:source});
  await runOne(store);expect(store.jobs().find(job=>job.url===source)!.status).toBe('succeeded');expect(store.getPost('123456')!.media[0].acquisitionError).toContain('stream');expect(store.getPost('123456')!.media[0].url).toBeUndefined();
  store.enqueue('media',source);expect(store.jobs().find(job=>job.url===source)!.status).toBe('pending');store.db.prepare("UPDATE job_control SET value=0 WHERE key='x-next-request'").run();
  fetch.mockResolvedValue({bytes:Buffer.from(JSON.stringify({id_str:'123456',mediaDetails:[clip('later')]})),mime:'application/json',url:source});await runOne(store);
  const media=store.getPost('123456')!.media;expect(media).toHaveLength(1);expect(media[0].url).toBe('https://video.twimg.com/later.mp4');expect(media[0].acquisitionError).toBeUndefined();expect(store.jobs().find(job=>job.url===source)!.status).toBe('succeeded');expect(store.jobs().find(job=>job.url===media[0].url)!.status).toBe('pending');
 }finally{store.close();}
});
it('retains a verified offline copy and audio evidence when refreshed metadata rotates the CDN URL',()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-video-refresh-'));dirs.push(dir);const store=new Store(dir);
 try{
  store.import(parseImport(JSON.stringify({format:'margin-import',version:1,posts:[{id:'123456',text:'A saved video',media:[{type:'video',url:source}]}]})),'original');store.update('123456',{status:'reading',position:321,progress:.4});store.annotate({postId:'123456',quote:'',note:'Keep the offline copy'});
  const original=parseXVideos({id_str:'123456',mediaDetails:[clip('old')]},source);recordXVideos(store,source,original);
  const hash=store.saveAsset(readFileSync(join(process.cwd(),'fixtures/reading-progress.mp4')),'video/mp4');store.db.prepare('INSERT INTO remote_assets VALUES(?,?)').run(original[0].url!,hash);
  const post=store.getPost('123456')!;store.import({format:'Verified audio metadata',posts:[{...post,media:post.media.map(media=>({...media,hasAudio:false}))}],bookmarkIds:[],issues:[],duplicates:0},'audio evidence');
  recordXVideos(store,source,parseXVideos({id_str:'123456',mediaDetails:[clip('rotated')]},source));
  const reader=store.reader('123456');expect(reader.posts[0].media).toHaveLength(1);expect(reader.posts[0].media[0]).toMatchObject({url:'https://video.twimg.com/rotated.mp4',hash,hasAudio:false,status:'archived'});expect(reader.annotations[0].note).toBe('Keep the offline copy');expect(reader.item.position).toBe(321);
 }finally{store.close();}
});
it('discovers a quoted video on a saved post that originally contained only an image marker',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-unmarked-quoted-video-'));dirs.push(dir);const store=new Store(dir);
 try{
  const image='https://pbs.twimg.com/media/original.jpg';store.import(parseImport(JSON.stringify({format:'margin-import',version:1,posts:[{id:'123456',url:source,text:'A useful quoted demonstration',media:[{type:'image',url:image}]}]})),'original image');store.update('123456',{status:'reading',position:77});store.annotate({postId:'123456',quote:'',note:'Preserve the quoted demonstration'});store.enqueue('media',source);
  vi.spyOn(security,'safeFetch').mockResolvedValue({bytes:Buffer.from(JSON.stringify({id_str:'123456',mediaDetails:[{type:'photo',media_url_https:image}],quoted_tweet:{id_str:'999999',mediaDetails:[clip('quoted-only')]}})),mime:'application/json',url:source});await runOne(store);
  const post=store.getPost('123456')!;expect(post.media).toHaveLength(2);expect(post.media[0]).toMatchObject({type:'image',url:image});expect(post.media[1]).toMatchObject({type:'video',mediaId:'999999_0',sourcePostId:'999999',sourceUrl:source,url:'https://video.twimg.com/quoted-only.mp4'});expect(store.jobs().find(job=>job.url===source)!.status).toBe('succeeded');expect(store.jobs().find(job=>job.url===post.media[1].url)!.status).toBe('pending');expect(store.reader('123456').annotations[0].note).toBe('Preserve the quoted demonstration');expect(store.reader('123456').item.position).toBe(77);expect(store.health().bookmarks).toBe(1);
 }finally{store.close();}
});
it('successfully checks an explicitly video-free saved post without creating media or repeat work',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'margin-no-video-check-'));dirs.push(dir);const store=new Store(dir);
 try{
  store.import(parseImport(JSON.stringify({format:'margin-import',version:1,posts:[{id:'123456',url:source,text:'A text-only saved idea'}]})),'original text');const before=store.getPost('123456')!;store.enqueue('media',source);
  const metadata={id_str:'123456',mediaDetails:[],quoted_tweet:{id_str:'999999',mediaDetails:[{type:'photo',media_url_https:'https://pbs.twimg.com/media/quote-photo.jpg'}]}};expect(parseXVideos(metadata,source,true)).toEqual([]);expect(()=>parseXVideos(metadata,source)).toThrow('no downloadable video');
  const fetch=vi.spyOn(security,'safeFetch').mockResolvedValue({bytes:Buffer.from(JSON.stringify(metadata)),mime:'application/json',url:source});await runOne(store);expect(store.jobs()).toHaveLength(1);expect(store.jobs()[0]).toMatchObject({status:'succeeded',error:null});expect(store.getPost('123456')).toEqual(before);expect(store.getPost('123456')!.media).toEqual([]);expect(store.imports()).toHaveLength(1);
  store.enqueue('media',source);expect(await runOne(store)).toBe(false);expect(fetch).toHaveBeenCalledTimes(1);expect(store.jobs()).toHaveLength(1);expect(store.health().unarchivedMedia).toBe(0);
 }finally{store.close();}
});
it('keeps an explicitly declared video visible when the source withholds its playable metadata',()=>{
 const clips=parseXVideos({id_str:'123456',mediaDetails:[{type:'video',media_url_https:'https://pbs.twimg.com/media/restricted.jpg'}]},source,true);
 expect(clips).toHaveLength(1);expect(clips[0]).toMatchObject({type:'video',mediaId:'123456_0',sourcePostId:'123456',sourceUrl:source,posterUrl:'https://pbs.twimg.com/media/restricted.jpg',acquisitionError:expect.any(String)});expect(clips[0].url).toBeUndefined();
});
it('discovers direct and quoted video website cards with stable identities and separate attribution',()=>{
 const clips=parseXVideos({id_str:'123456',card:unifiedCard({own:{...clip('card-own'),id_str:'111111'}}),quoted_tweet:{id_str:'999999',card:unifiedCard({quoted:{...clip('card-quoted'),id_str:'222222',type:'animated_gif'}})}},source);
 expect(clips).toHaveLength(2);expect(clips[0]).toMatchObject({mediaId:'123456_card_111111',sourcePostId:'123456',sourceUrl:source,url:'https://video.twimg.com/card-own.mp4',posterUrl:'https://pbs.twimg.com/media/card-own.jpg'});expect(clips[1]).toMatchObject({mediaId:'999999_card_222222',sourcePostId:'999999',sourceUrl:source,url:'https://video.twimg.com/card-quoted.mp4'});expect(clips[1].alt).toContain('quoted');
});
it('emits duplicate ordinary and card video metadata once while retaining the ordinary clip identity',()=>{
 const ordinary={...clip('duplicate'),id_str:'111111'};
 const byId=parseXVideos({id_str:'123456',mediaDetails:[ordinary],card:unifiedCard({duplicate:{...ordinary,media_url_https:'https://pbs.twimg.com/media/changed-poster.jpg'},additional:{...clip('additional'),id_str:'222222'}})},source);
 expect(byId).toHaveLength(2);expect(byId[0]).toMatchObject({mediaId:'123456_0',url:'https://video.twimg.com/duplicate.mp4'});expect(byId[1].mediaId).toBe('123456_card_222222');
 const byPoster=parseXVideos({id_str:'123456',mediaDetails:[clip('same-poster')],card:unifiedCard({duplicate:{...clip('same-poster'),id_str:'333333'}})},source);expect(byPoster).toHaveLength(1);expect(byPoster[0].mediaId).toBe('123456_0');
});
it('rejects hostile destinations and malformed or oversized video card metadata',()=>{
 const hostile={...clip('hostile'),id_str:'111111',video_info:{variants:[{content_type:'video/mp4',url:'https://127.0.0.1/private.mp4'}]}};expect(()=>parseXVideos({id_str:'123456',card:unifiedCard({hostile})},source,true)).toThrow('destination');expect(()=>parseXVideos({id_str:'123456',quoted_tweet:{id_str:'999999',card:unifiedCard({hostile})}},source,true)).toThrow('destination');
 for(const string_value of ['{not JSON','null','[]',''])expect(()=>parseXVideos({id_str:'123456',card:{binding_values:{unified_card:{string_value}}}},source,true)).toThrow();
 expect(()=>parseXVideos({id_str:'123456',card:{binding_values:{unified_card:{string_value:' '.repeat(1024*1024+1)}}}},source,true)).toThrow();
 expect(()=>parseXVideos({id_str:'123456',card:unifiedCard(Object.fromEntries(Array.from({length:21},(_,i)=>[String(i),{type:'photo'}])))},source,true)).toThrow('card');
});
it('keeps ordinary videos on non-video cards and distinguishes a card video from its matching cover photo',()=>{
 const nonVideoCard={binding_values:{unified_card:{string_value:JSON.stringify({components:[],destination_url:'https://example.com/article'})}}};expect(parseXVideos({id_str:'123456',card:nonVideoCard},source,true)).toEqual([]);
 const ordinary=parseXVideos({id_str:'123456',mediaDetails:[clip('ordinary-with-link')],card:nonVideoCard},source);expect(ordinary).toHaveLength(1);expect(ordinary[0].url).toBe('https://video.twimg.com/ordinary-with-link.mp4');
 const covered=clip('cover');const cardVideo=parseXVideos({id_str:'123456',mediaDetails:[{type:'photo',media_url_https:covered.media_url_https}],card:unifiedCard({video:{...covered,id_str:'444444'}})},source);expect(cardVideo).toHaveLength(1);expect(cardVideo[0]).toMatchObject({mediaId:'123456_card_444444',url:'https://video.twimg.com/cover.mp4'});
 const cardPhoto=parseXVideos({id_str:'123456',mediaDetails:[covered],card:unifiedCard({cover:{type:'photo',media_url_https:covered.media_url_https}})},source);expect(cardPhoto).toHaveLength(1);expect(cardPhoto[0]).toMatchObject({mediaId:'123456_0',url:'https://video.twimg.com/cover.mp4'});
});
it('enriches duplicate ordinary clips with playable card variants without changing their existing identities',()=>{
 const richer={...clip('card-enriched'),id_str:'555555'};
 for(const video_info of [undefined,{variants:[{content_type:'application/x-mpegURL',url:'https://video.twimg.com/ordinary.m3u8'}]}]){
  const clips=parseXVideos({id_str:'123456',mediaDetails:[{id_str:'555555',type:'video',media_url_https:richer.media_url_https,video_info}],card:unifiedCard({richer})},source);
  expect(clips).toHaveLength(1);expect(clips[0]).toMatchObject({mediaId:'123456_0',url:'https://video.twimg.com/card-enriched.mp4'});expect(clips[0].acquisitionError).toBeUndefined();
 }
});
it('preserves distinct known video identities even when their poster image is shared',()=>{
 const ordinary={...clip('first-shared-poster'),id_str:'666666'},different={...clip('second-shared-poster'),id_str:'777777',media_url_https:ordinary.media_url_https};
 const clips=parseXVideos({id_str:'123456',mediaDetails:[ordinary],card:unifiedCard({different})},source);expect(clips).toHaveLength(2);expect(clips.map(video=>video.mediaId)).toEqual(['123456_0','123456_card_777777']);expect(clips.map(video=>video.url)).toEqual(['https://video.twimg.com/first-shared-poster.mp4','https://video.twimg.com/second-shared-poster.mp4']);
});
