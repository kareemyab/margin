// Run only through the documented CUA browser binding. This module neither
// connects to a browser nor makes network requests. It reads only public quota
// deadlines from delivered response headers and never retains session headers.
import {xPostId} from '../src/x-post-url.mjs';
export const EXTRACTOR_VERSION=3;
export const ARTICLE_EXTRACTOR_VERSION=2;
export const LINK_EXTRACTOR_VERSION=1;
export const LINKED_CONTEXT_EXTRACTOR_VERSION=1;
// A quoted target in another page's response does not establish its context.
export function isFocalDetailResponse(responseUrl,targetId){
 try{const url=new URL(responseUrl);return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&['x.com','api.x.com'].includes(url.hostname)&&url.pathname.startsWith('/i/api/graphql/')&&url.pathname.endsWith('/TweetDetail')&&JSON.parse(url.searchParams.get('variables')||'null')?.focalTweetId===targetId;}catch{return false;}
}
// These UI metadata responses do not supply post bodies. A delivered post can
// still be preserved when one fails; never make or retry these requests here.
export function backgroundMetadataLimit(response){
 try{const url=new URL(response.url);return response.status===429&&['x.com','api.x.com'].includes(url.hostname)&&(url.pathname.startsWith('/i/api/')&&['ViewerBadgeCounts','CreatorStudioTabBarItemQuery'].includes(url.pathname.split('/').pop())||url.pathname==='/i/api/fleets/v1/fleetline'||url.pathname==='/1.1/account/settings.json');}catch{return false;}
}
export function rateLimitObservation(id,response,now=Date.now()){
 const header=name=>Object.entries(response.headers||{}).find(([key])=>key.toLowerCase()===name)?.[1];
 const reset=Number(header('x-rate-limit-reset'))*1000,retry=header('retry-after');
 const responseDate=Date.parse(header('date')),base=Number.isFinite(responseDate)&&Math.abs(now-responseDate)<=86400000?responseDate:now;
 const after=typeof retry==='string'?(/^\d+$/.test(retry)?base+Number(retry)*1000:Date.parse(retry)):NaN;
 const deadlines=[reset,after].filter(value=>Number.isFinite(value)&&value>now-86400000&&value<=now+86400000);
 let operation;
 try{const url=new URL(response.url),name=url.pathname==='/1.1/account/settings.json'?'AccountSettings':url.pathname.split('/').pop();if(['x.com','api.x.com'].includes(url.hostname)&&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(name))operation=name;}catch{}
 return {id,status:'rate-limited',retryAt:new Date(deadlines.length?Math.max(now,...deadlines)+1000:now+30*60*1000).toISOString(),...(operation?{operation}:{})};
}
function articleBodySize(article){const blocks=article?.article_results?.result?.content_state?.blocks;return Array.isArray(blocks)?blocks.reduce((n,b)=>n+(typeof b.text==='string'?b.text.length:0),0):0;}
export function sourcePostsOnly(payload){
 const found=[],stack=[{value:payload,depth:0}];let visited=0;
 while(stack.length){const {value:v,depth}=stack.pop();if(!v||typeof v!=='object')continue;if(++visited>200000||depth>80)throw new Error('Delivered source exceeds structural limits');
  if(typeof v.rest_id==='string'&&v.legacy?.id_str===v.rest_id&&v.core?.user_results)found.push(v);
  for(const [key,x]of Object.entries(v))if(key!=='legacy'&&x&&typeof x==='object'){if(Array.isArray(x)){for(const value of x)stack.push({value,depth:depth+1});}else stack.push({value:x,depth:depth+1});}
 }
 const unique=new Map();
 const length=p=>(p.note_tweet?.note_tweet_results?.result?.text||p.legacy.full_text||'').length;
 for(const p of found){const prior=unique.get(p.rest_id);if(!prior){unique.set(p.rest_id,p);continue;}const chosen=length(p)>length(prior)?p:prior,other=chosen===p?prior:p;
  if(prior.core?.user_results?.result?.rest_id!==p.core?.user_results?.result?.rest_id)throw new Error('Conflicting source identities for one post');
  unique.set(p.rest_id,{...other,...chosen,article:articleBodySize(other.article)>articleBodySize(chosen.article)?other.article:chosen.article||other.article,card:chosen.card||other.card,legacy:{...other.legacy,...chosen.legacy,extended_entities:chosen.legacy.extended_entities||other.legacy.extended_entities}});
 }
 return [...unique.values()];
}
function mediaFields(m){return {id_str:m.id_str,type:m.type,media_url_https:m.media_url_https,alt:typeof m.ext_alt_text==='string'?m.ext_alt_text.slice(0,1000):'',video_info:m.video_info?{duration_millis:m.video_info.duration_millis,variants:m.video_info.variants?.map(v=>({url:v.url,content_type:v.content_type,bitrate:v.bitrate}))}:undefined};}
export function articleFields(article){
 const a=article?.article_results?.result;if(!a)return null;
 const blocks=a.content_state?.blocks,entities=a.content_state?.entityMap;
 if(!Array.isArray(blocks)||!blocks.length||blocks.length>5000||!Array.isArray(entities)||entities.length>10000||typeof a.title!=='string'||a.title.length>1000||blocks.some(b=>typeof b.text!=='string'))return {full:false,issues:['Only the Article announcement was delivered; its full body is unavailable.']};
 const text=[a.title,...blocks.map(b=>b.text)].join('\n\n');if(text.length>200000)return {full:false,issues:['The delivered Article exceeds the supported text limit.']};
 const rawMedia=[...(a.cover_media?[a.cover_media]:[]),...(Array.isArray(a.media_entities)?a.media_entities:[])];if(rawMedia.length>100)return {full:false,issues:['The delivered Article exceeds the supported media limit.']};
 const media=[],issues=[],links=[],embeddedIds=[];
 for(const m of rawMedia){const info=m.media_info;if(info?.__typename==='ApiImage')media.push({id_str:m.media_id,type:'photo',media_url_https:info.original_img_url,alt:''});else if(['ApiVideo','ApiGif'].includes(info?.__typename))media.push({id_str:m.media_id,type:info.__typename==='ApiGif'?'animated_gif':'video',media_url_https:info.preview_image?.original_img_url,alt:'',video_info:{duration_millis:info.duration_millis,variants:info.variants?.map(v=>({content_type:v.content_type,url:v.url,bitrate:v.bit_rate??v.bitrate}))}});else issues.push('An Article media entity has an unsupported or incomplete source description.');}
 for(const e of entities){if(e.value?.type==='TWEET'){const id=e.value?.data?.tweetId;if(typeof id==='string'&&/^\d{1,30}$/.test(id))embeddedIds.push(id);else issues.push('An Article embedded-post reference is invalid.');}if(e.value?.type!=='LINK')continue;const raw=e.value?.data?.url;try{const url=new URL(raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error();links.push(url.href);}catch{issues.push('An invalid Article link was omitted.');}}
 if(new Set(links).size>1000)return {full:false,issues:['The delivered Article exceeds the supported link limit.']};
 if(new Set(embeddedIds).size>100)return {full:false,issues:['The delivered Article exceeds the supported embedded-post limit.']};
 return {full:true,title:a.title,text,media,links:[...new Set(links)],embeddedIds:[...new Set(embeddedIds)],issues};
}
export function cleanSourcePost(p){
 const u=p.core?.user_results?.result,l=p.legacy||{},note=p.note_tweet?.note_tweet_results?.result;
 const decode=s=>s.replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'");
 const binding=p.card?.legacy?.binding_values,encoded=Array.isArray(binding)?binding.find(v=>v.key==='unified_card')?.value?.string_value:undefined;
 let cardMedia,mediaIssues;
 if(encoded!==undefined){try{if(typeof encoded!=='string'||encoded.length>1024*1024)throw new Error();const entities=JSON.parse(encoded).media_entities;if(!entities||typeof entities!=='object'||Array.isArray(entities)||Object.keys(entities).length>20)throw new Error();cardMedia=Object.values(entities).filter(v=>v&&['photo','video','animated_gif'].includes(v.type)).map(mediaFields);}catch{mediaIssues=['The delivered source card has incomplete or malformed media metadata.'];}}
 const linkEntities=[...(note?.entity_set?.urls||[]),...(l.entities?.urls||[])].filter(e=>typeof e.url==='string'&&typeof e.expanded_url==='string').map(e=>({shortUrl:e.url,expandedUrl:e.expanded_url}));
 const body=articleFields(p.article),links=[...new Set([...(note?.entity_set?.urls||l.entities?.urls||[]).map(x=>x.expanded_url).filter(Boolean),...(body?.full?body.links:[])])],media=[...(l.extended_entities?.media||l.entities?.media||[]).map(mediaFields)];
 return {id:p.rest_id,author:u?.rest_id?{id:u.rest_id,name:u.core?.name||u.legacy?.name||'',handle:u.core?.screen_name||u.legacy?.screen_name||''}:null,title:body?.full?body.title:undefined,embeddedIds:body?.full?body.embeddedIds:undefined,text:body?.full?body.text:note?.text||decode(l.full_text||''),truncated:body?.full?false:!!l.truncated&&!note?.text||!!p.article,publishedAt:l.created_at,replyTo:l.in_reply_to_status_id_str||null,replyToAuthor:l.in_reply_to_user_id_str||null,conversationId:l.conversation_id_str||null,quoteId:l.quoted_status_id_str||null,links,linkEntities,media,articleMedia:body?.full?body.media:undefined,cardMedia,mediaIssues:[...new Set([...(mediaIssues||[]),...(body?.issues||[])])]};
}
export function relevantSourcePosts(records,targetId){
 const target=records.find(p=>p.id===targetId);if(!target?.author)return [];
 const own=records.filter(p=>p.id===targetId||p.author?.id===target.author.id&&(!p.replyTo||p.replyToAuthor===target.author.id)),selected=new Map(own.map(p=>[p.id,p])),queue=[...own],byId=new Map(records.map(p=>[p.id,p]));
 for(let index=0;index<queue.length;index++){for(const id of [queue[index].quoteId,...(queue[index].embeddedIds||[]),...(queue[index].links||[]).map(xPostId)]){const cited=byId.get(id);if(cited&&!selected.has(cited.id)){selected.set(cited.id,cited);queue.push(cited);}}}
 return [...selected.values()];
}
export async function readRecoveryJournal(fs,path){
 let raw;
 try{raw=await fs.readFile(path,'utf8');}catch(error){if(error.code==='ENOENT')return [];throw error;}
 try{return raw.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));}catch{throw new Error('The source journal contains invalid JSON; inspect it before continuing');}
}
/** @param {{tab:any,cdp:any,fs:any,root:string,plan:any[],navigate?:(candidate:any)=>Promise<void>,initialAuditCursor?:number}} options */
export function createRecoverySession({tab,cdp,fs,root,plan,navigate,initialAuditCursor}){
 const journalPath=`${root}/source-scan-results.jsonl`;
 // A rebound helper can continue after the last fully inspected event page.
 if(initialAuditCursor!==undefined&&(!Number.isSafeInteger(initialAuditCursor)||initialAuditCursor<0))throw new Error('Invalid retained audit cursor');
 let auditCursor=initialAuditCursor;
 async function persist(candidate,records){
  const posts=relevantSourcePosts(records,candidate.id);if(!posts.length)return null;
  await fs.writeFile(`${root}/${candidate.id}-source.json`,JSON.stringify({format:'margin-x-browser',version:1,sourceUrl:candidate.url,capturedAt:new Date().toISOString(),posts},null,2));
  return {id:candidate.id,status:'captured',focalResponseVerified:true,records:posts.length,quotes:posts.filter(p=>posts.some(owner=>owner.quoteId===p.id)).map(p=>({id:p.id,characters:p.text.length,partial:p.truncated})),articleExtractorVersion:ARTICLE_EXTRACTOR_VERSION,linkExtractorVersion:LINK_EXTRACTOR_VERSION,linkedContextExtractorVersion:LINKED_CONTEXT_EXTRACTOR_VERSION,articles:posts.filter(p=>p.title).map(p=>({id:p.id,characters:p.text.length,media:p.media.length+(p.articleMedia?.length||0)}))};
 }
 async function recover(candidate){
  if(!/^\d{1,30}$/.test(candidate.id))throw new Error('Invalid saved source ID');
  const url=new URL(candidate.url);if(url.protocol!=='https:'||url.username||url.password||url.port||!['x.com','www.x.com','twitter.com','www.twitter.com'].includes(url.hostname)||url.pathname.match(/\/status\/(\d+)(?:\/|$)/)?.[1]!==candidate.id)throw new Error('Capture requires the saved HTTPS X permalink');
  const start=await cdp.readEvents({methods:['Network.responseReceived']});if(navigate)await navigate(candidate);else if(await tab.url?.()===candidate.url)await tab.reload();else await tab.goto(candidate.url);let state=await tab.getAXState({emit:false}),cursor=start.cursor,result=null;
  const bodies=new Map(),records=[],deadline=Date.now()+10000;let metadataLimit;
  while(Date.now()<deadline){
   const events=await cdp.readEvents({methods:['Network.responseReceived'],afterSequence:cursor,limit:1000,timeoutMs:1000});cursor=events.cursor;
   for(const event of events.events){const response=event.params?.response;let responseUrl;try{responseUrl=new URL(response?.url);}catch{continue;}if(response?.status===429&&['x.com','api.x.com'].includes(responseUrl.hostname)&&(responseUrl.pathname.startsWith('/i/api/')||responseUrl.pathname.startsWith('/1.1/'))){const limited=rateLimitObservation(candidate.id,response);if(backgroundMetadataLimit(response)){if(!metadataLimit||Date.parse(limited.retryAt)>Date.parse(metadataLimit.retryAt))metadataLimit=limited;continue;}result=limited;break;}if(!isFocalDetailResponse(response.url,candidate.id))continue;if(response.status===200)bodies.set(event.params.requestId,false);}
   if(result)break;
   for(const [requestId,done]of bodies){if(done)continue;try{const body=await cdp.send('Network.getResponseBody',{requestId});if(typeof body.body!=='string'||body.body.length>20*1024*1024)throw new Error('Source body exceeds limits');records.push(...sourcePostsOnly(JSON.parse(body.body)).map(cleanSourcePost));bodies.set(requestId,true);}catch{}}
   if(records.some(p=>p.id===candidate.id)){await tab.getAXState({emit:false});const preserved=await persist(candidate,[...new Map(records.map(p=>[p.id,p])).values()]);if(preserved)result={...preserved,...(metadataLimit?{metadataRateLimit:metadataLimit}:{})};break;}
   if([...bodies.values()].some(Boolean)){state=await tab.getAXState({emit:false});result={id:candidate.id,status:'unavailable',observation:state.includes('page doesn’t exist')?'The source reports this page does not exist.':state.includes('suspended account')?'The source reports a suspended account.':'The normal page response exposed no target post record.'};break;}
  }
  if(!result)result=metadataLimit||{id:candidate.id,status:'pending',observation:'No delivered detail response arrived within the observation window.'};
  await fs.writeFile(journalPath,JSON.stringify({...result,extractorVersion:EXTRACTOR_VERSION,checkedAt:new Date().toISOString()})+'\n',{flag:'a'});return result;
 }
 async function batch(limit=30,priorityOnly=false,recheckCandidate=null){
  const journal=await readRecoveryJournal(fs,journalPath);
  const latest=new Map(journal.map(r=>[r.id,r])),limited=[...latest.values()].find(r=>r.status==='rate-limited'&&Date.now()<(Date.parse(r.retryAt)||Date.parse(r.checkedAt)+30*60*1000));
  if(limited)return {status:'cooldown',source:limited.id};
  // Full page reloads would ask the client to request ancillary metadata again.
  // Normal in-page source navigation does not explicitly retry those requests.
  const metadataCooldown=!navigate&&journal.flatMap(row=>row.metadataRateLimit?[row.metadataRateLimit]:row.status==='metadata-rate-limited'?[row]:[]).find(row=>Date.now()<Date.parse(row.retryAt));
  if(metadataCooldown)return {status:'cooldown',source:metadataCooldown.id,retryAt:metadataCooldown.retryAt,operation:metadataCooldown.operation};
  const scope=recheckCandidate?[recheckCandidate]:priorityOnly?plan.filter(p=>p.hasQuote||p.hasThreadHint):plan;
  const pending=scope.filter(p=>{const prior=latest.get(p.id);return !!recheckCandidate||!prior||(prior.extractorVersion||0)<EXTRACTOR_VERSION;});
  const results=[],observedMetadata=[],observedLimits=[],deadline=Date.now()+45000;
  async function audit(){
   const events=await cdp.readEvents({methods:['Network.responseReceived'],...(auditCursor===undefined?{}:{afterSequence:auditCursor}),limit:1000});
   const initialized=auditCursor!==undefined;if(!initialized){auditCursor=events.cursor;return false;}
   let stop=false;
   for(const event of events.events){const response=event.params?.response;let url;try{url=new URL(response?.url);}catch{continue;}
    if(response.status!==429||!['x.com','api.x.com'].includes(url.hostname)||!['/i/api/','/1.1/'].some(prefix=>url.pathname.startsWith(prefix)))continue;
    const metadata=backgroundMetadataLimit(response),limited=rateLimitObservation('source-navigation',response),row={...limited,id:(metadata?'source-metadata-':'source-limit-')+(limited.operation||'unknown'),status:metadata?'metadata-rate-limited':'rate-limited',extractorVersion:EXTRACTOR_VERSION,checkedAt:new Date().toISOString()};
    await fs.writeFile(journalPath,JSON.stringify(row)+'\n',{flag:'a'});(metadata?observedMetadata:observedLimits).push(row);if(!metadata||!navigate)stop=true;
   }
   auditCursor=events.cursor;return stop;
  }
  for(const candidate of pending.slice(0,limit)){if(Date.now()>=deadline||await audit())break;const result=await recover(candidate);results.push(result);if(await audit()||result.status==='rate-limited'||!navigate&&result.metadataRateLimit)break;}
  for(const result of results)latest.set(result.id,{...result,extractorVersion:EXTRACTOR_VERSION});
  return {processed:results.length,captured:results.filter(r=>r.status==='captured').length,availableRecords:results.reduce((n,r)=>n+(r.records||0),0),quotes:results.reduce((n,r)=>n+(r.quotes?.length||0),0),metadataLimits:[...new Map([...results.flatMap(r=>r.metadataRateLimit?[r.metadataRateLimit]:[]),...observedMetadata].map(row=>[row.operation+'|'+row.retryAt,row])).values()],exceptions:[...results.filter(r=>r.status!=='captured'),...observedLimits],checkedSources:scope.filter(p=>latest.get(p.id)?.extractorVersion===EXTRACTOR_VERSION).length,totalSources:scope.length};
 }
 // Explicit one-source diagnostics use the same cooldown and late-event audit
 // as ordinary batches; neither old journal rows nor extractor versions change.
 return {recover,batch:(limit=30,priorityOnly=false)=>batch(limit,priorityOnly),recheck:candidate=>batch(1,false,candidate)};
}
