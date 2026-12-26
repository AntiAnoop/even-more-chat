import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner adds two branches, an order address picks one, its agent gets the lead, the report counts by branch, and Home differs by role.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['visits','payments','products','orders'].map(key=>({key,shown:true})))])
 const owner=await enter(people.owner,360),{page,click,fits}=owner,fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=(text,s=page)=>s.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Team');await click('Add a branch');await fill('Branch name','Andheri');await fill('Branch address (optional)','12 Link Road');await fill('Areas it serves (optional)','Andheri, 400053');await click('agent@demo.test');await fits();await page.getByLabel('Branch name',{exact:true}).scrollIntoViewIfNeeded();await shot(page,'branch-1-edit');await click('Save branch');await see('Areas: 400053, Andheri')
 await click('Add a branch');await fill('Branch name','Pune');await click('Save branch');await see('Nobody works here yet');await fits();await shot(page,'branch-2-list')
 const id=crypto.randomUUID();await call(people.owner,"capture_lead($1,$2,'Kavya Example',null,null,null)",[w,id]);await db.query("insert into public.orders(tenant_id,id,number,lead_id,subtotal,total,address,created_by) values($1,gen_random_uuid(),9001,$2,50000,50000,'Flat 4, Mumbai 400053',$3)",[w,id,demo.ids[people.owner]])
 for(let i=0;i<40&&!(await db.query('select 1 from public.leads where id=$1 and assigned=$2',[id,demo.ids[people.agent]])).rows.length;i++)await new Promise(go=>setTimeout(go,500))
 await click('Back to More');await click('Leads');await click('Open lead Kavya Example');await page.getByText('Given by branch: Andheri').first().waitFor();await see('12 Link Road');await page.getByText('Branch',{exact:true}).first().scrollIntoViewIfNeeded();await fits();await shot(page,'branch-3-lead')
 await click('Branch of this lead: Andheri');await click('Branch of this lead Pune');await page.getByText('12 Link Road',{exact:true}).waitFor({state:'detached'})
 const again=await enter(people.owner,360);await again.click('More');await again.click('Reports');await again.page.getByText(/^New leads: 1, won: 0 · Orders: 1, ₹500/).waitFor();await again.fits()
 await again.click('Back to More');await again.click('Home');await see('Money',again.page);await see('Work today',again.page);await again.fits();await shot(again.page,'branch-4-owner')
 const agent=await enter(people.agent,360);await agent.click('More');await agent.click('Home');await see('Your work today',agent.page);assert.equal(await agent.page.getByText('Received today',{exact:true}).count(),0);await agent.fits();await shot(agent.page,'branch-5-agent')
 await agent.page.getByRole('button',{name:/^Orders to send: /}).click();await agent.page.getByText(/#9001/).first().waitFor()
 for(const s of [owner,again,agent])assert.deepEqual(s.errors,[])
 console.log('PASS branches, their leads and numbers, and a home page for each role')
})
