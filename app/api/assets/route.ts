import { withStore,json } from '../../../src/http';
import { MAX_ASSET_BYTES,inspectAssetFile,verifyAssetFileDescriptor } from '../../../src/security';
import { constants,openSync,closeSync,createReadStream } from 'node:fs';
import { open,unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
export const dynamic='force-dynamic';
function rangeBounds(value:string,size:number){
 const m=value.match(/^bytes=(\d*)-(\d*)$/);if(!m||(!m[1]&&!m[2]))return;
 const first=m[1]?Number(m[1]):undefined,last=m[2]?Number(m[2]):undefined;
 if(first!==undefined&&!Number.isSafeInteger(first)||last!==undefined&&!Number.isSafeInteger(last))return;
 const start=first??Math.max(0,size-(last??0)),end=first!==undefined?(last===undefined?size-1:Math.min(last,size-1)):size-1;
 if(start>end||start>=size||first===undefined&&last===0)return;return {start,end};
}
export async function GET(request:Request){return withStore(request,false,store=>{
 const hash=new URL(request.url).searchParams.get('hash')||'';if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid asset identifier');const row=store.db.prepare('SELECT * FROM assets WHERE hash=?').get(hash);if(!row)throw new Error('Asset not found');
 const fd=openSync(join(store.dir,'assets',hash),constants.O_RDONLY|constants.O_NOFOLLOW);let handedOff=false;
 try{
  const {size}=verifyAssetFileDescriptor(fd,{hash,mime:String(row.mime),size:Number(row.size)});
  const headers:Record<string,string>={'Content-Type':String(row.mime),'Accept-Ranges':'bytes','Cache-Control':'private, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'};
  const range=request.headers.get('range'),bounds=range?rangeBounds(range,size):undefined;
  if(range&&!bounds)return new Response(null,{status:416,headers:{'Content-Range':`bytes */${size}`}});
  const start=bounds?.start??0,end=bounds?.end??size-1;headers['Content-Length']=String(end-start+1);if(bounds)headers['Content-Range']=`bytes ${start}-${end}/${size}`;
  const stream=createReadStream('',{fd,autoClose:true,start,end,highWaterMark:64*1024});handedOff=true;
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>,{status:bounds?206:200,headers});
 }finally{if(!handedOff)closeSync(fd);}
});}
export async function POST(request:Request){return withStore(request,true,async store=>{
 const id=new URL(request.url).searchParams.get('postId')||'',p=store.getPost(id);if(!p)throw new Error('Choose a captured post first');if(Number(request.headers.get('content-length'))>MAX_ASSET_BYTES)throw new Error('Request is too large');
 const reader=request.body?.getReader();if(!reader)throw new Error('Choose a media file first');const path=join(store.dir,'assets',`.pending-upload-${randomUUID()}`);let handle:Awaited<ReturnType<typeof open>>|undefined;
 try{
  handle=await open(path,'wx',0o600);let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_ASSET_BYTES)throw new Error('Request is too large');let offset=0;while(offset<value.length){const written=await handle.write(value,offset,value.length-offset);if(!written.bytesWritten)throw new Error('Could not write uploaded media');offset+=written.bytesWritten;}}
  if(request.signal.aborted)throw new Error('Media upload was cancelled');await handle.sync();await handle.close();handle=undefined;
  const {mime}=inspectAssetFile(path);if(!mime)throw new Error('Use a PNG, JPEG, GIF, WebP, MP4, WebM, or PDF file');const hash=store.saveAssetFile(path,mime),type=mime.startsWith('image/')?'image':mime==='application/pdf'?'pdf':'video';
  store.import({format:'Local media attachment',posts:[{...p,media:[...p.media,{hash,type,mime,alt:'Imported local media'}]}],bookmarkIds:[],duplicates:0,issues:[]},'Local media attachment');return json({hash,mime});
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();if(handle)await handle.close().catch(()=>{});await unlink(path).catch(()=>{});}
});}
