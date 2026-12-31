import {it,expect,vi} from 'vitest';
import {createContextNavigationSession} from '../scripts/browser-context-navigation.mjs';
import * as source from '../scripts/browser-source-capture.mjs';
import {nativeTransitTargets} from '../scripts/browser-bookmark-navigation.mjs';
it('reaches a remaining author leaf through a checked quoted intermediary',async()=>{
 let page='bookmarks';const history:string[]=[],captures:string[]=[];
 const posts=[{id:'100',url:'https://x.com/bob/status/100',quoteId:'200'},{id:'200',url:'https://x.com/alice/status/200',author:{id:'11'}},{id:'201',url:'https://x.com/alice/status/201',author:{id:'11'},replyTo:'200'}];
 const candidate=(id:string)=>({...posts.find(p=>p.id===id)!,nativeIndex:Number(id)});
 const tab={url:async()=>page==='bookmarks'?'https://x.com/i/history':posts.find(p=>p.id===page)!.url,playwright:{getByRole:(role:string)=>role==='link'?{getAttribute:async()=>'/alice',evaluateAll:async()=>page==='200'?[{href:'/alice/status/201',visible:true}]:[]}:{evaluateAll:async()=>[]}},getAXState:async()=>page==='bookmarks'?'Timeline: Bookmarks':'Conversation',scroll:async()=>{},back:async()=>{page=history.pop()!;}};
 const cdp={readEvents:async()=>({cursor:1,events:[]})};
 const injected={...source,createRecoverySession:()=>({recover:async(c:{id:string})=>{history.push(page);page=c.id;captures.push(c.id);return {id:c.id,status:'captured',records:1};}})};
 const selectors={nativeTransitTargets,nativeBookmarkCandidate:(_r:unknown,_s:unknown,hosts:Map<string,unknown>)=>hosts.has('100')?candidate('100'):undefined,nativePostCandidate:(_r:unknown,_s:unknown,pending:Map<string,unknown>)=>page==='200'&&pending.has('201')?candidate('201'):undefined,nativeQuoteCandidate:(_r:unknown,_s:unknown,pending:Map<string,unknown>)=>page==='100'&&pending.has('200')?candidate('200'):undefined,nativeScrollTarget:()=>undefined};
 const session=createContextNavigationSession({tab,cdp,fs:{readFile:async()=>'',writeFile:async()=>{}},root:'/synthetic',plan:[candidate('201')],hosts:[{...candidate('100'),targetIds:['201']}],posts,source:injected,selectors,expectedHandle:'alice'});
 expect(await session.batch(1)).toMatchObject({captured:1,transitVisits:1,stop:'targets-complete'});expect(captures).toEqual(['100','200','201']);expect(page).toBe('bookmarks');
});
it('checks a late content limit before opening a visible context host',async()=>{
 let captures=0,journal='';
 const tab={url:async()=>'https://x.com/i/history',playwright:{getByRole:(role:string)=>role==='link'?{getAttribute:async()=>'/alice'}:{evaluateAll:async()=>[]}},getAXState:async()=>'Timeline: Bookmarks'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:11,events:options.afterSequence!==undefined?[{params:{response:{url:'https://x.com/i/api/graphql/example/TweetDetail',status:429,headers:{'retry-after':'60'}}}}]:[]})};
 const injected={...source,createRecoverySession:()=>({recover:async()=>{captures++;return {id:'100',status:'pending'};}})};
 const selectors={nativeBookmarkCandidate:()=>({id:'100',url:'https://x.com/alice/status/100',nativeIndex:41})};
 const session=createContextNavigationSession({tab,cdp,fs:{readFile:async()=>journal,writeFile:async(path:string,value:string)=>{if(path.endsWith('source-scan-results.jsonl'))journal+=value;}},root:'/synthetic',plan:[{id:'200'}],hosts:[{id:'100',targetIds:['200']}],source:injected,selectors,expectedHandle:'alice'});
 expect(await session.batch(1)).toMatchObject({stop:'rate-limited'});expect(captures).toBe(0);expect(journal).toContain('TweetDetail');
});
it('holds the return navigation during a late limit and resumes it after the deadline',async()=>{
 const now=Date.now();vi.useFakeTimers();vi.setSystemTime(now);
 try{
  let page='bookmarks',journal='',backCalls=0,targetCaptures=0,late=false,delivered=false;
  const candidate={id:'100',url:'https://x.com/alice/status/100',nativeIndex:41},target={id:'200',url:'https://x.com/alice/status/200',nativeIndex:42};
  const tab={url:async()=>page==='bookmarks'?'https://x.com/i/history':page==='host'?candidate.url:target.url,playwright:{getByRole:(role:string)=>role==='link'?{getAttribute:async()=>'/alice',evaluateAll:async()=>[]}:{evaluateAll:async()=>[]}},getAXState:async()=>page==='bookmarks'?'Timeline: Bookmarks':'Author continuation',back:async()=>{backCalls++;page='host';}};
  const cdp={readEvents:async()=>{const events=late&&!delivered?[{params:{response:{url:'https://x.com/i/api/graphql/example/TweetDetail',status:429,headers:{'retry-after':'60'}}}}]:[];if(events.length)delivered=true;return {cursor:delivered?2:1,events};}};
  const injected={...source,createRecoverySession:()=>({recover:async(c:{id:string})=>{if(c.id==='100')page='host';else{page='target';targetCaptures++;late=true;}return {id:c.id,status:'captured',records:1};}})};
  const selectors={nativeScrollTarget:()=>undefined,nativeBookmarkCandidate:()=>candidate,nativePostCandidate:(_r:unknown,_s:unknown,pending:Map<string,unknown>)=>pending.has('200')?target:undefined};
  const session=createContextNavigationSession({tab,cdp,fs:{readFile:async()=>journal,writeFile:async(path:string,value:string)=>{if(path.endsWith('source-scan-results.jsonl'))journal+=value;}},root:'/synthetic',plan:[target],hosts:[{...candidate,targetIds:['200']}],source:injected,selectors,expectedHandle:'alice'});
  expect(await session.batch(1)).toMatchObject({stop:'rate-limited'});expect(backCalls).toBe(0);expect(targetCaptures).toBe(1);
  expect(await session.batch(1)).toMatchObject({status:'cooldown'});expect(backCalls).toBe(0);
  vi.setSystemTime(now+61000);expect(await session.batch(1)).toMatchObject({stop:'targets-complete'});expect(backCalls).toBe(1);expect(targetCaptures).toBe(1);
 }finally{vi.useRealTimers();}
});
it('continues a retained audit cursor through every buffered response page',async()=>{
 let captures=0,journal='';const seen:number[]=[];
 const tab={url:async()=>'https://x.com/i/history',playwright:{getByRole:()=>({getAttribute:async()=>'/alice'})}};
 const cdp={readEvents:async({afterSequence}:{afterSequence:number})=>{seen.push(afterSequence);return afterSequence===23?{cursor:24,events:[],hasMore:true}:{cursor:25,events:[{params:{response:{url:'https://x.com/i/api/graphql/example/Bookmarks',status:429,headers:{'retry-after':'60'}}}}],hasMore:false};}};
 const injected={...source,createRecoverySession:()=>({recover:async()=>{captures++;throw new Error('Must not navigate');}})};
 const session=createContextNavigationSession({tab,cdp,fs:{readFile:async()=>journal,writeFile:async(path:string,value:string)=>{if(path.endsWith('source-scan-results.jsonl'))journal+=value;}},root:'/synthetic',plan:[{id:'200'}],hosts:[],source:injected,selectors:{},expectedHandle:'alice',initialAuditCursor:23});
 expect(await session.batch(1)).toMatchObject({stop:'rate-limited'});expect(seen).toEqual([23,24]);expect(captures).toBe(0);expect(journal).toContain('context-content-Bookmarks');
});
it('does not forget late responses between native-navigation batches',async()=>{
 let captures=0,backs=0,journal='',initialReads=0;const seen:number[]=[];
 const tab={url:async()=>'https://x.com/i/history',playwright:{getByRole:(role:string)=>role==='link'?{getAttribute:async()=>'/alice'}:{evaluateAll:async()=>[]}},getAXState:async()=>'Timeline: Bookmarks',back:async()=>{backs++;}};
 const cdp={readEvents:async(options:{afterSequence?:number})=>{if(options.afterSequence===undefined){initialReads++;return {cursor:1,events:[]};}seen.push(options.afterSequence);return options.afterSequence===1?{cursor:2,events:[]}:{cursor:3,events:[{params:{response:{url:'https://x.com/i/api/graphql/example/TweetDetail',status:429,headers:{'retry-after':'60'}}}}]};}};
 const injected={...source,createRecoverySession:()=>({recover:async()=>{captures++;return {id:'100',status:'pending'};}})};
 const session=createContextNavigationSession({tab,cdp,fs:{readFile:async()=>journal,writeFile:async(path:string,value:string)=>{if(path.endsWith('source-scan-results.jsonl'))journal+=value;}},root:'/synthetic',plan:[{id:'200'}],hosts:[{id:'100',targetIds:['200']}],source:injected,selectors:{nativeBookmarkCandidate:()=>({id:'100',nativeIndex:41})},expectedHandle:'alice'});
 expect(await session.batch(1)).toMatchObject({stop:'pending'});expect(await session.batch(1)).toMatchObject({stop:'rate-limited'});expect(initialReads).toBe(1);expect(seen).toEqual([1,2]);expect(captures).toBe(1);expect(backs).toBe(0);
});
it('honors a source-content cooldown before reading or navigating the interface',async()=>{
 const fs={readFile:async()=>JSON.stringify({id:'100',status:'rate-limited',retryAt:new Date(Date.now()+60000).toISOString()})};
 const session=createContextNavigationSession({tab:{},cdp:{},fs,root:'/synthetic',plan:[],hosts:[],source,selectors:{},expectedHandle:'alice'});
 expect(await session.batch()).toMatchObject({status:'cooldown',source:'100'});
});
it('refuses context acquisition when the selected account changes',async()=>{
 const tab={playwright:{getByRole:()=>({getAttribute:async()=>'/another-account'})}};
 const session=createContextNavigationSession({tab,cdp:{},fs:{readFile:async()=>''},root:'/synthetic',plan:[],hosts:[],source,selectors:{},expectedHandle:'alice'});
 await expect(session.batch()).rejects.toThrow('account changed');
});
