import { mkdirSync,existsSync,readFileSync,writeFileSync,copyFileSync,lstatSync,renameSync,rmSync,openSync,fsyncSync,closeSync,chmodSync,constants } from 'node:fs';
import { join,resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Store } from './store.ts';
import { backupSchema,exportMetadata,restoreLibrary } from './backup.ts';
import { MAX_ASSET_BYTES,verifyAssetFile } from './security.ts';
const MAX_BACKUP_BYTES=100*1024*1024*1024;
const directorySchema=backupSchema.omit({assets:true,format:true}).extend({format:z.literal('margin-library-directory'),exportedAt:z.string().max(100),assets:z.array(z.object({hash:z.string().regex(/^[a-f0-9]{64}$/),mime:z.string().max(100),size:z.number().int().nonnegative().max(MAX_ASSET_BYTES)})).max(10000)});
function syncPath(path:string){const fd=openSync(path,'r');try{fsyncSync(fd);}finally{closeSync(fd);}}
function assetFile(root:string,asset:{hash:string;mime:string;size:number}){
 const path=join(root,'assets',asset.hash),stat=lstatSync(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==asset.size)throw new Error('Backup asset is missing, changed, or a symbolic link');
 verifyAssetFile(path,asset);return path;
}
export function exportDirectory(store:Store,destination:string){
 const target=resolve(destination);if(existsSync(target))throw new Error('Choose a new backup directory; existing files are never overwritten');
 const manifest=store.transaction(()=>directorySchema.parse({...exportMetadata(store),format:'margin-library-directory',assets:store.db.prepare('SELECT hash,mime,size FROM assets').all()}));
 if(manifest.assets.reduce((n,a)=>n+a.size,0)>MAX_BACKUP_BYTES)throw new Error('Directory backup exceeds 100 GB of media; copy the complete data directory for a larger backup');
 const serialized=JSON.stringify(manifest,null,2);if(Buffer.byteLength(serialized)>150*1024*1024)throw new Error('Backup metadata exceeds 150 MB');
 const temporary=target+'.pending-'+randomUUID();mkdirSync(join(temporary,'assets'),{recursive:true,mode:0o700});
 try{for(const asset of manifest.assets){const source=assetFile(store.dir,asset),destination=join(temporary,'assets',asset.hash);copyFileSync(source,destination,constants.COPYFILE_FICLONE);chmodSync(destination,0o600);assetFile(temporary,asset);syncPath(destination);}writeFileSync(join(temporary,'library.json'),serialized,{mode:0o600,flag:'wx',flush:true});syncPath(join(temporary,'assets'));syncPath(temporary);renameSync(temporary,target);syncPath(join(target,'..'));}catch(e){rmSync(temporary,{recursive:true,force:true});throw e;}
 return {path:target,bookmarks:manifest.bookmarkIds.length,assets:manifest.assets.length};
}
export function restoreDirectory(store:Store,directory:string){
 const root=resolve(directory);if(lstatSync(root).isSymbolicLink()||lstatSync(join(root,'assets')).isSymbolicLink())throw new Error('Backup directories cannot be symbolic links');
 const path=join(root,'library.json'),stat=lstatSync(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>150*1024*1024)throw new Error('Invalid or oversized backup manifest');const raw=readFileSync(path);if(raw.length>150*1024*1024)throw new Error('Backup metadata exceeds 150 MB');const manifest=directorySchema.parse(JSON.parse(raw.toString('utf8')));
 const hashes=new Set(manifest.assets.map(a=>a.hash));if(manifest.assets.reduce((n,a)=>n+a.size,0)>MAX_BACKUP_BYTES)throw new Error('Directory restore exceeds the 100 GB media limit');for(const mapping of manifest.remoteAssets)if(!hashes.has(mapping.hash))throw new Error('Backup mapping has no asset');for(const asset of manifest.assets)assetFile(root,asset);
 return store.transaction(()=>{for(const asset of manifest.assets)store.saveAssetFile(assetFile(root,asset),asset.mime);const report=restoreLibrary(store,{...manifest,format:'margin-library',assets:[],remoteAssets:[]});for(const mapping of manifest.remoteAssets)store.db.prepare('INSERT OR REPLACE INTO remote_assets VALUES(?,?)').run(mapping.url,mapping.hash);return report;});
}
