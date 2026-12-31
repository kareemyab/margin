import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { postSchema,idSchema,urlSchema } from './domain.ts';
import { Store } from './store.ts';
import { mediaMime } from './security.ts';
const readingSchema=z.object({id:idSchema,savedAt:z.string().max(100),status:z.enum(['unread','reading','completed','revisit']),queued:z.boolean(),favorite:z.boolean(),hidden:z.boolean(),archived:z.boolean(),progress:z.number().min(0).max(1),position:z.number().min(0).max(1e7),collection:z.string().max(100),tags:z.array(z.string().max(60)).max(30)});
const annotationSchema=z.object({id:idSchema,postId:idSchema,quote:z.string().max(200000),start:z.number().int().nonnegative().nullable(),end:z.number().int().nonnegative().nullable(),note:z.string().max(20000),createdAt:z.string().max(100)});
export const backupSchema=z.object({format:z.literal('margin-library'),version:z.literal(1),posts:z.array(postSchema).max(50000),bookmarkIds:z.array(idSchema).max(50000),reading:z.array(readingSchema).max(50000),annotations:z.array(annotationSchema).max(100000),assets:z.array(z.object({hash:z.string().regex(/^[a-f0-9]{64}$/),mime:z.string().max(100),base64:z.string().max(90*1024*1024)})).max(10000),remoteAssets:z.array(z.object({url:urlSchema,hash:z.string().regex(/^[a-f0-9]{64}$/)})).max(100000),articles:z.array(z.object({url:urlSchema,title:z.string().max(1000),text:z.string().max(4000000),byline:z.string().max(1000).nullable(),createdAt:z.string().max(100)})).max(50000)});
export function exportLibrary(store:Store){
 const rows=store.db.prepare('SELECT * FROM assets').all();let total=0;
 if(rows.reduce((n,r)=>n+Number(r.size),0)>90*1024*1024)throw new Error('Portable JSON backup exceeds 90 MB of media. Use Save full backup on this Mac for a larger portable backup.');
 const assets=rows.map(r=>{const bytes=readFileSync(join(store.dir,'assets',String(r.hash)));total+=bytes.length;if(total>90*1024*1024)throw new Error('Portable JSON backup exceeds 90 MB of media. Use Save full backup on this Mac for a larger portable backup.');if(createHash('sha256').update(bytes).digest('hex')!==r.hash)throw new Error(`Asset ${r.hash} failed integrity verification. Restore it before backing up.`);return {hash:String(r.hash),mime:String(r.mime),base64:bytes.toString('base64')};});
 const backup={...exportMetadata(store),assets};
 if(Buffer.byteLength(JSON.stringify(backup))>150*1024*1024)throw new Error('Portable backup exceeds 150 MB. Use Save full backup on this Mac for a larger portable backup.');return backup;
}
export function exportMetadata(store:Store){const bookmarks=store.db.prepare('SELECT * FROM bookmarks').all();
 return {format:'margin-library',version:1,exportedAt:new Date().toISOString(),posts:store.allPosts(),bookmarkIds:bookmarks.map(r=>String(r.id)),reading:bookmarks.map(r=>({id:String(r.id),savedAt:String(r.saved_at),status:String(r.status),queued:Boolean(r.queued),favorite:Boolean(r.favorite),hidden:Boolean(r.hidden),archived:Boolean(r.archived),progress:Number(r.progress),position:Number(r.position),collection:String(r.collection),tags:JSON.parse(String(r.tags))})),annotations:store.annotations(store.allPosts().map(p=>p.id)),assets:[],remoteAssets:store.db.prepare('SELECT url,hash FROM remote_assets').all(),articles:store.db.prepare('SELECT url,title,text,byline,created_at AS createdAt FROM articles').all()};
}
export function restoreLibrary(store:Store,input:unknown){
 const backup=backupSchema.parse(input);const postIds=new Set(backup.posts.map(p=>p.id));const assetIds=new Set(backup.assets.map(a=>a.hash));
 for(const a of backup.annotations)if(!postIds.has(a.postId))throw new Error('Backup contains an annotation with no post');
 for(const m of backup.remoteAssets)if(!assetIds.has(m.hash))throw new Error('Backup contains a media mapping with no asset');
 let totalBytes=0;const decoded=backup.assets.map(a=>{if(!/^[A-Za-z0-9+/]*={0,2}$/.test(a.base64))throw new Error('Invalid base64 media');const bytes=Buffer.from(a.base64,'base64');totalBytes+=bytes.length;if(totalBytes>90*1024*1024)throw new Error('Backup media exceeds 90 MB');if(createHash('sha256').update(bytes).digest('hex')!==a.hash||mediaMime(bytes)!==a.mime)throw new Error('Backup asset failed hash or media-type verification');return {...a,bytes};});
 return store.transaction(()=>{for(const a of decoded)store.saveAsset(a.bytes,a.mime);const report=store.import({format:'Margin portable backup v1',posts:backup.posts,bookmarkIds:backup.bookmarkIds,duplicates:0,issues:[]},'Restored portable library');
 for(const r of backup.reading){store.update(r.id,r);store.db.prepare('UPDATE bookmarks SET saved_at=? WHERE id=?').run(r.savedAt,r.id);}
 for(const a of backup.annotations)store.db.prepare('INSERT OR IGNORE INTO annotations VALUES(?,?,?,?,?,?,?)').run(a.id,a.postId,a.quote,a.start,a.end,a.note,a.createdAt);
 for(const m of backup.remoteAssets)store.db.prepare('INSERT OR REPLACE INTO remote_assets VALUES(?,?)').run(m.url,m.hash);
 for(const a of backup.articles)store.db.prepare('INSERT OR REPLACE INTO articles VALUES(?,?,?,?,?)').run(a.url,a.title,a.text,a.byline,a.createdAt);
 for(const p of store.allPosts())store.index(p);return report;});
}
