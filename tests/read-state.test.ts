import { afterEach,beforeEach,expect,it } from 'vitest';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store';
import { postSchema } from '../src/domain';
import { exportLibrary,restoreLibrary } from '../src/backup';

let dir:string,store:Store;
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'margin-read-state-'));store=new Store(dir);});
afterEach(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
function seed(ids:string[]){store.import({format:'fixture',posts:ids.map(id=>postSchema.parse({id,text:`Readingstateneedle ${id}`,author:{id:'alice',name:'Alice',handle:'alice'}})),bookmarkIds:ids,issues:[],duplicates:0},'Reading state');}

it('maps legacy states to read or unread before counting and paging, including archived pieces',()=>{
 seed(['unread','reading','revisit','completed','archived','hidden']);
 for(const status of ['reading','revisit','completed'])store.update(status,{status});
 store.update('archived',{archived:true});store.update('hidden',{hidden:true});
 expect(store.list().total).toBe(5);
 expect(store.list({readState:'read'}).items.map(p=>p.id)).toEqual(['completed']);
 expect(store.list({readState:'unread'}).items.map(p=>p.id).sort()).toEqual(['archived','reading','revisit','unread']);
 expect(store.list({status:'reading'}).items.map(p=>p.id)).toEqual(['reading']);
 expect(store.list({view:'archive'}).items.map(p=>p.id)).toEqual(['archived']);
 expect(store.list({view:'hidden',readState:'unread'}).items.map(p=>p.id)).toEqual(['hidden']);
});

it('combines binary reading state with search, collection, sorting and pagination',()=>{
 const ids=Array.from({length:28},(_,i)=>`piece-${i}`);seed(ids);
 for(const id of ids)store.update(id,{collection:'Systems'});
 store.update(ids[27],{status:'completed'});store.update(ids[26],{collection:'Other'});
 const options={q:'Readingstateneedle',collection:'Systems',readState:'unread',sort:'oldest'};
 expect(store.list(options)).toMatchObject({total:26,page:1});
 expect(store.list(options).items.map(p=>p.id)).toEqual(ids.slice(0,24));
 expect(store.list({...options,page:2}).items.map(p=>p.id)).toEqual(ids.slice(24,26));
 store.update(ids[25],{status:'completed'});store.update(ids[24],{status:'completed'});
 expect(store.list({...options,page:2})).toMatchObject({total:24,items:[]});
 expect(store.list({...options,status:'completed'}).total).toBe(0);
});

it('changes completion independently of position, notes and legacy organization, through restart and backup',()=>{
 seed(['saved']);store.update('saved',{status:'reading',progress:.45,position:321,queued:true,favorite:true,archived:true,collection:'Systems',tags:['systems']});
 store.annotate({postId:'saved',quote:'Readingstateneedle',start:0,end:18,note:'Keep this thought'});
 const before=store.reader('saved');store.update('saved',{status:'completed'});
 expect(store.reader('saved').item).toEqual({...before.item,status:'completed'});
 // A delayed scroll save carries no status and cannot reverse completion.
 store.update('saved',{progress:.6,position:500});
 expect(store.reader('saved').item).toMatchObject({status:'completed',progress:.6,position:500});
 store.update('saved',{status:'unread'});store.close();store=new Store(dir);
 expect(store.reader('saved').item).toMatchObject({status:'unread',progress:.6,position:500,queued:true,favorite:true,archived:true});
 expect(store.reader('saved').annotations).toEqual(before.annotations);
 const other=new Store(join(dir,'restored'));try{restoreLibrary(other,exportLibrary(store));expect(other.reader('saved').item).toEqual(store.reader('saved').item);expect(other.reader('saved').annotations).toEqual(before.annotations);}finally{other.close();}
});
