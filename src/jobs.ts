import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { Store } from './store.ts';
import { safeFetch,safeFetchToFile,SourceHttpError } from './security.ts';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { xPostId,resolveXVideos,recordXVideos } from './x-video.ts';
export function mediaDownloadUrl(raw:string){const url=new URL(raw);if(url.hostname==='pbs.twimg.com'&&url.pathname.startsWith('/media/'))url.searchParams.set('name','orig');return url.href;}
function articleDownloadUrl(raw:string){const url=new URL(raw);if(url.protocol==='http:'&&!url.port)url.protocol='https:';return url.href;}
export async function runOne(store:Store){
 store.db.exec('CREATE TABLE IF NOT EXISTS job_control(key TEXT PRIMARY KEY,value INTEGER NOT NULL)');
 const now=Date.now();store.db.prepare("UPDATE jobs SET status='failed',error='A crashed job exhausted its retry limit; retry to restart it.',lease_until=0 WHERE status='running' AND lease_until<? AND attempts>=5").run(now);
 const job=store.transaction(()=>{const candidates=store.db.prepare("SELECT * FROM jobs WHERE (status='pending' OR status='running' AND lease_until<?) AND attempts<5 ORDER BY created_at LIMIT 10000").all(now);const next=Number(store.db.prepare("SELECT value FROM job_control WHERE key='x-next-request'").get()?.value||0);const r=candidates.find(c=>c.kind!=='media'||!xPostId(String(c.url)))||(now>=next?candidates.find(c=>c.kind==='media'&&xPostId(String(c.url))):undefined);if(!r)return;store.db.prepare("UPDATE jobs SET status='running',attempts=attempts+1,lease_until=? WHERE id=?").run(now+180000,r.id!);if(r.kind==='media'&&xPostId(String(r.url)))store.db.prepare("INSERT OR REPLACE INTO job_control VALUES('x-next-request',?)").run(now+1500);return r;});if(!job)return false;
 const attempt=Number(job.attempts)+1;const owned=()=>!!store.db.prepare("SELECT id FROM jobs WHERE id=? AND status='running' AND attempts=?").get(job.id!,attempt);
 try{
 if(job.kind==='media'&&xPostId(String(job.url))){const expectsVideo=store.allPosts().some(p=>p.media.some(m=>m.type==='video'&&(m.url===job.url||m.sourceUrl===job.url)));const clips=await resolveXVideos(String(job.url),!expectsVideo);store.transaction(()=>{if(owned()&&clips.length)recordXVideos(store,String(job.url),clips);});
 }else if(job.kind==='media'){
  const isVideo=new URL(String(job.url)).hostname==='video.twimg.com'||/\.(mp4|webm)(?:\?|$)/i.test(String(job.url));const result=await safeFetchToFile(mediaDownloadUrl(String(job.url)),join(store.dir,'assets'),(isVideo?512:64)*1024*1024);
  try{if(!['image/png','image/jpeg','image/gif','image/webp','video/mp4','video/webm','application/pdf'].includes(result.mime))throw new Error('Unsupported or unsafe media. The source did not return a supported media file.');if(isVideo&&!result.mime.startsWith('video/'))throw new Error('The video source returned a poster or another non-video file');if(owned()){const hash=store.saveAssetFile(result.path,result.mime);store.transaction(()=>{if(owned())store.db.prepare('INSERT INTO remote_assets VALUES(?,?) ON CONFLICT(url) DO UPDATE SET hash=excluded.hash').run(job.url!,hash);});}}finally{unlinkSync(result.path);}
 }else {
  // Request the encrypted form of an ordinary HTTP reference. The downloader
  // still validates credentials, port, DNS addresses and every redirect.
  const original=String(job.url),result=await safeFetch(articleDownloadUrl(original),4*1024*1024);
  if(!['text/html','application/xhtml+xml'].includes(result.mime))throw new Error('This resource is not a readable HTML article. Use the original link or import a PDF as media.');
  const {document}=parseHTML(result.bytes.toString('utf8'));
  const article=new Readability(document as unknown as Document,{charThreshold:150}).parse();
  if(!article?.textContent?.trim())throw new Error('No readable article was found. The source may require sign-in or scripts.');
  const byline=new URL(original).protocol==='http:'?[article.byline,`Preserved from ${result.url}`].filter(Boolean).join(' · ').slice(0,1000):article.byline||null;
  store.transaction(()=>{
   if(!owned())return;
   store.db.prepare('INSERT INTO articles VALUES(?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET title=excluded.title,text=excluded.text,byline=excluded.byline,created_at=excluded.created_at').run(original,article.title||'Archived article',article.textContent!.trim(),byline,new Date().toISOString());
   for(const post of store.allPosts().filter(post=>post.links.includes(original)))store.index(post);
  });
 }
 store.db.prepare("UPDATE jobs SET status='succeeded',error=NULL,lease_until=0 WHERE id=? AND status='running' AND attempts=?").run(job.id!,attempt);
 }catch(e){if(e instanceof SourceHttpError&&e.status===429&&xPostId(String(job.url)))store.db.prepare("INSERT OR REPLACE INTO job_control VALUES('x-next-request',?)").run(Date.now()+Math.max(e.retryAfterMs||0,30*60*1000));store.db.prepare("UPDATE jobs SET status='failed',error=?,lease_until=0 WHERE id=? AND status='running' AND attempts=?").run(e instanceof Error?e.message.slice(0,400):'Preservation failed',job.id!,attempt);}
 return true;
}
