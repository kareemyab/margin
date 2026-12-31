import type {Post} from './domain.ts';
import {xPostId} from './x-post-url.mjs';
export {xPostId} from './x-post-url.mjs';
// An explicit link is a citation, never evidence of an author self-reply.
export function linkedPostIds(post:Pick<Post,'id'|'links'|'quoteId'|'embeddedIds'>):string[]{
 const existing=new Set([post.id,post.quoteId,...(post.embeddedIds||[])]);
 return [...new Set(post.links.map(xPostId).filter((id):id is string=>!!id&&!existing.has(id)))];
}
