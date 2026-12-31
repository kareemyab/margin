import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { createHash,randomUUID } from 'node:crypto';
import { constants,openSync,closeSync,readSync,fstatSync } from 'node:fs';
import { open,unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { urlSchema } from './domain.ts';
import { withinDeadline } from './deadline.ts';
import { verifyBridgeToken } from './bridge.ts';
export const MAX_ASSET_BYTES=512*1024*1024;
export class SourceHttpError extends Error {
 status:number;retryAfterMs?:number;
 constructor(status:number,retryAfterMs?:number){super(`Source returned HTTP ${status}`);this.name='SourceHttpError';this.status=status;this.retryAfterMs=retryAfterMs;}
}
function retryAfter(raw:string|string[]|undefined){
 const value=Array.isArray(raw)?raw[0]:raw;if(!value)return;
 const seconds=/^\d+$/.test(value.trim())?Number(value)*1000:Date.parse(value)-Date.now();
 return Number.isFinite(seconds)?Math.min(24*60*60*1000,Math.max(0,seconds)):undefined;
}
export type AssetFileInfo={hash:string;size:number;mime?:string};
export function verifyAssetFileDescriptor(fd:number,expected?:{hash:string;mime?:string;size?:number},max=MAX_ASSET_BYTES):AssetFileInfo {
 const before=fstatSync(fd);if(!before.isFile()||!Number.isSafeInteger(before.size)||before.size<0||before.size>max)throw new Error('Invalid or oversized asset file');
 const hash=createHash('sha256'),buffer=Buffer.allocUnsafe(64*1024);let size=0,peek=Buffer.alloc(0);
 while(true){const count=readSync(fd,buffer,0,buffer.length,size);if(!count)break;size+=count;if(size>max)throw new Error('Asset exceeds the file size limit');if(!peek.length)peek=Buffer.from(buffer.subarray(0,Math.min(count,64)));hash.update(buffer.subarray(0,count));}
 const after=fstatSync(fd),result={hash:hash.digest('hex'),size,mime:mediaMime(peek)};
 if(size!==before.size||after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw new Error('Asset changed during integrity verification');
 if(expected&&(result.hash!==expected.hash||expected.size!==undefined&&size!==expected.size||expected.mime!==undefined&&result.mime!==expected.mime))throw new Error('Asset failed hash or media-type verification');
 return result;
}
export function inspectAssetFile(path:string,max=MAX_ASSET_BYTES):AssetFileInfo {
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{return verifyAssetFileDescriptor(fd,undefined,max);}finally{closeSync(fd);}
}
export function verifyAssetFile(path:string,expected:{hash:string;mime?:string;size?:number},max=MAX_ASSET_BYTES):AssetFileInfo {
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{return verifyAssetFileDescriptor(fd,expected,max);}finally{closeSync(fd);}
}
export function isExtensionOrigin(origin:string|null):boolean {
 return !!origin&&/^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin);
}
export function localRequest(request:Request,mutation=false,options?:{bridgeDir?:string}):{viaBridge:boolean}{
 const u=new URL(request.url),loopback=['127.0.0.1','localhost','[::1]'];if(!loopback.includes(u.hostname))throw new Error('Local requests only');
 const host=request.headers.get('host');if(!host)throw new Error('Invalid Host header');const authority=new URL(`${u.protocol}//${host}`);
 // Next may use localhost internally even when the browser visits 127.0.0.1.
 // Validate the actual browser authority independently before trusting its origin.
 if(!loopback.includes(authority.hostname)||authority.host!==host||authority.port!==u.port||authority.username||authority.password||authority.pathname!=='/'||authority.search||authority.hash)throw new Error('Invalid Host header');
 if(request.headers.get('sec-fetch-site')==='cross-site')throw new Error('Cross-site requests are blocked');
 if(mutation){
  const origin=request.headers.get('origin');
  if(origin===authority.origin)return {viaBridge:false};
  if(options?.bridgeDir&&isExtensionOrigin(origin)&&verifyBridgeToken(options.bridgeDir,request.headers.get('x-margin-bridge-token')))return {viaBridge:true};
  throw new Error('This action must originate from Margin.');
 }
 return {viaBridge:false};
}
export async function boundedBody(request:Request,max=20*1024*1024){if(Number(request.headers.get('content-length'))>max)throw new Error('Request is too large');const reader=request.body?.getReader();if(!reader)return Buffer.alloc(0);const chunks:Uint8Array[]=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw new Error('Request is too large');}chunks.push(value);}}finally{reader.releaseLock();}return Buffer.concat(chunks);}
export function publicAddress(address:string){if(isIP(address)===4){const [a,b]=address.split('.').map(Number);return !(a===0||a===10||a===127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a===192&&b===0||a===192&&b===2||a===198&&(b===18||b===19||b===51)||a===203&&b===0||a>=224);}if(isIP(address)===6){const s=address.toLowerCase();return /^2[0-9a-f]{3}:/.test(s)&&!s.startsWith('2001:db8:')&&!s.startsWith('2001:0:')&&!s.startsWith('2001::')&&!s.startsWith('2002:');}return false;}
export async function safeFetch(raw:string,max=32*1024*1024,redirects=0,deadline=Date.now()+30000):Promise<{bytes:Buffer;mime:string;url:string}>{
 const u=new URL(urlSchema.parse(raw));if(u.protocol!=='https:'||u.port&&u.port!=='443')throw new Error('Only public HTTPS URLs on port 443 can be archived.');if(redirects>4)throw new Error('Too many redirects');if(Date.now()>=deadline)throw new Error('Preservation timed out after 30 seconds');const addresses=await withinDeadline(lookup(u.hostname.replace(/^\[|\]$/g,''),{all:true}),deadline);if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw new Error('Local, private, reserved, and metadata network destinations are blocked.');const selected=addresses[0];
 return new Promise((resolve,reject)=>{const req=httpsRequest(u,{method:'GET',headers:{'User-Agent':'Margin/0.1 (user-initiated local preservation)','Accept':'*/*'},lookup:(_hostname,options,callback)=>options.all?callback(null,[selected]):callback(null,selected.address,selected.family)},res=>{
 if([301,302,303,307,308].includes(res.statusCode||0)){res.resume();if(!res.headers.location){reject(new Error('Redirect has no location'));return;}safeFetch(new URL(res.headers.location,u).href,max,redirects+1,deadline).then(resolve,reject);return;}
 if(res.statusCode!==200){res.resume();reject(new SourceHttpError(res.statusCode||0,retryAfter(res.headers['retry-after'])));return;}if(Number(res.headers['content-length'])>max){res.destroy();reject(new Error('Source exceeds the download limit'));return;}const parts:Buffer[]=[];let size=0;res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>max){res.destroy(new Error('Source exceeds the download limit'));return;}parts.push(chunk);});res.on('end',()=>resolve({bytes:Buffer.concat(parts),mime:String(res.headers['content-type']||'application/octet-stream').split(';')[0],url:u.href}));res.on('error',reject);
 });const timer=setTimeout(()=>req.destroy(new Error('Preservation timed out after 30 seconds')),Math.max(0,deadline-Date.now()));req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end();});
}
/** Download public media into a private temporary file without buffering its body. */
export async function safeFetchToFile(raw:string,directory:string,max=MAX_ASSET_BYTES,redirects=0,deadline=Date.now()+120000):Promise<{path:string;hash:string;mime:string;size:number;url:string}>{
 const u=new URL(urlSchema.parse(raw));if(u.protocol!=='https:'||u.port&&u.port!=='443')throw new Error('Only public HTTPS URLs on port 443 can be archived.');if(redirects>4)throw new Error('Too many redirects');if(!Number.isSafeInteger(max)||max<1||max>MAX_ASSET_BYTES)throw new Error('Invalid download size limit');if(Date.now()>=deadline)throw new Error('Preservation timed out');
 const addresses=await withinDeadline(lookup(u.hostname.replace(/^\[|\]$/g,''),{all:true}),deadline);if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw new Error('Local, private, reserved, and metadata network destinations are blocked.');const selected=addresses[0];
 return new Promise((resolve,reject)=>{
  const req=httpsRequest(u,{method:'GET',headers:{'User-Agent':'Margin/0.1 (user-initiated local preservation)','Accept':'*/*'},lookup:(_hostname,options,callback)=>options.all?callback(null,[selected]):callback(null,selected.address,selected.family)},res=>{
   if([301,302,303,307,308].includes(res.statusCode||0)){res.resume();if(!res.headers.location){reject(new Error('Redirect has no location'));return;}safeFetchToFile(new URL(res.headers.location,u).href,directory,max,redirects+1,deadline).then(resolve,reject);return;}
   if(res.statusCode!==200){res.resume();reject(new SourceHttpError(res.statusCode||0,retryAfter(res.headers['retry-after'])));return;}
   if(Number(res.headers['content-length'])>max){res.destroy();reject(new Error('Source exceeds the download limit'));return;}
   const path=join(directory,`.pending-download-${randomUUID()}`);
   void (async()=>{
    let handle:Awaited<ReturnType<typeof open>>|undefined,complete=false;
    try{
     handle=await open(path,'wx',0o600);const hash=createHash('sha256');let size=0,peek=Buffer.alloc(0);
     for await(const value of res){const chunk=Buffer.isBuffer(value)?value:Buffer.from(value);size+=chunk.length;if(size>max)throw new Error('Source exceeds the download limit');if(Date.now()>=deadline)throw new Error('Preservation timed out');if(peek.length<64)peek=Buffer.concat([peek,chunk.subarray(0,64-peek.length)]);hash.update(chunk);let offset=0;while(offset<chunk.length){const written=await handle.write(chunk,offset,chunk.length-offset);if(!written.bytesWritten)throw new Error('Could not write downloaded media');offset+=written.bytesWritten;}}
     if(!size)throw new Error('Source returned an empty file');await handle.sync();await handle.close();handle=undefined;complete=true;
     resolve({path,hash:hash.digest('hex'),mime:mediaMime(peek)||String(res.headers['content-type']||'application/octet-stream').split(';')[0],size,url:u.href});
    }finally{if(handle)await handle.close().catch(()=>{});if(!complete){res.destroy();await unlink(path).catch(()=>{});}}
   })().catch(reject);
  });
  const timer=setTimeout(()=>req.destroy(new Error('Preservation timed out')),Math.max(0,deadline-Date.now()));req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end();
 });
}
export function mediaMime(bytes:Buffer):string|undefined {if(bytes.length<12)return;if(bytes.subarray(0,3).equals(Buffer.from([255,216,255])))return 'image/jpeg';if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';if(bytes.subarray(0,6).toString().startsWith('GIF8'))return 'image/gif';if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';if(bytes.subarray(4,8).toString()==='ftyp')return 'video/mp4';if(bytes.subarray(0,4).equals(Buffer.from([26,69,223,163])))return 'video/webm';if(bytes.subarray(0,5).toString()==='%PDF-')return 'application/pdf';}
