import { z } from 'zod';
import { postSchema,urlSchema,linkEntitySchema,type ParsedImport,type Post } from './domain.ts';
import { parseXVideos,xPostId } from './x-video.ts';

// This is a credential-free, whitelisted capture of a response delivered by
// normal browser navigation. It never makes or replays authenticated requests.
const numericId=z.string().regex(/^\d{1,30}$/);
const owner=z.object({id:numericId,name:z.string().max(300),handle:z.string().regex(/^[A-Za-z0-9_]{1,100}$/)});
const variant=z.object({url:urlSchema,content_type:z.string().max(100),bitrate:z.number().int().nonnegative().max(1e9).optional()});
const sourceMedia=z.object({id_str:numericId.optional(),type:z.enum(['photo','video','animated_gif']),media_url_https:urlSchema,alt:z.string().max(1000).default(''),video_info:z.object({duration_millis:z.number().finite().nonnegative().max(86400000).optional(),variants:z.array(variant).max(40)}).optional()});
const deliveredPost=z.object({id:numericId,linkEntities:z.array(linkEntitySchema).max(1000).optional(),author:owner.nullable(),title:z.string().max(1000).optional(),embeddedIds:z.array(numericId).max(100).optional(),text:z.string().max(200000),truncated:z.boolean(),publishedAt:z.string().max(100).optional(),replyTo:numericId.nullable(),replyToAuthor:numericId.nullable(),conversationId:numericId.nullable(),quoteId:numericId.nullable(),links:z.array(urlSchema).max(1000),media:z.array(sourceMedia).max(20),articleMedia:z.array(sourceMedia.extend({id_str:numericId})).max(100).optional(),cardMedia:z.array(sourceMedia).max(20).optional(),mediaIssues:z.array(z.string().max(400)).max(20).optional()});
const capture=z.object({format:z.literal('margin-x-browser'),version:z.literal(1),sourceUrl:urlSchema,capturedAt:z.string().datetime(),posts:z.array(deliveredPost).max(5000),unavailable:z.array(z.object({id:numericId,observation:z.string().max(400)})).max(100).default([])});

export function parseXBrowserCapture(raw:unknown):ParsedImport {
 const data=capture.parse(raw),targetId=xPostId(data.sourceUrl);
 if(!targetId)throw new Error('Browser capture needs an HTTPS X post source.');
 const byId=new Map<string,z.infer<typeof deliveredPost>>();let duplicates=0;
 for(const p of data.posts){if(byId.has(p.id))duplicates++;byId.set(p.id,p);}
 const target=byId.get(targetId);if(!target?.author)throw new Error('The delivered source must include the saved post and its author.');
 const authorId=target.author.id;
 const selected=new Set<string>([targetId]);let changed=true;
 while(changed){changed=false;for(const p of byId.values()){
  if(p.author?.id!==authorId||!p.replyTo||p.replyToAuthor!==authorId)continue;
  const parent=byId.get(p.replyTo);if(parent?.author?.id!==authorId)continue;
  if(selected.has(p.id)||selected.has(parent.id)){for(const id of [p.id,parent.id])if(!selected.has(id)){selected.add(id);changed=true;}}
 }}
 // Preserve source-confirmed self-reply fragments across missing posts, but do
 // not connect them by conversation ID or invent the missing parent's edge.
 for(const p of byId.values())if(p.author?.id===authorId&&p.replyToAuthor===authorId&&p.replyTo&&target.conversationId&&p.conversationId===target.conversationId)selected.add(p.id);
 const issues:ParsedImport['issues']=[];
 for(const p of byId.values())if(selected.has(p.id)&&p.replyTo&&p.replyToAuthor===authorId&&!byId.has(p.replyTo))issues.push({index:0,id:p.id,message:`Verified self-reply parent ${p.replyTo} is missing. Disconnected material remains separate.`});
 for(const gap of data.unavailable)issues.push({index:0,id:gap.id,message:gap.observation});
 // Quotes remain independent records and do not become part of the author chain.
 const threadIds=new Set(selected),quoteQueue=[...selected];
 for(let index=0;index<quoteQueue.length;index++){const p=byId.get(quoteQueue[index]);for(const id of [p?.quoteId,...(p?.embeddedIds||[]),...(p?.links||[]).map(xPostId)])if(id&&byId.has(id)&&!selected.has(id)){selected.add(id);quoteQueue.push(id);}}
 const posts:Post[]=[];
 for(const id of selected){const p=byId.get(id)!;const url=`https://x.com/${p.author?.handle||'i'}/status/${p.id}`;
  for(const message of p.mediaIssues||[])issues.push({index:0,id:p.id,message});
  const images:Post['media']=[...p.media,...(p.articleMedia||[])].filter(m=>m.type==='photo').map(m=>{const u=new URL(m.media_url_https);if(u.protocol!=='https:'||u.hostname!=='pbs.twimg.com'||u.port)throw new Error('Unsupported browser image destination');return {type:'image',url:u.href,alt:m.alt};});
  const card=p.cardMedia?.length?{binding_values:{unified_card:{string_value:JSON.stringify({media_entities:Object.fromEntries(p.cardMedia.map((m,i)=>[m.id_str||String(i),m]))})}}}:undefined;
  const videos=parseXVideos({id_str:p.id,mediaDetails:p.media,card},url,true);
  const articleVideos=(p.articleMedia||[]).filter(m=>m.type!=='photo');
  for(let offset=0;offset<articleVideos.length;offset+=20){const entities=Object.fromEntries(articleVideos.slice(offset,offset+20).map(m=>[m.id_str,m]));videos.push(...parseXVideos({id_str:p.id,card:{binding_values:{unified_card:{string_value:JSON.stringify({media_entities:entities})}}}},url,true));}
  posts.push(postSchema.parse({id:p.id,title:p.title,linkEntities:p.linkEntities,embeddedIds:p.embeddedIds,text:p.text,author:p.author,url,publishedAt:p.publishedAt&&Number.isFinite(Date.parse(p.publishedAt))?new Date(p.publishedAt).toISOString():null,replyTo:p.replyTo,conversationId:p.conversationId,quoteId:p.quoteId,capture:p.truncated?'partial':'full',threadComplete:false,capturedFor:threadIds.has(id)?[targetId]:undefined,media:[...images,...videos],links:p.links}));
 }
 return {format:'X browser-delivered self-replies v1',posts,bookmarkIds:[],issues,duplicates};
}
