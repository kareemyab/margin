import { isXClipper,parseXClipper } from './xclipper.ts';
import { parseXBrowserCapture } from './x-browser.ts';
import { postSchema,idSchema,sourceUrl, type ParsedImport,type Post } from './domain.ts';
export const MAX_IMPORT_BYTES=20*1024*1024;
const record=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
export function parseImport(input:string,name='import.json'):ParsedImport {
 if(Buffer.byteLength(input)>MAX_IMPORT_BYTES)throw new Error('Import exceeds 20 MB. Split the export into smaller files.');
 const out:ParsedImport={format:'Margin JSON v1',posts:[],bookmarkIds:[],issues:[],duplicates:0};
 let rows:unknown[]=[];let suppliedBookmarkIds=false;
 if(/^https:\/\/(?:x|twitter)\.com\/(?:[^/]+\/status|i\/status)\/\d+/.test(input.trim())){
 const id=input.trim().match(/status\/(\d+)/)![1];rows=[{id,text:'',url:sourceUrl(id),capture:'missing'}];out.format='Post URL (content not retrieved)';
 }else if(/\.md$/i.test(name)) {out.format='Markdown frontmatter (fixture-backed)'; rows=[parseMarkdown(input)];
 }else if(/\.csv$/i.test(name)){out.format='Margin CSV v1';rows=csv(input).map(r=>({id:r.id,text:r.text,title:r.title||undefined,author:r.handle?{id:r.handle,name:r.author||r.handle,handle:r.handle}:null,url:r.url||undefined,replyTo:r.reply_to||null,publishedAt:r.published_at||null,capture:r.capture||'full'}));
 }else {
 let clean=input.replace(/^\uFEFF/,'').trim();
 if(clean.startsWith('window.YTD.bookmark.part0')){clean=clean.replace(/^window\.YTD\.bookmark\.part0\s*=\s*/,'').replace(/;\s*$/,'');out.format='X archive bookmark.js';}
 let json:unknown;try{json=JSON.parse(clean);}catch{throw new Error('This file is not valid JSON, bookmark.js, Markdown, CSV, or an X post URL.');}
 const obj=record(json);
 if(obj.format==='margin-x-browser')return parseXBrowserCapture(json);
 if(isXClipper(json))return parseXClipper([json]);
 if(Array.isArray(json)&&json.length&&json.every(isXClipper))return parseXClipper(json);
 if(obj.format==='margin-library'&&obj.version===1){rows=Array.isArray(obj.posts)?obj.posts:[]; if(Array.isArray(obj.bookmarkIds)){out.bookmarkIds=obj.bookmarkIds.map(x=>idSchema.parse(x));suppliedBookmarkIds=true;}}
 else if(Array.isArray(json)){rows=json;out.format=out.format==='X archive bookmark.js'?out.format:'Post array (canonical or X archive)';}
 else if(obj.format==='margin-import'&&obj.version===1&&Array.isArray(obj.posts)){rows=obj.posts;if(Array.isArray(obj.bookmarkIds)){out.bookmarkIds=obj.bookmarkIds.map(x=>idSchema.parse(x));suppliedBookmarkIds=true;}}
 else throw new Error('Unrecognized export schema. Use Margin JSON v1 or an X bookmark archive. XClipper JSON must be converted using its documented adapter once validated.');
 }
 if(rows.length>50000)throw new Error('Import exceeds 50,000 records.');
 const seen=new Set<string>();
 rows.forEach((row,index)=>{try{
 const r=record(row);let p:Post;
 if(r.bookmark){const b=record(r.bookmark);p=postSchema.parse({id:b.tweetId,text:'',url:sourceUrl(String(b.tweetId)),capture:'missing'});}
 else if(r.tweet){const t=record(r.tweet),entities=record(t.entities),urls=Array.isArray(entities.urls)?entities.urls.map(record):[];p=postSchema.parse({id:t.id_str,text:t.full_text,linkEntities:urls.filter(e=>typeof e.url==='string'&&typeof e.expanded_url==='string').map(e=>({shortUrl:e.url,expandedUrl:e.expanded_url})),links:urls.map(e=>e.expanded_url).filter(v=>typeof v==='string'),replyTo:t.in_reply_to_status_id_str||null,publishedAt:t.created_at||null,url:sourceUrl(String(t.id_str)),capture:t.full_text?'full':'missing'});}
 else p=postSchema.parse(r);
 if(seen.has(p.id))out.duplicates++;seen.add(p.id);out.posts.push(p);
  }catch(e){out.issues.push({index,id:typeof record(row).id==='string'?String(record(row).id):undefined,message:e instanceof Error?e.message.slice(0,350):'Invalid record'});}});
 if(!suppliedBookmarkIds)out.bookmarkIds=[...seen];
 out.bookmarkIds=[...new Set(out.bookmarkIds)];return out;
}
function parseMarkdown(text:string){
 const front=text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);const meta:Record<string,string>={};
 for(const line of front?.[1].split('\n')||[]){const m=line.match(/^([\w]+):\s*(.*)$/);if(m)meta[m[1]]=m[2].replace(/^['"]|['"]$/g,'');}
 const url=meta.source||meta.url;const id=meta.id||url?.match(/status\/(\d+)/)?.[1];if(!id)throw new Error('Markdown needs an id or source post URL in frontmatter.');
 return {id,text:text.slice(front?.[0].length||0),title:meta.title,author:meta.handle?{id:meta.handle.replace('@',''),handle:meta.handle.replace('@',''),name:meta.author||meta.handle}:null,publishedAt:meta.date||meta.published||null,url,capture:'partial'};
}
function csv(text:string){
 const rows:string[][]=[];let row:string[]=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(cell);cell='';}else if(c==='\n'&&!quoted){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}else cell+=c;}
 if(quoted)throw new Error('Unclosed CSV quote');if(cell||row.length){row.push(cell);rows.push(row);}const header=(rows.shift()||[]).map(h=>h.replace(/^\uFEFF/,'').trim());if(!header.includes('id')||!header.includes('text'))throw new Error('CSV requires id and text columns.');return rows.filter(r=>r.some(Boolean)).map(r=>Object.fromEntries(header.map((h,i)=>[h.trim(),r[i]||''])));
}
