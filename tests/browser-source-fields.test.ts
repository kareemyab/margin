import { it,expect } from 'vitest';
it('retains exact shortened-link entities from a normal delivered post',()=>{const raw=source('100',{legacy:{id_str:'100',full_text:'Read https://t.co/abc',entities:{urls:[{url:'https://t.co/abc',expanded_url:'https://example.org/full',private:'discard'}]}}});const clean=cleanSourcePost(raw);expect(clean.linkEntities).toEqual([{shortUrl:'https://t.co/abc',expandedUrl:'https://example.org/full'}]);const parsed=parseXBrowserCapture({format:'margin-x-browser',version:1,sourceUrl:'https://x.com/alice/status/100',capturedAt:'2026-01-01T00:00:00.000Z',posts:[clean]});expect(parsed.posts[0].linkEntities).toEqual(clean.linkEntities);expect(parsed.posts[0].text).toBe('Read https://t.co/abc');});
import { sourcePostsOnly,cleanSourcePost,relevantSourcePosts,createRecoverySession,rateLimitObservation,isFocalDetailResponse } from '../scripts/browser-source-capture.mjs';
import { parseXBrowserCapture } from '../src/x-browser';
it('audits events since a retained cursor before navigating a rebound capture session',async()=>{
 let navigations=0,journal='';
 const tab={goto:async()=>{navigations++;},getAXState:async()=> 'Saved post'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:24,events:options.afterSequence===23?[{params:{response:{url:'https://x.com/i/api/graphql/example/TweetDetail',status:429,headers:{'retry-after':'60'}}}}]:[]}),send:async()=>{throw new Error('No source body is needed');}};
 const fs={readFile:async()=>journal,writeFile:async(_path:string,value:string)=>{journal+=value;}};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[{id:'100',url:'https://x.com/alice/status/100'}],initialAuditCursor:23});
 expect((await session.batch(1)).processed).toBe(0);expect(navigations).toBe(0);expect(journal).toContain('source-limit-TweetDetail');
});
it('keeps explicitly linked delivered sources while excluding unrelated replies and lookalike URL hosts',()=>{
 const root={...cleanSourcePost(source('100')),links:['https://x.com/bob/status/200/video/1','https://example.org/status/400']};
 const linked={...cleanSourcePost(source('200')),author:{id:'22',name:'Bob',handle:'bob'},links:['https://twitter.com/carol/status/300']};
 const nested={...cleanSourcePost(source('300')),author:{id:'33',name:'Carol',handle:'carol'}};
 const outside={...cleanSourcePost(source('400')),author:{id:'44',name:'Outside',handle:'outside'},replyTo:'100',replyToAuthor:'11'};
 expect(relevantSourcePosts([root,linked,nested,outside],'100').map(p=>p.id)).toEqual(['100','200','300']);
 const parsed=parseXBrowserCapture({format:'margin-x-browser',version:1,sourceUrl:'https://x.com/alice/status/100',capturedAt:'2026-01-01T00:00:00.000Z',posts:[root,linked,nested,outside]});expect(parsed.posts.map(p=>p.id)).toEqual(['100','200','300']);
});
const detailUrl=(id:string)=>'https://x.com/i/api/graphql/example/TweetDetail?variables='+encodeURIComponent(JSON.stringify({focalTweetId:id}));
const source=(id:string,extra:Record<string,unknown>={})=>({rest_id:id,core:{user_results:{result:{rest_id:'11',core:{name:'Alice',screen_name:'alice'},notifications_settings:{secret:'profile-private-setting'}}}},legacy:{id_str:id,full_text:'Original &amp; preserved text.',conversation_id_str:'100',entities:{urls:[]}},...extra});
it('uses the observed server deadline without retaining unrelated response headers',()=>{
 const now=Date.parse('2026-10-12T10:26:00Z'),response={headers:{'x-rate-limit-reset':'1791801005','set-cookie':'secret-cookie'}};expect(rateLimitObservation('100',response,now).retryAt).toBe('2026-10-12T10:30:06.000Z');expect(JSON.stringify(rateLimitObservation('100',response,now))).not.toContain('secret-cookie');expect(rateLimitObservation('100',{},now).retryAt).toBe('2026-10-12T10:56:00.000Z');
});
it('records the limited X operation without retaining request variables or credentials',()=>{
 const result=rateLimitObservation('100',{url:'https://x.com/i/api/graphql/example/ViewerBadgeCounts?variables=private-query',headers:{authorization:'private-header'}},0);
 expect(result).toMatchObject({operation:'ViewerBadgeCounts'});
 expect(JSON.stringify(result)).not.toContain('private-');
 expect(rateLimitObservation('100',{url:'https://example.org/TweetDetail'},0)).not.toHaveProperty('operation');
});
it.each(['ViewerBadgeCounts','fleetline','AccountSettings'])('preserves a normally delivered post when auxiliary %s is limited',async(operation)=>{
 const writes=new Map<string,string>();
 const tab={goto:async()=>{},getAXState:async()=>'The requested post is visible'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:2,events:options.afterSequence===undefined?[]:[
  {params:{requestId:'metadata',response:{url:operation==='fleetline'?'https://x.com/i/api/fleets/v1/fleetline':operation==='AccountSettings'?'https://api.x.com/1.1/account/settings.json':'https://x.com/i/api/graphql/example/ViewerBadgeCounts',status:429,headers:{'retry-after':'60','set-cookie':'private-cookie'}}}},
  {params:{requestId:'post',response:{url:detailUrl('100'),status:200}}}
 ]}),send:async()=>({body:JSON.stringify({data:source('100')})})};
 const fs={writeFile:async(path:string,text:string)=>{writes.set(path,text);}};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[]});
 expect(await session.recover({id:'100',url:'https://x.com/alice/status/100'})).toMatchObject({status:'captured',records:1,metadataRateLimit:{operation}});
 expect(JSON.parse(writes.get('/synthetic/100-source.json')!).posts[0].id).toBe('100');
 expect([...writes.values()].join('')).not.toContain('private-cookie');
});
it('still stops on a post-content limit even when a detail response is also present',async()=>{
 let bodyReads=0;
 const tab={goto:async()=>{},getAXState:async()=>'Loading'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:2,events:options.afterSequence===undefined?[]:[
  {params:{requestId:'post',response:{url:'https://x.com/i/api/graphql/example/TweetDetail',status:429}}},
  {params:{requestId:'other',response:{url:detailUrl('100'),status:200}}}
 ]}),send:async()=>{bodyReads++;throw new Error('Must not consume a different response after the source limit');}};
 const session=createRecoverySession({tab,cdp,fs:{writeFile:async()=>{}},root:'/synthetic',plan:[]});
 expect(await session.recover({id:'100',url:'https://x.com/alice/status/100'})).toMatchObject({status:'rate-limited',operation:'TweetDetail'});
 expect(bodyReads).toBe(0);
});
it('finds delivered posts without an optional type label and ignores profile-only objects',()=>{
 const posts=sourcePostsOnly({data:{result:{tweet:source('100')},profile:{rest_id:'11',legacy:{id_str:'11',name:'Alice'}}}});expect(posts).toHaveLength(1);expect(cleanSourcePost(posts[0]).text).toBe('Original & preserved text.');
});
it('keeps full note text and strips all unrelated profile, header and credential fields',()=>{
 const raw=source('100',{headers:{authorization:'secret-header-value'},session:{cookie:'secret-cookie-value'},note_tweet:{note_tweet_results:{result:{text:'A full long post, with &amp; intentionally written literally.',entity_set:{urls:[{expanded_url:'https://example.com/source'}]}}}}});const clean=cleanSourcePost(raw),serialized=JSON.stringify(clean);expect(clean.text).toContain('&amp; intentionally');expect(clean.links).toEqual(['https://example.com/source']);for(const secret of ['secret-header-value','secret-cookie-value','profile-private-setting','notifications_settings'])expect(serialized).not.toContain(secret);
});
it('keeps article announcements partial so they cannot overwrite a preserved article body',()=>{expect(cleanSourcePost(source('100',{article:{article_results:{result:{title:'Long article'}}}})).truncated).toBe(true);});
it('preserves delivered Article bodies, source links and media while stripping unrelated fields',()=>{
 const article={article_results:{result:{title:'A complete Article',privateSetting:'discard-this',content_state:{blocks:[{text:'First complete paragraph.'},{text:'Second complete paragraph.'}],entityMap:[{value:{type:'LINK',data:{url:'https://example.com/source'}}},{value:{type:'LINK',data:{url:'https://user:password@example.com/'}}}]},cover_media:{media_id:'700',media_info:{__typename:'ApiImage',original_img_url:'https://pbs.twimg.com/cover.jpg'}},media_entities:[{media_id:'701',media_info:{__typename:'ApiVideo',duration_millis:1000,preview_image:{original_img_url:'https://pbs.twimg.com/poster.jpg'},variants:[{bit_rate:200000,content_type:'video/mp4',url:'https://video.twimg.com/low.mp4'},{bit_rate:2000000,content_type:'video/mp4',url:'https://video.twimg.com/high.mp4'}]}}]}}};
 const clean=cleanSourcePost(source('100',{article}));expect(clean.truncated).toBe(false);expect(clean.title).toBe('A complete Article');expect(clean.text).toContain('Second complete paragraph.');expect(clean.links).toEqual(['https://example.com/source']);expect(clean.articleMedia).toHaveLength(2);expect(JSON.stringify(clean)).not.toContain('discard-this');expect(JSON.stringify(clean)).not.toContain('password');
 const parsed=parseXBrowserCapture({format:'margin-x-browser',version:1,sourceUrl:'https://x.com/alice/status/100',capturedAt:'2026-01-01T00:00:00.000Z',posts:[clean]});expect(parsed.posts[0].capture).toBe('full');expect(parsed.posts[0].title).toBe('A complete Article');expect(parsed.posts[0].media.find(m=>m.type==='video')).toMatchObject({mediaId:'100_card_701',url:'https://video.twimg.com/high.mp4',bitrate:2000000});
});
it('preserves Article GIF animations as playable MP4 media without inventing a duration',()=>{
 const article={article_results:{result:{title:'An animated explanation',content_state:{blocks:[{text:'Watch the process.'}],entityMap:[]},media_entities:[{media_id:'702',media_info:{__typename:'ApiGif',preview_image:{original_img_url:'https://pbs.twimg.com/animation.jpg'},variants:[{content_type:'video/mp4',url:'https://video.twimg.com/animation.mp4'}]}}]}}};
 const clean=cleanSourcePost(source('100',{article}));expect(clean.mediaIssues).toEqual([]);expect(clean.articleMedia).toHaveLength(1);expect(clean.articleMedia?.[0].type).toBe('animated_gif');
 const parsed=parseXBrowserCapture({format:'margin-x-browser',version:1,sourceUrl:'https://x.com/alice/status/100',capturedAt:'2026-01-01T00:00:00.000Z',posts:[clean]});
 expect(parsed.posts[0].media).toHaveLength(1);expect(parsed.posts[0].media[0]).toMatchObject({type:'video',mediaId:'100_card_702',url:'https://video.twimg.com/animation.mp4',posterUrl:'https://pbs.twimg.com/animation.jpg'});expect(parsed.posts[0].media[0].durationMs).toBeUndefined();
});
it('keeps richer Article bodies across duplicate preview objects and rejects structurally incomplete bodies',()=>{
 const full=source('100',{article:{article_results:{result:{title:'Complete',content_state:{blocks:[{text:'A complete source body.'}],entityMap:[]},media_entities:[]}}}}),preview=source('100',{article:{article_results:{result:{title:'A preview'}}}});expect(cleanSourcePost(sourcePostsOnly({full,preview})[0]).text).toContain('complete source body');
 expect(cleanSourcePost(source('100',{article:{article_results:{result:{title:'Incomplete',content_state:{blocks:[{wrongField:'missing text'}],entityMap:[]}}}}})).truncated).toBe(true);
});
it('preserves large Article link lists and follows explicitly embedded posts without inventing author replies',()=>{
 const article={article_results:{result:{title:'A linked collection',content_state:{blocks:[{text:'The complete collection.'}],entityMap:[...Array.from({length:204},(_,i)=>({value:{type:'LINK',data:{url:`https://example.com/link-${i}`}}})),{value:{type:'TWEET',data:{tweetId:'200'}}}]},media_entities:[]}}};
 const root=cleanSourcePost(source('100',{article})),embedded={...cleanSourcePost(source('200')),quoteId:'100'};expect(root.truncated).toBe(false);expect(root.links).toHaveLength(204);expect(root.embeddedIds).toEqual(['200']);expect(relevantSourcePosts([root,embedded],'100').map(p=>p.id)).toEqual(['100','200']);
 const parsed=parseXBrowserCapture({format:'margin-x-browser',version:1,sourceUrl:'https://x.com/alice/status/100',capturedAt:'2026-01-01T00:00:00.000Z',posts:[root,embedded]});expect(parsed.posts).toHaveLength(2);expect(parsed.posts[0].embeddedIds).toEqual(['200']);expect(parsed.posts[1].capturedFor).toBeUndefined();
});
it('retains the richer duplicate and its observed article metadata rather than downgrading it to a preview',()=>{
 const full=source('100',{note_tweet:{note_tweet_results:{result:{text:'The full preserved content is longer than the preview.'}}}}),article=source('100',{article:{article_results:{result:{title:'A long article'}}}});const posts=sourcePostsOnly({first:full,second:article});expect(posts).toHaveLength(1);expect(cleanSourcePost(posts[0]).text).toContain('full preserved content');expect(cleanSourcePost(posts[0]).truncated).toBe(true);
});
it('preserves only media entities from observed array-shaped card bindings',()=>{
 const media={id_str:'900',type:'video',media_url_https:'https://pbs.twimg.com/card.jpg',privateField:'discard-this',video_info:{duration_millis:1000,variants:[{content_type:'video/mp4',url:'https://video.twimg.com/card.mp4'}]}};
 const clean=cleanSourcePost(source('100',{card:{legacy:{binding_values:[{key:'unified_card',value:{string_value:JSON.stringify({media_entities:{'900':media},unrelatedPrivateCardField:'discard-this-too'})}}]}}}));expect(clean.cardMedia).toHaveLength(1);expect(JSON.stringify(clean)).not.toContain('discard-this');
 const parsed=parseXBrowserCapture({format:'margin-x-browser',version:1,sourceUrl:'https://x.com/alice/status/100',capturedAt:'2026-01-01T00:00:00.000Z',posts:[clean]});expect(parsed.posts[0].media[0].mediaId).toBe('100_card_900');
});
it('reports malformed media cards while preserving source text',()=>{
 const clean=cleanSourcePost(source('100',{card:{legacy:{binding_values:[{key:'unified_card',value:{string_value:'{broken'}}]}}}));expect(clean.mediaIssues).toHaveLength(1);expect(clean.text).toContain('Original');
});
it('follows nested quotes without adding outsider replies and bounds cyclic citations',()=>{
 const root=cleanSourcePost(source('100'));root.quoteId='200';const quote={...cleanSourcePost(source('200')),author:{id:'22',name:'Bob',handle:'bob'},quoteId:'300'};const nested={...cleanSourcePost(source('300')),author:{id:'33',name:'Carol',handle:'carol'},quoteId:'200'};const outsider={...cleanSourcePost(source('400')),author:{id:'44',name:'Outside',handle:'outside'},replyTo:'100',replyToAuthor:'11'};expect(relevantSourcePosts([root,quote,nested,outsider],'100').map(p=>p.id)).toEqual(['100','200','300']);
});
it('stops and persists a cooldown when page bootstrap is rate limited before a post response exists',async()=>{
 let journal='',navigations=0,reads=0;
 const tab={goto:async()=>{navigations++;},getAXState:async()=> 'Loading…'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:1,events:options.afterSequence===undefined?[]:[{params:{response:{url:'https://x.com/i/api/graphql/example/Viewer',status:429}}}]}),send:async()=>{reads++;throw new Error('No response body should be read');}};
 const fs={readFile:async()=>journal,writeFile:async(_path:string,value:string)=>{journal+=value;}};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[{id:'100',url:'https://x.com/alice/status/100'}]});
 const result=await session.batch();expect(result.exceptions?.[0].status).toBe('rate-limited');expect(JSON.parse(journal.split('\n')[0]).status).toBe('rate-limited');expect(await session.batch()).toEqual({status:'cooldown',source:'100'});expect(navigations).toBe(1);expect(reads).toBe(0);
});
it('captures delivered context after a normal UI navigation without reloading the source page',async()=>{
 const candidate={id:'100',url:'https://x.com/alice/status/100'},clicked:string[]=[],files=new Map<string,string>();
 const tab={goto:async()=>{throw new Error('Unexpected reload');},reload:async()=>{throw new Error('Unexpected reload');},getAXState:async()=> 'Original post'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:2,events:options.afterSequence===undefined?[]:[{params:{requestId:'tweet',response:{url:detailUrl('100'),status:200}}}]}),send:async()=>({body:JSON.stringify({data:{result:{tweet:source('100')}}})})};
 const fs={writeFile:async(path:string,value:string)=>{files.set(path,value);}};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[candidate],navigate:async(target:{id:string})=>{clicked.push(target.id);}});
 const result=await session.recover(candidate);expect(result.status).toBe('captured');expect(clicked).toEqual(['100']);expect(JSON.parse(files.get('/synthetic/100-source.json')!).posts[0].text).toBe('Original & preserved text.');
});

