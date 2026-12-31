import { beforeEach,afterEach,it,expect,vi } from 'vitest';
import { mkdtempSync,rmSync,writeFileSync,readFileSync,readdirSync,openSync,closeSync,writeSync,ftruncateSync,symlinkSync,statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
const transport=vi.hoisted(()=>({lookup:vi.fn(),request:vi.fn()}));
vi.mock('node:dns/promises',()=>({lookup:transport.lookup}));
vi.mock('node:https',()=>({request:transport.request}));
import { safeFetchToFile,safeFetch,SourceHttpError,MAX_ASSET_BYTES,inspectAssetFile,verifyAssetFile } from '../src/security';
import { Store } from '../src/store';
import { postSchema } from '../src/domain';
import { exportDirectory,restoreDirectory } from '../src/portable';
import { GET,POST } from '../app/api/assets/route';
let directory:string,store:Store;
const mp4=Buffer.from('00000018667479706d703432000000006d70343269736f6d','hex');
type Reply={status?:number;headers?:Record<string,string>;chunks?:Buffer[]};
function mockReplies(...replies:Reply[]){
 transport.request.mockImplementation((_url:URL,_options:unknown,callback:(response:unknown)=>void)=>{
  const reply=replies.shift();if(!reply)throw new Error('Unexpected network request');
  const response=Object.assign(Readable.from(reply.chunks||[]),{statusCode:reply.status??200,headers:reply.headers||{}}),request=new EventEmitter() as EventEmitter&{end:()=>void;destroy:(error?:Error)=>void};
  response.on('end',()=>request.emit('close'));response.on('close',()=>request.emit('close'));
  request.end=()=>{queueMicrotask(()=>callback(response));};request.destroy=error=>{response.destroy(error);if(error)request.emit('error',error);request.emit('close');};return request;
 });
}
beforeEach(()=>{directory=mkdtempSync(join(tmpdir(),'margin-stream-'));store=new Store(join(directory,'library'));vi.stubEnv('MARGIN_DATA_DIR',store.dir);transport.lookup.mockReset().mockResolvedValue([{address:'1.1.1.1',family:4}]);transport.request.mockReset();});
afterEach(()=>{store.close();vi.unstubAllEnvs();rmSync(directory,{recursive:true,force:true});});
function importVideo(hash:string){store.import({format:'stream-test',posts:[postSchema.parse({id:'stream-post',text:'A preserved video',media:[{type:'video',hash,mime:'video/mp4'}]})],bookmarkIds:['stream-post'],duplicates:0,issues:[]},'stream test');}
function assetRequest(hash:string,range?:string){return new Request(`http://127.0.0.1:3210/api/assets?hash=${hash}`,{headers:{host:'127.0.0.1:3210',...(range?{range}:{})}});}
it('streams downloads to private files with exact hash, final redirected URL and byte-sniffed media type',async()=>{
 mockReplies({status:302,headers:{location:'https://video.twimg.com/clip.mp4'}},{headers:{'content-type':'application/octet-stream'},chunks:[mp4.subarray(0,7),mp4.subarray(7),Buffer.alloc(128*1024,7)]});
 const result=await safeFetchToFile('https://example.com/redirect',directory);const bytes=readFileSync(result.path);
 expect(result.hash).toBe(createHash('sha256').update(bytes).digest('hex'));expect(result.size).toBe(bytes.length);expect(result.mime).toBe('video/mp4');expect(result.url).toBe('https://video.twimg.com/clip.mp4');expect(statSync(result.path).mode&0o777).toBe(0o600);
 const pinned=transport.request.mock.calls[0][1] as {lookup:(host:string,options:{all:boolean},callback:(error:unknown,address:unknown)=>void)=>void};const seen=vi.fn();pinned.lookup('changed.example',{all:true},seen);expect(seen).toHaveBeenCalledWith(null,[{address:'1.1.1.1',family:4}]);
});
it('rejects oversized header and streamed bodies and removes incomplete files',async()=>{
 mockReplies({headers:{'content-length':'1025'},chunks:[mp4]});await expect(safeFetchToFile('https://example.com/header',directory,1024)).rejects.toThrow('download limit');expect(readdirSync(directory)).toEqual(['library']);
 mockReplies({chunks:[mp4,Buffer.alloc(1024)]});await expect(safeFetchToFile('https://example.com/chunked',directory,1024)).rejects.toThrow('download limit');expect(readdirSync(directory)).toEqual(['library']);
});
it('revalidates redirect DNS, rejects credential URLs, and bounds the overall deadline',async()=>{
 transport.lookup.mockResolvedValueOnce([{address:'1.1.1.1',family:4}]).mockResolvedValueOnce([{address:'127.0.0.1',family:4}]);mockReplies({status:302,headers:{location:'https://private.example/media'}});
 await expect(safeFetchToFile('https://example.com/start',directory)).rejects.toThrow('blocked');expect(transport.request).toHaveBeenCalledTimes(1);
 await expect(safeFetchToFile('https://name:password@example.com/clip',directory)).rejects.toThrow('credentials');await expect(safeFetchToFile('https://example.com/clip',directory,1024,0,Date.now()-1)).rejects.toThrow('timed out');expect(readdirSync(directory)).toEqual(['library']);
});
it('terminates a stalled transfer at its shared deadline and cleans its private file',async()=>{
 transport.request.mockImplementation((_url:URL,_options:unknown,callback:(response:unknown)=>void)=>{
  const response=Object.assign(new Readable({read(){}}),{statusCode:200,headers:{}}),request=new EventEmitter() as EventEmitter&{end:()=>void;destroy:(error?:Error)=>void};
  request.end=()=>{queueMicrotask(()=>callback(response));};request.destroy=error=>{response.destroy(error);if(error)request.emit('error',error);request.emit('close');};return request;
 });
 await expect(safeFetchToFile('https://example.com/stalled',directory,1024,0,Date.now()+30)).rejects.toThrow('timed out');await vi.waitFor(()=>expect(readdirSync(directory)).toEqual(['library']));
});
it('retains bounded retry-after metadata for HTTP failures in both fetch paths',async()=>{
 mockReplies({status:429,headers:{'retry-after':'120'}});await expect(safeFetchToFile('https://example.com/limited',directory)).rejects.toMatchObject({status:429,retryAfterMs:120000});
 mockReplies({status:503,headers:{'retry-after':'999999999'}});try{await safeFetch('https://example.com/busy');throw new Error('Expected failure');}catch(error){expect(error).toBeInstanceOf(SourceHttpError);expect(error).toMatchObject({status:503,retryAfterMs:86400000});}
});
it('ingests and restores a video above the former64MiB limit while preserving notes, positions and exact bytes',()=>{
 const source=join(directory,'large.mp4'),fd=openSync(source,'wx',0o600);writeSync(fd,mp4,0,mp4.length,0);ftruncateSync(fd,65*1024*1024+13);closeSync(fd);
 const hash=store.saveAssetFile(source,'video/mp4');importVideo(hash);store.update('stream-post',{status:'reading',progress:.5,position:123});store.annotate({postId:'stream-post',quote:'',note:'Keep this thought'});expect(store.reader('stream-post').posts[0].media[0].status).toBe('archived');
 const backup=join(directory,'backup');exportDirectory(store,backup);const restored=new Store(join(directory,'restored'));
 try{restoreDirectory(restored,backup);expect(restored.reader('stream-post').annotations[0].note).toBe('Keep this thought');expect(restored.reader('stream-post').item.position).toBe(123);expect(verifyAssetFile(join(restored.dir,'assets',hash),{hash,mime:'video/mp4',size:65*1024*1024+13}).hash).toBe(hash);}finally{restored.close();}
 const corrupt=openSync(join(store.dir,'assets',hash),'r+');writeSync(corrupt,Buffer.from('corrupt'),0,7,1024);closeSync(corrupt);expect(store.reader('stream-post').posts[0].media[0].status).toBe('missing or corrupt');expect(store.saveAssetFile(source,'video/mp4')).toBe(hash);expect(store.reader('stream-post').posts[0].media[0].status).toBe('archived');
});
it('rejects symlink and oversized source files before ingest and excludes corrupt files from backups',()=>{
 const source=join(directory,'clip.mp4');writeFileSync(source,mp4);const link=join(directory,'link.mp4');symlinkSync(source,link);expect(()=>store.saveAssetFile(link,'video/mp4')).toThrow();
 const tooLarge=join(directory,'huge.mp4'),fd=openSync(tooLarge,'wx');ftruncateSync(fd,MAX_ASSET_BYTES+1);closeSync(fd);expect(()=>inspectAssetFile(tooLarge)).toThrow('oversized');
 const hash=store.saveAssetFile(source,'video/mp4');importVideo(hash);writeFileSync(join(store.dir,'assets',hash),Buffer.alloc(mp4.length));expect(()=>exportDirectory(store,join(directory,'bad-backup'))).toThrow('verification');
});
it('serves exact streamed, suffix and open-ended ranges and rejects invalid ranges or corrupt assets',async()=>{
 const bytes=Buffer.concat([mp4,Buffer.from('0123456789abcdef')]),hash=store.saveAsset(bytes,'video/mp4');
 for(const [range,start,end] of [['bytes=4-12',4,12],['bytes=-5',bytes.length-5,bytes.length-1],['bytes=24-',24,bytes.length-1]] as const){const response=await GET(assetRequest(hash,range));expect(response.status).toBe(206);expect(response.headers.get('content-range')).toBe(`bytes ${start}-${end}/${bytes.length}`);expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes.subarray(start,end+1));}
 const full=await GET(assetRequest(hash));expect(full.status).toBe(200);expect(Buffer.from(await full.arrayBuffer())).toEqual(bytes);
 for(const range of ['bytes=-0','bytes=999-','bytes=4-2','bytes=0-1,4-5','bytes=999999999999999999999-'])expect((await GET(assetRequest(hash,range))).status).toBe(416);
 writeFileSync(join(store.dir,'assets',hash),Buffer.alloc(bytes.length));const corrupt=await GET(assetRequest(hash));expect(corrupt.status).toBe(400);expect(await corrupt.text()).toContain('verification');
});
it('streams local attachments and never retains rejected upload files',async()=>{
 store.import({format:'upload-test',posts:[postSchema.parse({id:'upload',text:'Attach here'})],bookmarkIds:['upload'],duplicates:0,issues:[]},'upload');
 const request=(body:Buffer)=>new Request('http://127.0.0.1:3210/api/assets?postId=upload',{method:'POST',headers:{host:'127.0.0.1:3210',origin:'http://127.0.0.1:3210'},body:new Uint8Array(body)});
 const saved=await POST(request(mp4));expect(saved.status).toBe(200);const data=await saved.json();expect(store.reader('upload').posts[0].media[0].hash).toBe(data.hash);expect(readdirSync(join(store.dir,'assets'))).toEqual([data.hash]);
 const rejected=await POST(request(Buffer.from('<html>active page</html>')));expect(rejected.status).toBe(400);expect(readdirSync(join(store.dir,'assets'))).toEqual([data.hash]);
});
it('repairs succeeded direct-media jobs only when bytes are absent or corrupt',()=>{
 const url='https://video.twimg.com/repair.mp4',hash=store.saveAsset(mp4,'video/mp4');store.enqueue('media',url);store.db.prepare("UPDATE jobs SET status='succeeded' WHERE url=?").run(url);store.db.prepare('INSERT INTO remote_assets VALUES(?,?)').run(url,hash);store.enqueue('media',url);expect(store.jobs()[0].status).toBe('succeeded');
 writeFileSync(join(store.dir,'assets',hash),'changed');store.enqueue('media',url);expect(store.jobs()[0].status).toBe('pending');expect(store.jobs()[0].attempts).toBe(0);
});
