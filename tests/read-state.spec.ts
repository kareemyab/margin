import { test,expect,type APIRequestContext } from '@playwright/test';

const origin='http://127.0.0.1:3211';
async function seed(request:APIRequestContext,prefix:string,count=3){
 const ids=Array.from({length:count},(_,i)=>`${prefix}-${i}`);
 const response=await request.post('/api/import?restore=1',{headers:{Origin:origin},data:{format:'margin-library',version:1,posts:ids.map((id,i)=>({id,title:`${prefix} piece ${i}`,text:`${prefix} A useful idea worth reading.\n`+(i===1?'A longer paragraph about understanding systems.\n'.repeat(100):'A short saved post.'),author:{id:'reader',name:'Reader Author',handle:'reader'}})),bookmarkIds:ids,reading:ids.map((id,i)=>({id,savedAt:new Date(Date.UTC(2026,9,10+i)).toISOString(),status:i===2?'completed':i===1?'reading':'unread',queued:i===1,favorite:i===1,archived:i===1,hidden:false,progress:i===1?.4:0,position:i===1?80:0,collection:prefix,tags:['kept']})),annotations:[{id:`${prefix}-note`,postId:ids[1],quote:'',start:null,end:null,note:'Preserve this note',createdAt:'2026-10-23T00:00:00Z'}],assets:[],articles:[],remoteAssets:[]}});
 expect(response.status(),await response.text()).toBe(200);return ids;
}
async function item(request:APIRequestContext,id:string){return (await(await request.get(`/api/library?id=${id}`)).json()).item;}

test('one library has visible binary states and reversible manual completion without changing saved data',async({page,request})=>{
 const ids=await seed(request,'Binarylibraryneedle');const before=await item(request,ids[1]);
 await page.goto('/');await page.getByLabel('Search your library').fill('Binarylibraryneedle');
 await expect(page.locator('.library-row')).toHaveCount(3);await expect(page.locator('.library-row.is-unread')).toHaveCount(2);await expect(page.locator('.library-row.is-read')).toHaveCount(1);
 for(const name of ['Reading queue','Saved passages','Favorites','Archive'])await expect(page.getByRole('button',{name,exact:true})).toHaveCount(0);
 const row=page.locator(`[data-id="${ids[1]}"]`);await expect(row.locator('.piece-reading-state')).toHaveText('Unread');
 await row.getByRole('button',{name:'Mark as read',exact:true}).click();await expect(row).toHaveClass(/is-read/);await expect(row.locator('.piece-reading-state')).toHaveText('Read');
 expect(await item(request,ids[1])).toEqual({...before,status:'completed'});
 await page.reload();await page.getByLabel('Search your library').fill('Binarylibraryneedle');await expect(row).toHaveClass(/is-read/);
 await row.getByRole('button',{name:'Mark as unread',exact:true}).click();await expect(row).toHaveClass(/is-unread/);expect(await item(request,ids[1])).toEqual({...before,status:'unread'});
 // Opening on-demand Notes drawer shows saved note without unmounting the reading stream.
 await row.getByRole('button',{name:/^Notes/}).click();await expect(page.locator('.notes-drawer').getByText('Preserve this note',{exact:true})).toBeVisible();await expect(page.locator('.library-row')).toHaveCount(3);
 // Explicit Focus enters Focus Reader with Reading status hidden and manual read actions in toolbar & end card.
 await row.locator('.open-focus-btn').click();await expect(page.getByText('Preserve this note',{exact:true})).toBeVisible();await expect(page.getByLabel('Reading status')).toHaveCount(0);await expect(page.locator('.reader-toolbar .read-action')).toHaveText('Mark as read');await expect(page.locator('.reader-end .read-action')).toHaveText('Mark as read');
 await page.getByRole('button',{name:'Library',exact:true}).click();await expect(page.locator('.library-row')).toHaveCount(3);
 await page.screenshot({path:'test-results/margin-reading-state-desktop.png',fullPage:true});
 await page.getByRole('button',{name:'Use dark theme',exact:true}).click();await page.screenshot({path:'test-results/margin-reading-state-desktop-dark.png',fullPage:true});
});

test('completion waits for success and leaves the row unchanged on failure',async({page,request})=>{
 const ids=await seed(request,'Savefailureneedle');await page.goto('/');await page.getByLabel('Search your library').fill('Savefailureneedle');
 const row=page.locator(`[data-id="${ids[0]}"]`);await expect(row).toBeVisible();
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/api/library',async route=>{if(route.request().method()==='POST'&&route.request().postDataJSON().patch?.status){await gate;await route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Could not save reading state'})});}else await route.continue();});
 await row.getByRole('button',{name:'Mark as read',exact:true}).click();await expect(row.getByRole('button',{name:'Saving…',exact:true})).toBeDisabled();await expect(row).toHaveClass(/is-unread/);
 release();await expect(page.getByRole('alert').filter({hasText:'Could not save reading state'})).toHaveText(/Could not save reading state/);await expect(row.getByRole('button',{name:'Mark as read',exact:true})).toBeEnabled();await expect(row).toHaveClass(/is-unread/);expect((await item(request,ids[0])).status).toBe('unread');
});

