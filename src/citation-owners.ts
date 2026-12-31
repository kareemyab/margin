import {xPostId} from './x-post-url.mjs';
export type CitationRecord={id:string;authorId:string|null;replyTo:string|null;inferredReplyTo:string|null;quoteId:string|null;embeddedIds:string[];links:string[];capturedFor:string[]};

// Explicit reply parents are cited context, not same-author continuations.
// Capture provenance remains a terminal association.
export function citationOwners(records:CitationRecord[],bookmarks:Set<string>){
 const byId=new Map(records.map(record=>[record.id,record])),reverse=new Map<string,Set<string>>();
 const edge=(source:string,owner:string)=>{let owners=reverse.get(source);if(!owners){owners=new Set();reverse.set(source,owners);}owners.add(owner);};
 for(const record of records){
  const parentId=record.replyTo??record.inferredReplyTo,parent=parentId?byId.get(parentId):undefined;
  if(record.replyTo)edge(record.replyTo,record.id);
  if(record.authorId&&parent?.authorId===record.authorId){edge(record.id,parent.id);edge(parent.id,record.id);}
  for(const source of [record.quoteId,...record.embeddedIds,...record.links.map(xPostId)])if(source)edge(source,record.id);
 }
 return (id:string,limit=5001)=>{
  const seen=new Set([id]),queue=[id],owners=new Set<string>();
  for(let index=0;index<queue.length;index++){
   const current=queue[index];if(bookmarks.has(current))owners.add(current);
   for(const source of byId.get(current)?.capturedFor||[])if(bookmarks.has(source))owners.add(source);
   for(const next of reverse.get(current)||[])if(!seen.has(next)&&seen.size<limit){seen.add(next);queue.push(next);}
  }
  return [...owners];
 };
}
