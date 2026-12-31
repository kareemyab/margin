import { z } from 'zod';
import type { Post } from './domain.ts';
import { Store } from './store.ts';
import { safeFetch } from './security.ts';

import {xPostId} from './x-post.ts';
export {xPostId} from './x-post.ts';
function cdnUrl(raw:string,host:string){const u=new URL(raw);if(u.protocol!=='https:'||u.hostname!==host||u.port||u.username||u.password)throw new Error('Video metadata returned an unsupported media destination');return u.href;}
const variant=z.object({url:z.string().max(4096),content_type:z.string().max(100),bitrate:z.number().int().nonnegative().max(1000000000).optional()});
const details=z.object({id_str:z.string().regex(/^\d+$/).optional(),type:z.string().max(100),media_url_https:z.string().max(4096).optional(),video_info:z.object({duration_millis:z.number().finite().nonnegative().max(86400000).optional(),variants:z.array(variant).max(40).default([])}).optional()});
const unified=z.object({media_entities:z.record(z.string().max(100),details).refine(value=>Object.keys(value).length<=20).default({})});
const card=z.object({binding_values:z.object({unified_card:z.object({string_value:z.string().max(1024*1024)}).optional()}).optional()});
const tweet=z.object({card:card.optional(),id_str:z.string().regex(/^\d+$/),mediaDetails:z.array(details).max(20).optional()});
const response=tweet.extend({quoted_tweet:tweet.optional()});
export function parseXVideos(raw:unknown,sourceUrl:string,allowEmpty=false):Post['media'] {
 const expected=xPostId(sourceUrl);if(!expected)throw new Error('Use a captured HTTPS X post URL');const parsed=response.safeParse(raw);if(!parsed.success)throw new Error('The public source exposes no complete video metadata. The post may be unavailable or require sign-in.');const data=parsed.data;if(data.id_str!==expected)throw new Error('Video metadata does not match the saved post');
 const owners=[data,...(data.quoted_tweet?[data.quoted_tweet]:[])];
 const clips:Post['media']=[];
 for(const owner of owners){
 const mediaList=(owner.mediaDetails||[]).map((media,index)=>({media,mediaId:`${owner.id_str}_${index}`}));const encoded=owner.card?.binding_values?.unified_card?.string_value;
 if(encoded!==undefined){let parsedCard;try{parsedCard=unified.parse(JSON.parse(encoded));}catch{throw new Error('The source card has incomplete or malformed video metadata.');}for(const media of Object.values(parsedCard.media_entities)){if(!['video','animated_gif'].includes(media.type))continue;const prior=mediaList.find(entry=>['video','animated_gif'].includes(entry.media.type)&&(media.id_str&&entry.media.id_str?entry.media.id_str===media.id_str:!!media.media_url_https&&entry.media.media_url_https===media.media_url_https));if(prior){const variants=[...new Map([...(prior.media.video_info?.variants||[]),...(media.video_info?.variants||[])].map(v=>[v.url,v])).values()];prior.media={...prior.media,...media,video_info:prior.media.video_info||media.video_info?{duration_millis:prior.media.video_info?.duration_millis??media.video_info?.duration_millis,variants}:undefined};continue;}mediaList.push({media,mediaId:`${owner.id_str}_card_${media.id_str||mediaList.length}`});}}
 for(const {media,mediaId} of mediaList){
  if(!['video','animated_gif'].includes(media.type))continue;
  const variants=(media.video_info?.variants||[]).filter(v=>v.content_type==='video/mp4').map(v=>({...v,url:cdnUrl(v.url,'video.twimg.com')})).filter(v=>new URL(v.url).pathname.endsWith('.mp4')).sort((a,b)=>(b.bitrate||0)-(a.bitrate||0));
  const base={type:'video' as const,mediaId,sourceUrl,sourcePostId:owner.id_str,posterUrl:media.media_url_https?cdnUrl(media.media_url_https,'pbs.twimg.com'):undefined,durationMs:media.video_info?.duration_millis,alt:owner.id_str===expected?'Archived X video':'Archived video from the quoted post'};
  if(!variants.length){clips.push({...base,acquisitionError:media.video_info?'This video exposes only a stream; no public MP4 file is available.':'The source declares a video but does not expose its playable file metadata.'});continue;}
  // Leave headroom for container overhead; use the highest practical rendition.
  const duration=media.video_info?.duration_millis;const chosen=variants.find(v=>!duration||!v.bitrate||v.bitrate*duration/8000*1.15<=512*1024*1024);
  if(!chosen){clips.push({...base,acquisitionError:'Every available MP4 rendition exceeds the 512 MB video limit.'});continue;}
  clips.push({...base,url:chosen.url,mime:'video/mp4',bitrate:chosen.bitrate});
 }
 }
 if(!clips.length&&!allowEmpty)throw new Error('The public source exposes no downloadable video.');return clips;
}
export async function resolveXVideos(sourceUrl:string,allowEmpty=false){const id=xPostId(sourceUrl);if(!id)throw new Error('Use a captured HTTPS X post URL');const result=await safeFetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=0`,2*1024*1024);return parseXVideos(JSON.parse(result.bytes.toString('utf8')),sourceUrl,allowEmpty);}
export function recordXVideos(store:Store,sourceUrl:string,clips:Post['media']){
 const posts=store.allPosts().filter(p=>p.url===sourceUrl||p.media.some(m=>m.type==='video'&&(m.url===sourceUrl||m.sourceUrl===sourceUrl)));
 if(!posts.length)throw new Error('This video source is not associated with a captured post');
 return store.transaction(()=>{const report=store.import({format:'Public X video metadata',posts:posts.map(p=>({...p,media:[...p.media.filter(m=>m.url!==sourceUrl),...clips.map(clip=>{const prior=p.media.find(m=>m.mediaId===clip.mediaId);return {...clip,acquisitionError:clip.acquisitionError,...(prior?{hash:store.resolveMedia(prior).hash,hasAudio:prior.hasAudio}: {})};})]})),bookmarkIds:[],issues:[],duplicates:0},'Public X video metadata');for(const clip of clips){if(clip.url)store.enqueue('media',clip.url);if(clip.posterUrl)store.enqueue('media',clip.posterUrl);}return report;});
}