it('accepts only an exact focal detail response from the normal X endpoint',()=>{
 expect(isFocalDetailResponse(detailUrl('100'),'100')).toBe(true);
 for(const url of [detailUrl('200'),detailUrl('100').replace('x.com','example.org'),detailUrl('100').replace('https:','http:'),'https://x.com/i/api/graphql/example/TweetDetail',detailUrl('100').replace('variables=','invalid=')])expect(isFocalDetailResponse(url,'100')).toBe(false);
});
it('ignores a quoted target in another focal response and preserves the requested context',async()=>{
 let step=0;const reads:string[]=[],files=new Map<string,string>();
 const tab={goto:async()=>{},getAXState:async()=> 'The requested post and author reply are visible'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:++step,events:options.afterSequence===undefined?[]:[{params:{requestId:step===2?'prefetch':'focal',response:{url:detailUrl(step===2?'200':'100'),status:200}}}]}),send:async(_method:string,{requestId}:{requestId:string})=>{reads.push(requestId);return {body:JSON.stringify({data:requestId==='prefetch'?{quote:source('100')}:{root:source('100'),reply:source('101',{legacy:{id_str:'101',full_text:'Study: https://example.org/paper',in_reply_to_status_id_str:'100',in_reply_to_user_id_str:'11'}})}})};}};
 const session=createRecoverySession({tab,cdp,fs:{writeFile:async(path:string,value:string)=>{files.set(path,value);}},root:'/synthetic',plan:[]});
 expect(await session.recover({id:'100',url:'https://x.com/alice/status/100'})).toMatchObject({status:'captured',records:2,focalResponseVerified:true});
 expect(reads).toEqual(['focal']);expect(JSON.parse(files.get('/synthetic/100-source.json')!).posts.map((p:{id:string})=>p.id).sort()).toEqual(['100','101']);
});
it('does not invent a new half-hour cooldown from a known expired reset',()=>{
 const now=Date.parse('2026-10-19T14:24:00Z'),reset=Date.parse('2026-10-19T14:22:06Z')/1000;
 expect(rateLimitObservation('100',{headers:{'x-rate-limit-reset':String(reset)}},now).retryAt).toBe('2026-10-19T14:24:01.000Z');
});
it('retains the longest of multiple observed metadata cooldowns',async()=>{
 const files=new Map<string,string>(),tab={goto:async()=>{},getAXState:async()=> 'The target is visible'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:2,events:options.afterSequence===undefined?[]:[
  {params:{response:{url:'https://x.com/i/api/graphql/example/ViewerBadgeCounts',status:429,headers:{'retry-after':'300'}}}},
  {params:{response:{url:'https://x.com/i/api/fleets/v1/fleetline',status:429,headers:{'retry-after':'60'}}}},
  {params:{requestId:'target',response:{url:detailUrl('100'),status:200}}}
 ]}),send:async()=>({body:JSON.stringify({data:source('100')})})};
 const fs={writeFile:async(path:string,value:string,options?:{flag?:string})=>{files.set(path,(options?.flag==='a'?(files.get(path)||''):'')+value);},readFile:async()=>files.get('/synthetic/source-scan-results.jsonl')||''};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[{id:'100',url:'https://x.com/alice/status/100'}]});
 expect((await session.batch()).metadataLimits).toContainEqual(expect.objectContaining({operation:'ViewerBadgeCounts'}));expect(JSON.parse(files.get('/synthetic/source-scan-results.jsonl')!.split('\n')[0]).metadataRateLimit.operation).toBe('ViewerBadgeCounts');
 expect(await session.batch()).toMatchObject({status:'cooldown',operation:'ViewerBadgeCounts'});
});
it('records a late metadata failure before starting another full page load',async()=>{
 const files=new Map<string,string>(),navigated:string[]=[],events:any[]=[];let stateReads=0;
 const tab={goto:async(url:string)=>{const id=url.match(/status\/(\d+)/)![1];navigated.push(id);events.push({sequence:events.length+1,params:{requestId:id,response:{url:detailUrl(id),status:200}}});},getAXState:async()=>{if(++stateReads===2)events.push({sequence:events.length+1,params:{response:{url:'https://x.com/i/api/graphql/example/ViewerBadgeCounts',status:429,headers:{'retry-after':'300'}}}});return 'The requested post is visible';}};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:events.length,events:options.afterSequence===undefined?[]:events.filter(e=>e.sequence>options.afterSequence!)}),send:async(_method:string,{requestId}:{requestId:string})=>({body:JSON.stringify({data:source(requestId)})})};
 const fs={writeFile:async(path:string,value:string,options?:{flag?:string})=>{files.set(path,(options?.flag==='a'?(files.get(path)||''):'')+value);},readFile:async()=>files.get('/synthetic/source-scan-results.jsonl')||''};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[{id:'100',url:'https://x.com/alice/status/100'},{id:'200',url:'https://x.com/alice/status/200'}]});
 const result=await session.batch(2);expect(result.captured).toBe(1);expect(navigated).toEqual(['100']);expect(JSON.parse(files.get('/synthetic/100-source.json')!).posts[0].id).toBe('100');
 expect(await session.batch(2)).toMatchObject({status:'cooldown',operation:'ViewerBadgeCounts'});
});
it('bases a relative retry deadline on the response date when delivery is processed later',()=>{
 const now=Date.parse('2026-10-19T14:24:00Z');
 expect(rateLimitObservation('100',{headers:{date:'Mon, 19 Oct 2026 14:20:00 GMT','retry-after':'120'}},now).retryAt).toBe('2026-10-19T14:24:01.000Z');
});
it('does not lose an observed cooldown when its journal append fails',async()=>{
 const files=new Map<string,string>(),navigated:string[]=[],events:any[]=[];let stateReads=0,failAppend=true;
 const tab={goto:async(url:string)=>{const id=url.match(/status\/(\d+)/)![1];navigated.push(id);events.push({sequence:events.length+1,params:{requestId:id,response:{url:detailUrl(id),status:200}}});},getAXState:async()=>{if(++stateReads===2)events.push({sequence:events.length+1,params:{response:{url:'https://x.com/i/api/graphql/example/ViewerBadgeCounts',status:429,headers:{'retry-after':'300'}}}});return 'The target is visible';}};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:events.length,events:options.afterSequence===undefined?[]:events.filter(e=>e.sequence>options.afterSequence!)}),send:async(_method:string,{requestId}:{requestId:string})=>({body:JSON.stringify({data:source(requestId)})})};
 const fs={writeFile:async(path:string,value:string,options?:{flag?:string})=>{if(failAppend&&value.includes('source-metadata-ViewerBadgeCounts')){failAppend=false;throw new Error('Temporary journal write failure');}files.set(path,(options?.flag==='a'?(files.get(path)||''):'')+value);},readFile:async()=>files.get('/synthetic/source-scan-results.jsonl')||''};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:[{id:'100',url:'https://x.com/alice/status/100'},{id:'200',url:'https://x.com/alice/status/200'}]});
 await expect(session.batch(2)).rejects.toThrow('Temporary journal write failure');
 await session.batch(2);expect(navigated).toEqual(['100']);expect(await session.batch(2)).toMatchObject({status:'cooldown',operation:'ViewerBadgeCounts'});
});
it('can deliberately recheck one captured source without resetting history or rescanning the plan',async()=>{
 const candidates=[{id:'100',url:'https://x.com/alice/status/100'},{id:'200',url:'https://x.com/alice/status/200'}],files=new Map<string,string>(),events:any[]=[],navigated:string[]=[];
 const initial=candidates.map(p=>({id:p.id,status:'captured',extractorVersion:3}));files.set('/synthetic/source-scan-results.jsonl',initial.map(row=>JSON.stringify(row)+'\n').join(''));
 const tab={goto:async(url:string)=>{const id=url.match(/status\/(\d+)/)![1];navigated.push(id);events.push({sequence:events.length+1,params:{requestId:id,response:{url:detailUrl(id),status:200}}});},getAXState:async()=> 'Original post'};
 const cdp={readEvents:async(options:{afterSequence?:number})=>({cursor:events.length,events:options.afterSequence===undefined?[]:events.filter(e=>e.sequence>options.afterSequence!)}),send:async(_method:string,{requestId}:{requestId:string})=>({body:JSON.stringify({data:source(requestId)})})};
 const fs={readFile:async()=>files.get('/synthetic/source-scan-results.jsonl')||'',writeFile:async(path:string,value:string,options?:{flag?:string})=>{files.set(path,(options?.flag==='a'?(files.get(path)||''):'')+value);}};
 const session=createRecoverySession({tab,cdp,fs,root:'/synthetic',plan:candidates});expect((await session.batch(2)).processed).toBe(0);
 expect(await session.recheck(candidates[0])).toMatchObject({processed:1,captured:1});expect(navigated).toEqual(['100']);
 const rows=files.get('/synthetic/source-scan-results.jsonl')!.trim().split('\n').map(line=>JSON.parse(line));expect(rows.slice(0,2)).toEqual(initial);expect(rows[2]).toMatchObject({id:'100',extractorVersion:3,focalResponseVerified:true});expect((await session.batch(2)).processed).toBe(0);
});
it('honors both metadata and content cooldowns before a deliberate source recheck',async()=>{
 const candidate={id:'100',url:'https://x.com/alice/status/100'},retryAt=new Date(Date.now()+300000).toISOString();let journal=JSON.stringify({id:'source-metadata-ViewerBadgeCounts',status:'metadata-rate-limited',operation:'ViewerBadgeCounts',retryAt})+'\n';
 const unexpected=async()=>{throw new Error('No navigation or response inspection is permitted during this cooldown');};
 const session=createRecoverySession({tab:{goto:unexpected,getAXState:unexpected},cdp:{readEvents:unexpected},fs:{readFile:async()=>journal,writeFile:unexpected},root:'/synthetic',plan:[]});
 expect(await session.recheck(candidate)).toMatchObject({status:'cooldown',operation:'ViewerBadgeCounts'});
 journal=JSON.stringify({id:'source-limit-TweetDetail',status:'rate-limited',retryAt,extractorVersion:3})+'\n';
 expect(await session.recheck(candidate)).toEqual({status:'cooldown',source:'source-limit-TweetDetail'});
});
