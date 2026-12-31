import { z } from 'zod';
export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
export const urlSchema = z.string().max(4096).refine(v=>{try{const u=new URL(v);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password;}catch{return false;}},'Use an HTTP or HTTPS URL without credentials');
export const mediaSchema = z.object({url:urlSchema.optional(),hash:z.string().regex(/^[a-f0-9]{64}$/).optional(),type:z.enum(['image','video','audio','pdf']),alt:z.string().max(1000).default(''),mime:z.string().max(100).optional(),hasAudio:z.boolean().optional(),acquisitionError:z.string().max(400).optional(),mediaId:idSchema.optional(),sourceUrl:urlSchema.optional(),sourcePostId:idSchema.optional(),posterUrl:urlSchema.optional(),durationMs:z.number().finite().nonnegative().max(24*60*60*1000).optional(),bitrate:z.number().int().nonnegative().max(1000000000).optional()});
export const linkEntitySchema=z.object({shortUrl:urlSchema,expandedUrl:urlSchema});
const basicPostSchema = z.object({id:idSchema,linkEntities:z.array(linkEntitySchema).max(1000).optional(),embeddedIds:z.array(idSchema).max(100).optional(),text:z.string().max(200000).default(''),title:z.string().max(1000).optional(),author:z.object({id:idSchema,name:z.string().max(300),handle:z.string().max(100)}).nullable().default(null),publishedAt:z.string().max(100).nullable().default(null),url:urlSchema.optional(),replyTo:idSchema.nullable().default(null),inferredReplyTo:idSchema.nullable().default(null),conversationId:idSchema.nullable().default(null),quoteId:idSchema.nullable().default(null),quoteSnapshot:z.object({text:z.string().max(200000),authorLabel:z.string().max(300),capture:z.enum(['partial','full'])}).optional(),capture:z.enum(['full','partial','missing']).default('full'),threadComplete:z.boolean().default(false),media:z.array(mediaSchema).max(100).default([]),links:z.array(urlSchema).max(1000).default([])});
export const browserContextSchema=z.array(idSchema).max(100);
export const postSchema=basicPostSchema.extend({capturedFor:browserContextSchema.optional()});
export type Post = z.infer<typeof postSchema>;
export type Asset = z.infer<typeof mediaSchema> & {status?:string;posterHash?:string;error?:string};
export type ImportIssue = {index:number;id?:string;message:string};
export type ParsedImport = {format:string;posts:Post[];bookmarkIds:string[];issues:ImportIssue[];duplicates:number};
export type LibraryItem = Post & {status:string;queued:boolean;favorite:boolean;hidden:boolean;archived:boolean;progress:number;position:number;collection:string;tags:string[];savedAt:string;threadCount:number;snippet?:string};
export type Annotation = {id:string;postId:string;quote:string;start:number|null;end:number|null;note:string;createdAt:string};
export function sourceUrl(id:string){return /^\d+$/.test(id)?`https://x.com/i/status/${id}`:undefined;}
