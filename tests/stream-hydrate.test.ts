import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store';
import { postSchema } from '../src/domain';
import * as security from '../src/security';

let dir:string,store:Store;
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'margin-stream-'));store=new Store(dir);});
afterEach(()=>{vi.restoreAllMocks();store.close();rmSync(dir,{recursive:true,force:true});});

it('hydrates stream batches without running synchronous SHA-256 verifyAssetFile disk reads',()=>{
 const png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0]);
 const hash=store.saveAsset(png,'image/png');
 const url='https://pbs.twimg.com/media/stream-test.png';
 store.db.prepare('INSERT INTO remote_assets VALUES(?,?)').run(url,hash);
 store.import({
  format:'fixture',
  posts:[
   postSchema.parse({id:'root-1',text:'Root post citing quote.',quoteId:'quote-1',author:{id:'a1',name:'Author One',handle:'a1'},media:[{type:'image',url}]}),
   postSchema.parse({id:'quote-1',text:'Quoted text visible first-hand.',author:{id:'a2',name:'Author Two',handle:'a2'}})
  ],
  bookmarkIds:['root-1'],issues:[],duplicates:0
 },'stream-fixture');

 const verifySpy=vi.spyOn(security,'verifyAssetFile');
 const hydrated=store.streamHydrate(['root-1','nonexistent','invalid id with spaces']);
 expect(Object.keys(hydrated.items)).toEqual(['root-1']);
 expect(hydrated.items['root-1'].posts[0].media[0]).toMatchObject({hash,mime:'image/png',status:'archived'});
 expect(hydrated.items['root-1'].quoted.map(q=>q.id)).toEqual(['quote-1']);
 expect(verifySpy).not.toHaveBeenCalled();

 // Deep reader still runs full SHA-256 verification.
 store.reader('root-1');
 expect(verifySpy).toHaveBeenCalled();
});

it('exposes unreadCount, hiddenCount, archivedAssets, and cooldownUntil in health()',()=>{
 const png=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
 store.saveAsset(png,'image/png');
 store.import({
  format:'fixture',
  posts:[
   postSchema.parse({id:'h1',text:'One'}),
   postSchema.parse({id:'h2',text:'Two'}),
   postSchema.parse({id:'h3',text:'Three'})
  ],
  bookmarkIds:['h1','h2','h3'],issues:[],duplicates:0
 },'health-fixture');
 store.update('h2',{status:'completed'});
 store.update('h3',{hidden:true});
 const h1=store.health();
 expect(h1).toMatchObject({bookmarks:3,posts:3,unreadCount:1,hiddenCount:1,archivedAssets:1,cooldownUntil:0});

 store.db.exec('CREATE TABLE IF NOT EXISTS job_control(key TEXT PRIMARY KEY,value INTEGER NOT NULL)');
 const until=Date.now()+60000;
 store.db.prepare("INSERT OR REPLACE INTO job_control VALUES('x-next-request',?)").run(until);
 expect(store.health().cooldownUntil).toBe(until);
});
