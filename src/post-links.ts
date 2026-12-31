import {urlSchema,type Annotation,type Post} from './domain.ts';
export type TextRun={start:number;end:number;text:string;href?:string;note?:Annotation};
export function postTextRuns(text:string,entities:Post['linkEntities']=[],notes:Annotation[]=[]):TextRun[]{
 const destinations=new Map((entities||[]).filter(e=>urlSchema.safeParse(e.shortUrl).success&&urlSchema.safeParse(e.expandedUrl).success).map(e=>[e.shortUrl,e.expandedUrl]));
 const valid:Annotation[]=[];
 for(const note of notes.filter(n=>n.quote&&n.start!==null&&n.end!==null&&text.slice(n.start,n.end)===n.quote).sort((a,b)=>a.start!-b.start!))if(!valid.length||note.start!>=valid[valid.length-1].end!)valid.push(note);
 const runs:TextRun[]=[];
 function plain(start:number,end:number){const cuts=[start,...valid.flatMap(n=>[n.start!,n.end!]).filter(p=>p>start&&p<end),end].sort((a,b)=>a-b);for(let i=1;i<cuts.length;i++)if(cuts[i]>cuts[i-1])runs.push({start:cuts[i-1],end:cuts[i],text:text.slice(cuts[i-1],cuts[i]),note:valid.find(n=>n.start!<=cuts[i-1]&&n.end!>=cuts[i])});}
 let cursor=0;
 for(const match of text.matchAll(/https?:\/\/[^\s<>"\u0000-\u001f]+/gu)){
  let raw=match[0].replace(/[.,;!]+$/u,'');
  for(const [open,close]of [['(',')'],['[',']']])while(raw.endsWith(close)&&raw.split(close).length>raw.split(open).length)raw=raw.slice(0,-1);
  // A preserved t.co entity establishes the token boundary before closing
  // punctuation or a source replacement character. Keep longer unknown URLs
  // and exact entity matches intact.
  const short=raw.match(/^https?:\/\/t\.co\/[A-Za-z0-9]+/u)?.[0];
  if(short&&!destinations.has(raw)&&destinations.has(short)&&/^[`'’”:…?\uFFFC\uFFFD]+$/u.test(raw.slice(short.length)))raw=short;
  if(!urlSchema.safeParse(raw).success)continue;
  const start=match.index!,end=start+raw.length;plain(cursor,start);runs.push({start,end,text:destinations.get(raw)||raw,href:destinations.get(raw)||raw,note:valid.find(n=>n.start!<end&&n.end!>start)});cursor=end;
 }
 plain(cursor,text.length);return runs;
}
// A selected part of a displayed URL refers to the whole original URL token.
// Ordinary text retains exact original offsets even after expanded links.
export function originalTextOffset(container:Element,node:Node,offset:number,edge:'start'|'end'){
 const element=node.nodeType===3?node.parentElement:node as Element;
 const link=element?.closest('[data-link-raw]');
 if(link&&container.contains(link))return Number(link.getAttribute(edge==='start'||offset===0?'data-source-start':'data-source-end'));
 const prefix=document.createRange();prefix.selectNodeContents(container);prefix.setEnd(node,offset);const fragment=prefix.cloneContents();
 for(const anchor of fragment.querySelectorAll('[data-link-raw]'))anchor.textContent=anchor.getAttribute('data-link-raw');
 return fragment.textContent?.length||0;
}
