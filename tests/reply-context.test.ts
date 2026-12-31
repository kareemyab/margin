import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {postSchema} from '../src/domain';
import {Store} from '../src/store';
const author=(id:string)=>({id,name:id,handle:id});
const post=(id:string,extra:Record<string,unknown>={})=>postSchema.parse({id,author:author(id),text:`Preserved ${id}.`,...extra});
let dir:string,store:Store;
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'margin-reply-context-'));store=new Store(dir);});
afterEach(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
const save=(posts:ReturnType<typeof post>[])=>store.import({format:'Reply context fixture',posts,bookmarkIds:['saved'],duplicates:0,issues:[]},'Explicit parent relationships');
it('makes a quoted reply parent readable without merging authors or following outside replies',()=>{
 save([post('saved',{quoteId:'reply'}),post('reply',{replyTo:'parent'}),post('parent',{replyTo:'saved',text:'Parent context needle.'}),post('outside',{replyTo:'reply'})]);
 store.annotate({postId:'parent',quote:'Parent context',start:0,end:14,note:'Keep the source identity'});
 const reader=store.reader('saved');
 expect(reader.posts.map(p=>p.id)).toEqual(['saved']);
 expect(reader.quoted.find(p=>p.id==='reply')).toMatchObject({replyContextId:'parent'});
 expect(reader.quoted.find(p=>p.id==='parent')).toMatchObject({replyContextId:'saved'});
 expect(reader.quoted.map(p=>p.id)).not.toContain('outside');
 expect(reader.quoted.length).toBeLessThanOrEqual(3);
 expect(reader.annotations[0]).toMatchObject({postId:'parent',quote:'Parent context',start:0,end:14});
});
it('recognizes a preserved different-author parent without calling it missing',()=>{
 save([post('saved',{replyTo:'parent'}),post('parent')]);
 const reader=store.reader('saved');
 expect(reader.posts.map(p=>p.id)).toEqual(['saved']);
 expect(reader.posts[0]).toMatchObject({replyContextId:'parent'});
 expect(reader.quoted.map(p=>p.id)).toContain('parent');
 expect(reader.warnings).not.toContain('Parent post parent is missing.');
});
it('finds parent passages through the containing bookmark while excluding unrelated replies',()=>{
 save([post('saved',{quoteId:'reply'}),post('reply',{replyTo:'parent'}),post('parent',{text:'Parentuniqueneedle is valuable context.'}),post('outside',{replyTo:'reply',text:'Outsideuniqueneedle is unrelated.'})]);
 expect(store.list({q:'Parentuniqueneedle'}).items.map(p=>p.id)).toEqual(['saved']);
 expect(store.list({q:'Outsideuniqueneedle'}).items).toEqual([]);
 store.annotate({postId:'parent',quote:'Parentuniqueneedle',start:0,end:18,note:'Read in context'});
 expect(store.highlights()[0].bookmarkId).toBe('saved');
});
