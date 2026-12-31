import type { Post } from './domain.ts';
export function reconstruct(posts:Post[],bookmarkId:string){
 const map=new Map(posts.map(p=>[p.id,p]));const selected=map.get(bookmarkId);if(!selected)return {posts:[],warnings:['Post content is missing.'],complete:false,branches:[] as string[]};
 const warnings=new Set<string>();let root=selected;const ancestors=new Set<string>();
 while(root.replyTo||root.inferredReplyTo){if(ancestors.has(root.id)){warnings.add('A cycle in reply relationships was detected.');break;}ancestors.add(root.id);const parent=map.get((root.replyTo||root.inferredReplyTo)!);if(!parent){warnings.add(`Parent post ${root.replyTo||root.inferredReplyTo} is missing.`);break;}if(!root.author||!parent.author){warnings.add('An author is missing; thread membership cannot be verified.');break;}if(root.author.id!==parent.author.id)break;root=parent;}
 const children=new Map<string,Post[]>();for(const p of posts){if(p.replyTo||p.inferredReplyTo){const parent=map.get((p.replyTo||p.inferredReplyTo)!);if(parent&&p.author&&parent.author&&p.author.id===parent.author.id){const list=children.get(parent.id)||[];list.push(p);children.set(parent.id,list);}}}
 const ordered:Post[]=[],visited=new Set<string>(),branches:string[]=[];const stack=[root];
 while(stack.length){const p=stack.pop()!;if(visited.has(p.id)){warnings.add('A cycle or repeated edge in reply relationships was detected.');continue;}visited.add(p.id);ordered.push(p);const list=(children.get(p.id)||[]).sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}));if(list.length>1){branches.push(p.id);warnings.add('This author thread branches; each branch is shown after its parent.');}for(let i=list.length-1;i>=0;i--)stack.push(list[i]);}
 if(ordered.some(p=>p.inferredReplyTo&&!p.replyTo))warnings.add('Reading order is inferred from the exporter sequence; reply relationships are unverified.');
 if(!selected.author)warnings.add('Author metadata is unavailable.');if(ordered.some(p=>p.capture!=='full'))warnings.add('Some post text is missing or partially captured.');
 if(!ordered.every(p=>p.threadComplete))warnings.add('The source does not verify the end of this author thread.');
 return {posts:ordered,warnings:[...warnings],complete:!warnings.size,branches};
}
