import {createRecoverySession,rateLimitObservation,readRecoveryJournal,backgroundMetadataLimit} from './browser-source-capture.mjs';
import {xPostId} from '../src/x-post-url.mjs';
const escape=s=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
const compact=s=>s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
// Navigation hints only: these edges never modify reading order or membership.
export function nativeTransitTargets(posts,pending){
 const byId=new Map(posts.map(p=>[p.id,p])),reverse=new Map();
 const edge=(from,to)=>{if(!to)return;const prior=reverse.get(to)||new Set();prior.add(from);reverse.set(to,prior);};
 for(const p of posts){
  for(const id of [p.quoteId,...(p.embeddedIds||[]),...(p.links||[]).map(xPostId)])edge(p.id,id);
  const parent=byId.get(p.replyTo);if(p.author?.id&&parent?.author?.id===p.author.id){edge(p.id,parent.id);edge(parent.id,p.id);}
 }
 const seen=new Set(pending.keys()),queue=[...seen];
 for(let i=0;i<queue.length;i++)for(const id of reverse.get(queue[i])||[])if(!seen.has(id)){seen.add(id);queue.push(id);}
 return new Map(posts.filter(p=>seen.has(p.id)&&!pending.has(p.id)&&xPostId(p.url)===p.id).map(p=>[p.id,{id:p.id,url:p.url,transit:true}]));
}
function quotedTarget(record,targets,posts){
 if(record.kind!=='quote-card'||typeof record.text!=='string')return null;
 let parentId;try{parentId=xPostId(new URL(record.parentHref,'https://x.com').href);}catch{return null;}
 const id=posts.get(parentId)?.quoteId,post=posts.get(id),target=targets.get(id),handle=post?.author?.handle;
 if(!target||typeof handle!=='string'||!/^[A-Za-z0-9_]{1,100}$/.test(handle))return null;
 const identity=new RegExp('@'+escape(handle)+'(?![A-Za-z0-9_])','i');
 const prefix=compact(post.title||post.text?.split(/https?:\/\/\S+/u)[0]||'').slice(0,64);
 if(prefix.length<16||!identity.test(record.text)||!compact(record.text).includes(prefix))return null;
 return {id,parentId,target,identity,prefix};
}
export function nativeQuoteCandidate(records,state,targets,posts){
 for(const record of records){
  if(!record.visible)continue;const match=quotedTarget(record,targets,posts);if(!match)continue;
  const links=[...state.matchAll(/^\s*(\d+) link (.+)$/gm)].filter(line=>match.identity.test(line[2])&&compact(line[2]).includes(match.prefix));
  if(links.length===1)return {...match.target,id:match.id,nativeIndex:Number(links[0][1]),quotedFrom:match.parentId,selectionEvidence:'Visible quote tile matched to preserved parent, author and text'};
 }
}
export function nativeQuoteScrollTarget(records,targets,posts){
 return records.filter(record=>!record.visible&&quotedTarget(record,targets,posts)).sort((a,b)=>{
  const distance=r=>r.top<100?100-r.top:r.bottom-r.viewportHeight;return distance(a)-distance(b);
 })[0];
}
export function nativeScrollTarget(records,targets,bookmarkedOnly=false){
 const eligible=records.filter(record=>{try{return !record.visible&&(!bookmarkedOnly||record.bookmarked)&&targets.has(xPostId(new URL(record.href,'https://x.com').href));}catch{return false;}});
 const distance=record=>record.top<100?100-record.top:record.bottom-(record.viewportHeight||0);
 return eligible.sort((a,b)=>distance(a)-distance(b))[0];
}
export function nativeBookmarkCandidate(records,state,targets){
 return nativePostCandidate(records.filter(record=>record.bookmarked),state,targets);
}
export function nativePostCandidate(records,state,targets){
 for(const record of records){
  if(!record.visible)continue;
  let url;try{url=new URL(record.href,'https://x.com');}catch{continue;}
  const id=xPostId(url.href);if(!id||!targets.has(id))continue;
  const pattern=new RegExp('^\\s*(\\d+) link Description: '+escape(record.date.trim())+', Value: (?:https://)?'+escape(url.host+url.pathname)+'\\s*$','gm');
  const matches=[...state.matchAll(pattern)];
  if(matches.length!==1)continue;
  return {...targets.get(id),id,url:url.href,nativeIndex:Number(matches[0][1])};
 }
}
export function createBookmarkRecoverySession({tab,cdp,fs,root,plan,targets,knownBookmarkIds,expectedHandle,scrollPoint=null,direction='down'}){
 const remaining=new Map(targets),known=new Set(knownBookmarkIds),observed=new Map(),journal=root+'/source-scan-results.jsonl';
 let nativeIndex;
 const capture=createRecoverySession({tab,cdp,fs,root,plan,navigate:async()=>{await tab.pressKey(nativeIndex,'Return');}});
 async function batch(limit=20){
  const prior=new Map((await readRecoveryJournal(fs,journal)).map(row=>[row.id,row]));
  const cooldown=[...prior.values()].find(row=>row.status==='rate-limited'&&Date.now()<(Date.parse(row.retryAt)||Date.parse(row.checkedAt)+1800000));
  if(cooldown)return {status:'cooldown',source:cooldown.id,retryAt:cooldown.retryAt};
  const profile=await tab.playwright.getByRole('link',{name:'Profile',exact:true}).first().getAttribute('href');
  if(new URL(profile,'https://x.com').pathname.toLowerCase()!=='/'+expectedHandle.toLowerCase())throw new Error('The selected X account changed; stop source acquisition');
  let cursor=(await cdp.readEvents({methods:['Network.responseReceived']})).cursor;
  const operations={TweetDetail:0,ViewerBadgeCounts:0},results=[],newBookmarks=[],metadataLimits=[];
  let scrolls=0,unchanged=0,lastVisible='',stop='budget';
  const deadline=Date.now()+45000;
  async function audit(){
   const events=await cdp.readEvents({methods:['Network.responseReceived'],afterSequence:cursor,limit:1000});cursor=events.cursor;
   for(const event of events.events){
    const response=event.params?.response;let url;try{url=new URL(response?.url);}catch{continue;}
    if(!['x.com','api.x.com'].includes(url.hostname))continue;
    const operation=url.pathname.split('/').pop();if(operation==='TweetDetail'||operation==='ViewerBadgeCounts')operations[operation]++;
    if(response.status===429&&(url.pathname.startsWith('/i/api/')||url.pathname.startsWith('/1.1/'))){
     const row={...rateLimitObservation('bookmark-navigation',response),extractorVersion:3,checkedAt:new Date().toISOString(),operation};
     if(backgroundMetadataLimit(response)){const diagnostic={...row,id:'bookmark-metadata-'+operation,status:'metadata-rate-limited'};metadataLimits.push(diagnostic);await fs.writeFile(journal,JSON.stringify(diagnostic)+'\n',{flag:'a',mode:0o600,flush:true});continue;}
     await fs.writeFile(journal,JSON.stringify(row)+'\n',{flag:'a',mode:0o600,flush:true});return row;
    }
   }
  }
  while(results.length<limit&&Date.now()<deadline){
   const url=new URL(await tab.url());
   if(url.hostname!=='x.com'||!['/i/history','/i/bookmarks'].includes(url.pathname)){stop='not-on-bookmarks';break;}
   const records=await tab.playwright.getByRole('article').evaluateAll(articles=>articles.map(article=>{
    const control=[...article.querySelectorAll('[data-testid="removeBookmark"]')].find(node=>node.closest('article')===article);
    const anchor=[...article.querySelectorAll('a')].find(a=>a.querySelector('time')&&a.closest('article')===article);
    if(!anchor)return null;const bounds=anchor.getBoundingClientRect();
    return {href:anchor.getAttribute('href'),date:anchor.textContent||'',bookmarked:!!control,top:bounds.top,bottom:bounds.bottom,viewportHeight:window.innerHeight,visible:bounds.top>=100&&bounds.bottom<=window.innerHeight};
   }).filter(Boolean));
   const state=await tab.getAXState({emit:false,disableDiffing:true});
   const timeline=[...state.matchAll(/^\s*(\d+) container Timeline: Bookmarks\s*$/gm)];
   if(timeline.length!==1){stop='bookmark-timeline-not-ready';break;}
   for(const record of records){
    if(!record.bookmarked)continue;
    const source=new URL(record.href,'https://x.com'),id=xPostId(source.href);if(!id)continue;
    if(!known.has(id)){
     const observation={id,url:source.href,recordedAt:new Date().toISOString(),sourcePage:url.href,evidence:'Rendered root Bookmark row with its own Bookmarked control; bookmark time unknown'};
     await fs.writeFile(root+'/bookmark-membership-observations.jsonl',JSON.stringify(observation)+'\n',{flag:'a',mode:0o600,flush:true});
     known.add(id);observed.set(id,observation);newBookmarks.push(observation);remaining.set(id,{id,url:source.href,reason:'newly observed Bookmark'});
    }
   }
   for(const [id,target]of remaining){
    const latest=prior.get(id);
    if(latest?.status==='captured'&&(target.reason==='remaining original source'?latest.extractorVersion===3:latest.linkExtractorVersion===1))remaining.delete(id);
   }
   const candidate=nativeBookmarkCandidate(records,state,remaining);
   if(candidate){
    nativeIndex=candidate.nativeIndex;
    let result;
    try{result=await capture.recover(candidate);}catch{results.push({id:candidate.id,status:'navigation-blocked',reason:candidate.reason});stop='refresh-native-state';break;}
    results.push({...result,reason:candidate.reason});
    if(result.status==='rate-limited'){stop='rate-limited';break;}
    if(result.status==='pending'){stop='detail-not-delivered';break;}
    remaining.delete(candidate.id);unchanged=0;
    await tab.back();await tab.getAXState({emit:false});
    const limited=await audit();if(limited){results.push(limited);stop='rate-limited';break;}
   }else{
    const visible=records.map(row=>[row.href,Math.round(row.top??0),Math.round(row.bottom??0)].join(':')).join('|');
    unchanged=visible===lastVisible?unchanged+1:0;lastVisible=visible;
    if(unchanged>=3){stop='no-list-progress';break;}
    const offscreen=nativeScrollTarget(records,remaining,true);
    await tab.scroll(scrollPoint||Number(timeline[0][1]),offscreen?(offscreen.top<100?'up':'down'):direction,offscreen?0.25:1);scrolls++;
    await tab.getAXState({emit:false});
    const limited=await audit();if(limited){results.push(limited);stop='rate-limited';break;}
   }
  }
  const summary={checkedAt:new Date().toISOString(),processed:results.length,captured:results.filter(r=>r.status==='captured').length,records:results.reduce((n,r)=>n+(r.records||0),0),newBookmarks:newBookmarks.length,scrolls,stop,operations,metadataLimits,results,remainingTargets:remaining.size};
  await fs.writeFile(root+'/bookmark-navigation-results.jsonl',JSON.stringify(summary)+'\n',{flag:'a',mode:0o600,flush:true});return summary;
 }
 return {batch,observed};
}
