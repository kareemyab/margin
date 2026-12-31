import {xPostId} from '../src/x-post-url.mjs';

// Normal native navigation only. Source bodies still pass through the injected
// current recovery module; a context visit never creates a Bookmark.
/** @param {{tab:any,cdp:any,fs:any,root:string,plan:any[],hosts:any[],source:any,selectors:any,expectedHandle:string,scrollPoint?:number[],initialAuditCursor?:number,posts?:any[]}} options */
export function createContextNavigationSession({tab,cdp,fs,root,plan,hosts,source,selectors,expectedHandle,scrollPoint=[700,500],initialAuditCursor,posts=[]}){
 const pending=new Map(plan.map(row=>[row.id,row])),visitedHosts=new Set(),membership=new Set();
 const byId=new Map(posts.map(post=>[post.id,post]));
 const contextStack=[],visitedContext=new Set();
 const journal=root+'/source-scan-results.jsonl',auditPath=root+'/bookmark-membership-audit.jsonl';
 const passId=new Date().toISOString();let host=null,hostScrolls=0,nativeIndex,lastGeometry='',unchanged=0;
 if(initialAuditCursor!==undefined&&(!Number.isSafeInteger(initialAuditCursor)||initialAuditCursor<0))throw new Error('Invalid retained audit cursor');
 let cursor=initialAuditCursor,needsBack=false;
 const capture=source.createRecoverySession({tab,cdp,fs,root,plan,navigate:async()=>{await tab.pressKey(nativeIndex,'Return');}});
 async function batch(limit=20){
  const rows=await source.readRecoveryJournal(fs,journal),latest=new Map(rows.map(row=>[row.id,row]));
  const limited=[...latest.values()].find(row=>row.status==='rate-limited'&&Date.now()<(Date.parse(row.retryAt)||Date.parse(row.checkedAt)+1800000));
  if(limited)return {status:'cooldown',source:limited.id,retryAt:limited.retryAt};
  for(const [id]of pending)if(latest.get(id)?.extractorVersion===3&&['captured','unavailable'].includes(latest.get(id)?.status))pending.delete(id);
  const profile=await tab.playwright.getByRole('link',{name:'Profile',exact:true}).getAttribute('href');
  if(new URL(profile,'https://x.com').pathname.toLowerCase()!=='/'+expectedHandle.toLowerCase())throw new Error('The selected account changed');
  if(cursor===undefined)cursor=(await cdp.readEvents({methods:['Network.responseReceived']})).cursor;
  const results=[],rootResults=[],transitResults=[],metadataLimits=[];let scrolls=0,stop='budget';const deadline=Date.now()+45000;
  async function audit(){
   let limited,more=true,pages=0;
   while(more){
   if(++pages>20)throw new Error('Context quota audit exceeds its page budget; stop navigation');
   const events=await cdp.readEvents({methods:['Network.responseReceived'],afterSequence:cursor,limit:1000});
   for(const event of events.events){const response=event.params?.response;let url;try{url=new URL(response?.url);}catch{continue;}
    if(response.status!==429||!['x.com','api.x.com'].includes(url.hostname)||!['/i/api/','/1.1/'].some(prefix=>url.pathname.startsWith(prefix)))continue;
    const observation=source.rateLimitObservation('context-navigation',response),metadata=source.backgroundMetadataLimit(response);
    const row={...observation,id:(metadata?'context-metadata-':'context-content-')+(observation.operation||'unknown'),status:metadata?'metadata-rate-limited':'rate-limited',extractorVersion:3,checkedAt:new Date().toISOString()};
    await fs.writeFile(journal,JSON.stringify(row)+'\n',{flag:'a',mode:0o600,flush:true});if(metadata)metadataLimits.push(row);else if(!limited||Date.parse(row.retryAt)>Date.parse(limited.retryAt))limited=row;
   }
   cursor=events.cursor;more=events.hasMore===true;
   }
   return limited;
  }
  async function back(){await tab.back();await tab.getAXState({emit:false});lastGeometry='';unchanged=0;}
  while(((pending.size&&results.length<limit)||needsBack)&&Date.now()<deadline){
   const before=await audit();if(before){stop='rate-limited';break;}
   if(needsBack){
    await back();needsBack=false;const parent=contextStack.pop();
    if(parent){host=parent.host;hostScrolls=parent.scrolls;}
    else host=null;
    if(host&&xPostId(await tab.url())!==host.id){stop='context-back-did-not-return';break;}
    if(host&&selectors.nativeTransitTargets&&!selectors.nativeTransitTargets(posts,pending).has(host.id))needsBack=true;
    continue;
   }
   const url=new URL(await tab.url());if(url.hostname!=='x.com'){stop='left-x';break;}
   const onBookmarks=['/i/history','/i/bookmarks'].includes(url.pathname);
   if(onBookmarks){
    host=null;const records=await tab.playwright.getByRole('article').evaluateAll(articles=>articles.map(article=>{
     const anchor=[...article.querySelectorAll('a')].find(a=>a.querySelector('time')&&a.closest('article')===article);if(!anchor)return null;
     const bounds=anchor.getBoundingClientRect();return {href:anchor.getAttribute('href'),date:anchor.textContent||'',bookmarked:[...article.querySelectorAll('[data-testid="removeBookmark"]')].some(n=>n.closest('article')===article),top:bounds.top,bottom:bounds.bottom,viewportHeight:window.innerHeight,visible:bounds.top>=100&&bounds.bottom<=window.innerHeight};
    }).filter(Boolean));
    const state=await tab.getAXState({emit:false,disableDiffing:true});if(!state.includes('Timeline: Bookmarks')){stop='bookmarks-not-ready';break;}
    for(const record of records.filter(row=>row.bookmarked)){const id=xPostId(new URL(record.href,'https://x.com').href);if(!id||membership.has(id))continue;membership.add(id);await fs.writeFile(auditPath,JSON.stringify({id,url:new URL(record.href,'https://x.com').href,passId,observedAt:new Date().toISOString(),accountHandle:expectedHandle,evidence:'Rendered root Bookmark with its own Bookmarked control'})+'\n',{flag:'a',mode:0o600,flush:true});}
    const availableHosts=new Map(hosts.filter(row=>!visitedHosts.has(row.id)&&row.targetIds.some(id=>pending.has(id))).map(row=>[row.id,row]));
    const candidate=selectors.nativeBookmarkCandidate(records,state,availableHosts);
    if(candidate){nativeIndex=candidate.nativeIndex;needsBack=true;const result=await capture.recover(candidate);rootResults.push(result);if(['rate-limited','pending'].includes(result.status)){stop=result.status;break;}host=candidate;needsBack=false;hostScrolls=0;visitedHosts.add(host.id);visitedContext.add(host.id);lastGeometry='';unchanged=0;continue;}
    const geometry=records.map(r=>[r.href,Math.round(r.top),Math.round(r.bottom)].join(':')).join('|');unchanged=geometry===lastGeometry?unchanged+1:0;lastGeometry=geometry;if(unchanged>=3){stop='no-list-progress';break;}
    const offscreen=selectors.nativeScrollTarget(records,availableHosts,true);
    await tab.scroll(scrollPoint,offscreen?.top<100?'up':'down',offscreen?0.25:1);scrolls++;await tab.getAXState({emit:false});
   }else{
    if(!host||xPostId(url.href)!==host.id){stop='unexpected-context-page';break;}
    const records=await tab.playwright.getByRole('link').evaluateAll(links=>links.flatMap(link=>{
     const href=link.getAttribute('href'),date=(link.textContent||'').trim(),article=link.closest('article');if(!article||!date)return [];const bounds=link.getBoundingClientRect();
     if(!href&&link.tagName==='DIV'&&date.length<=4000){const parent=[...article.querySelectorAll('a')].find(a=>a.querySelector('time')&&a.closest('article')===article);return parent?[{kind:'quote-card',parentHref:parent.getAttribute('href'),text:date,top:bounds.top,bottom:bounds.bottom,viewportHeight:window.innerHeight,visible:bounds.top>=100&&bounds.top<window.innerHeight-30}]:[];}
     if(!href||date.length>120)return [];return [{href,date,isTimestamp:!!link.querySelector('time'),top:bounds.top,bottom:bounds.bottom,viewportHeight:window.innerHeight,visible:bounds.top>=100&&bounds.bottom<=window.innerHeight}];
    }));
    const state=await tab.getAXState({emit:false,disableDiffing:true});
    const offscreen=selectors.nativeScrollTarget(records,pending)||selectors.nativeQuoteScrollTarget?.(records,pending,byId);
    let candidate=selectors.nativePostCandidate(records,state,pending)||selectors.nativeQuoteCandidate?.(records,state,pending,byId);
    if(!candidate&&!offscreen&&contextStack.length<8&&selectors.nativeTransitTargets){
     const transit=selectors.nativeTransitTargets(posts,pending);for(const id of visitedContext)transit.delete(id);
     candidate=selectors.nativeQuoteCandidate?.(records,state,transit,byId)||selectors.nativePostCandidate(records.filter(r=>r.isTimestamp===false),state,transit);
    }
    if(candidate){
     const isTarget=pending.has(candidate.id);contextStack.push({host,scrolls:hostScrolls});nativeIndex=candidate.nativeIndex;needsBack=true;
     const result=await capture.recover(candidate);(isTarget?results:transitResults).push(result);
     if(['rate-limited','pending'].includes(result.status)){stop=result.status;break;}
     if(xPostId(await tab.url())!==candidate.id){stop='context-target-not-open';break;}
     if(isTarget)pending.delete(candidate.id);host=candidate;hostScrolls=0;visitedContext.add(host.id);
     needsBack=!selectors.nativeTransitTargets||!selectors.nativeTransitTargets(posts,pending).has(host.id);
     continue;
    }
    else if(hostScrolls>=6){needsBack=true;continue;}
    else{const distance=offscreen?(offscreen.top<100?100-offscreen.top:offscreen.bottom-offscreen.viewportHeight):0;await tab.scroll(scrollPoint,offscreen?.top<100?'up':'down',!offscreen||distance>offscreen.viewportHeight?1:0.25);hostScrolls++;scrolls++;await tab.getAXState({emit:false});}
   }
   const limited=await audit();if(limited){stop='rate-limited';break;}
  }
  if(!pending.size&&stop==='budget')stop='targets-complete';
  const summary={checkedAt:new Date().toISOString(),processed:results.length,captured:results.filter(r=>r.status==='captured').length,records:results.reduce((n,r)=>n+(r.records||0),0),rootVisits:rootResults.length,transitVisits:transitResults.length,visitedHosts:visitedHosts.size,remainingTargets:pending.size,membershipObserved:membership.size,scrolls,stop,returnNavigationPending:needsBack,metadataLimits,results,rootResults,transitResults,scope:'Bounded visible context exploration, not thread-end or account-wide completeness evidence'};
  await fs.writeFile(root+'/context-navigation-results.jsonl',JSON.stringify(summary)+'\n',{flag:'a',mode:0o600,flush:true});return summary;
 }
 return {batch};
}
