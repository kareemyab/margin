import {it,expect} from 'vitest';
import {nativeBookmarkCandidate,nativePostCandidate,nativeScrollTarget,nativeQuoteCandidate,nativeQuoteScrollTarget,nativeTransitTargets,createBookmarkRecoverySession} from '../scripts/browser-bookmark-navigation.mjs';
import {createRecoverySession} from '../scripts/browser-source-capture.mjs';
const records=[{href:'/alice/status/100',date:'Oct 8',bookmarked:true,visible:true}];
const targets=new Map([['100',{id:'100',reason:'remaining original source'}]]);
it('finds checked quote intermediaries through explicit author relationships without outsider edges',()=>{
 const posts=[{id:'100',url:'https://x.com/bob/status/100',quoteId:'200'},{id:'200',url:'https://x.com/alice/status/200',author:{id:'11'},quoteId:'100'},{id:'201',url:'https://x.com/alice/status/201',author:{id:'11'},replyTo:'200'},{id:'202',url:'https://x.com/outsider/status/202',author:{id:'22'},replyTo:'200'}];
 expect([...nativeTransitTargets(posts,new Map([['201',{}]])).keys()].sort()).toEqual(['100','200']);
 expect(nativeTransitTargets(posts,new Map([['202',{}]])).size).toBe(0);
});
it('selects a visible quote tile only through its preserved parent, author and text',()=>{
 const pending=new Map([['200',{id:'200',url:'https://x.com/alice/status/200'}]]),posts=new Map([['100',{id:'100',quoteId:'200'}],['200',{id:'200',author:{handle:'alice'},text:'This original source explains the entire mechanism.'}]]);
 const quote={kind:'quote-card',parentHref:'/bob/status/100',text:'Alice@alice·Oct 8This original source explains the entire mechanism.',visible:true,top:200,bottom:600,viewportHeight:647};
 const state='  73 link Alice Verified account @alice Oct 8 This original source explains the entire mechanism. Embedded video';
 expect(nativeQuoteCandidate([quote],state,pending,posts)).toMatchObject({id:'200',nativeIndex:73,quotedFrom:'100'});
 expect(nativeQuoteCandidate([{...quote,text:'Mallory@mallory·Oct 8This original source explains the entire mechanism.'}],state,pending,posts)).toBeUndefined();
 expect(nativeQuoteCandidate([{...quote,parentHref:'/bob/status/300'}],state,pending,posts)).toBeUndefined();
 expect(nativeQuoteCandidate([{...quote,visible:false}],state,pending,posts)).toBeUndefined();
 expect(nativeQuoteCandidate([quote],state+'\n  74 link Alice @alice Oct 8 This original source explains the entire mechanism.',pending,posts)).toBeUndefined();
});
it('scrolls toward a known quote tile without fabricating an href for the card',()=>{
 const pending=new Map([['200',{id:'200',url:'https://x.com/alice/status/200'}]]),posts=new Map([['100',{id:'100',quoteId:'200'}],['200',{id:'200',author:{handle:'alice'},text:'A complete preserved explanation of the process.'}]]);
 const quote={kind:'quote-card',parentHref:'/bob/status/100',text:'Alice@alice·Oct 8A complete preserved explanation of the process.',visible:false,top:1800,bottom:2200,viewportHeight:647};
 expect(nativeQuoteScrollTarget([quote],pending,posts)).toMatchObject({parentHref:quote.parentHref,top:1800});
 expect(nativeQuoteScrollTarget([{...quote,parentHref:'https://example.org/bob/status/100'}],pending,posts)).toBeUndefined();
});
it('can select explicit context without treating it as Bookmark membership',()=>{
 const state='  41 link Description: Oct 8, Value: x.com/alice/status/100',context=[{...records[0],bookmarked:false}];
 expect(nativeBookmarkCandidate(context,state,targets)).toBeUndefined();expect(nativePostCandidate(context,state,targets)).toMatchObject({id:'100',nativeIndex:41});
});
it('selects only an observed root Bookmark and its unique native date link',()=>{
 const state='  41 link Description: Oct 8, Value: x.com/alice/status/100';
 expect(nativeBookmarkCandidate(records,state,targets)).toMatchObject({id:'100',nativeIndex:41,url:'https://x.com/alice/status/100'});
 expect(nativeBookmarkCandidate([{...records[0],bookmarked:false}],state,targets)).toBeUndefined();
 expect(nativeBookmarkCandidate([{...records[0],href:'https://example.org/alice/status/100'}],state,targets)).toBeUndefined();
 expect(nativeBookmarkCandidate(records,state+'\n  42 link Description: Oct 8, Value: x.com/alice/status/100',targets)).toBeUndefined();
});
it('honors the existing cooldown before touching the Bookmark interface',async()=>{
 const fs={readFile:async()=>JSON.stringify({id:'100',status:'rate-limited',retryAt:new Date(Date.now()+60000).toISOString()})};
 const session=createBookmarkRecoverySession({tab:{},cdp:{},fs,root:'/synthetic',plan:[],targets,knownBookmarkIds:[],expectedHandle:'alice'});
 expect(await session.batch()).toMatchObject({status:'cooldown',source:'100'});
});
it('refuses a malformed source journal without navigating or resetting its progress',async()=>{
 const session=createRecoverySession({tab:{},cdp:{},fs:{readFile:async()=>'{broken'},root:'/synthetic',plan:[]});
 await expect(session.batch()).rejects.toThrow('invalid JSON');
});
it('does not reload pages while their ancillary metadata request is cooling down',async()=>{
 const fs={readFile:async()=>JSON.stringify({id:'100',status:'captured',metadataRateLimit:{id:'100',operation:'ViewerBadgeCounts',retryAt:new Date(Date.now()+60000).toISOString()}})};
 const session=createRecoverySession({tab:{},cdp:{},fs,root:'/synthetic',plan:[]});
 expect(await session.batch()).toMatchObject({status:'cooldown',operation:'ViewerBadgeCounts'});
});
it('skips original sources completed by another resumed batch',async()=>{
 let clicks=0;
 const tab={
  url:async()=>'https://x.com/i/history',
  playwright:{getByRole:(role:string)=>role==='link'?{first:()=>({getAttribute:async()=>'/alice'})}:{evaluateAll:async()=>records}},
  getAXState:async()=>'  623 container Timeline: Bookmarks\n  41 link Description: Oct 8, Value: x.com/alice/status/100',
  click:async()=>{clicks++;throw new Error('Already captured source must not be opened');},
  scroll:async()=>{}
 };
 const fs={readFile:async()=>JSON.stringify({id:'100',status:'captured',extractorVersion:3}),writeFile:async()=>{}};
 const cdp={readEvents:async()=>({cursor:1,events:[]})};
 const session=createBookmarkRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[],targets,knownBookmarkIds:['100'],expectedHandle:'alice'});
 expect(await session.batch(1)).toMatchObject({processed:0,stop:'no-list-progress',remainingTargets:0});
 expect(clicks).toBe(0);
});
it('continues across tall media while the page moves without a visible timestamp',async()=>{
 let step=0;
 const tab={url:async()=>'https://x.com/i/history',
  playwright:{getByRole:(role:string)=>role==='link'?{first:()=>({getAttribute:async()=>'/alice'})}:{evaluateAll:async()=>[{href:'/alice/status/200',date:'Oct 8',bookmarked:true,visible:false,top:-2000+step*100,bottom:-1980+step*100}]}},
  getAXState:async()=>'  623 container Timeline: Bookmarks',scroll:async()=>{step=Math.min(step+1,5);}};
 const fs={readFile:async()=>'',writeFile:async()=>{}},cdp={readEvents:async()=>({cursor:1,events:[]})};
 const session=createBookmarkRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[],targets,knownBookmarkIds:['200'],expectedHandle:'alice'});
 const result=await session.batch(1);
 if(!('scrolls' in result))throw new Error('Unexpected cooldown in the viewport progress regression');
 expect(result.scrolls).toBeGreaterThanOrEqual(5);
 expect(result.stop).toBe('no-list-progress');
});

it('brings the nearest hidden timestamp clear of the fixed header instead of oscillating across tall posts',()=>{
 const targets=new Map([['100',{}],['200',{}],['300',{}]]);
 const records=[{href:'/alice/status/100',bookmarked:true,visible:false,top:-560,bottom:-540,viewportHeight:647},{href:'/alice/status/200',bookmarked:true,visible:false,top:79,bottom:99,viewportHeight:647},{href:'/alice/status/300',bookmarked:true,visible:false,top:724,bottom:744,viewportHeight:647}];
 expect(nativeScrollTarget(records,targets,true)?.href).toBe('/alice/status/200');
 expect(nativeScrollTarget(records.slice(0,1).concat(records.slice(2)),targets,true)?.href).toBe('/alice/status/300');
});