test('opening and reaching the end stay unread; delayed progress cannot overwrite a manual read choice',async({page,request})=>{
 const ids=await seed(request,'Manualcompletionneedle');await page.goto('/');await page.getByLabel('Search your library').fill('Manualcompletionneedle');await page.locator(`[data-id="${ids[1]}"] .open-focus-btn`).click();
 await expect(page.locator('.reader-title')).toBeVisible();expect((await item(request,ids[1])).status).toBe('reading');
 await page.locator('.reader-scroll').evaluate(el=>{el.scrollTop=el.scrollHeight;});await expect.poll(async()=>(await item(request,ids[1])).progress).toBeGreaterThan(.99);expect((await item(request,ids[1])).status).toBe('reading');
 let release!:()=>void;let entered!:()=>void;const arrived=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});let held=false;
 await page.route('**/api/library',async route=>{const patch=route.request().method()==='POST'?route.request().postDataJSON().patch:null;if(patch&&'position' in patch&&!held){expect(patch).not.toHaveProperty('status');held=true;entered();await gate;}await route.continue();});
 await page.locator('.reader-scroll').evaluate(el=>{el.scrollTop=100;});await arrived;
 await page.locator('.reader-toolbar .read-action').click();await expect(page.locator('.reader-toolbar .read-action')).toHaveText('Mark as unread');release();
 await expect.poll(async()=>(await item(request,ids[1])).position).toBe(100);expect((await item(request,ids[1])).status).toBe('completed');
 await page.locator('.reader-end .read-action').click();await expect(page.locator('.reader-toolbar .read-action')).toHaveText('Mark as read');expect((await item(request,ids[1])).status).toBe('unread');
});

test('filtered completion removes the row and corrects an emptied final page; bulk actions work',async({page,request})=>{
 const ids=await seed(request,'Paginationstateneedle',26);await page.goto('/');await page.getByLabel('Search your library').fill('Paginationstateneedle');await page.getByLabel('Sort library').selectOption('oldest');
 await page.getByRole('button',{name:'Unread',exact:true}).click();await expect(page.locator('.library-row')).toHaveCount(24);await page.getByRole('button',{name:'Next',exact:true}).click();await expect(page.locator('.library-row')).toHaveCount(1);
 await page.locator('.library-row .read-action').click();await expect(page.locator('.library-row')).toHaveCount(24);await expect(page.getByRole('button',{name:'Next',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Unread',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.locator('.row-select').first().check();await page.locator('.batch-bar').getByRole('button',{name:'Mark as read',exact:true}).click();await expect(page.locator('.library-row')).toHaveCount(23);
 await page.getByRole('button',{name:'Read',exact:true}).click();await expect(page.locator('.library-row')).toHaveCount(3);await page.locator('.row-select').first().check();await page.locator('.batch-bar').getByRole('button',{name:'Mark as unread',exact:true}).click();await expect(page.locator('.library-row')).toHaveCount(2);
 await page.getByRole('button',{name:'All',exact:true}).click();await expect(page.locator('.library-row')).toHaveCount(24);expect(ids).toHaveLength(26);
});

test('read and unread actions remain visible and keyboard accessible on mobile in both themes',async({page,request})=>{
 await seed(request,'Mobilestateneedle');await page.setViewportSize({width:390,height:844});await page.goto('/');await page.getByLabel('Search your library').fill('Mobilestateneedle');await expect(page.locator('.library-row')).toHaveCount(3);
 const read=page.locator('.library-row.is-read'),unread=page.locator('.library-row.is-unread').first();await expect(read.getByRole('button',{name:'Mark as unread',exact:true})).toBeVisible();await expect(unread.getByRole('button',{name:'Mark as read',exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 const action=unread.locator('.read-action'),title=unread.locator('h2');expect((await action.boundingBox())!.y).toBeGreaterThan((await title.boundingBox())!.y);
 await action.focus();await page.keyboard.press('Enter');await expect(page.locator('.library-row.is-read')).toHaveCount(2);
 await page.screenshot({path:'test-results/margin-reading-state-mobile.png',fullPage:true});await page.getByRole('button',{name:'Use dark theme',exact:true}).click();await page.screenshot({path:'test-results/margin-reading-state-mobile-dark.png',fullPage:true});
 await page.locator('.open-focus-btn').first().click();await expect(page.locator('.reader-toolbar .read-action')).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
