import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// More than 50 conversations: load the rest, and find an old message by its words.
await withDemo(async({demo,people,enter,shot})=>{
 await demo.db.query(`with made as (insert into public.leads(tenant_id,id,name,stage) select $1,gen_random_uuid(),'Person '||lpad(n::text,3,'0'),'New' from generate_series(1,60) n returning id,name)
  insert into crm_fake.threads(tenant_id,id,phone,contact,lead_id,last_inbound) select $1,gen_random_uuid(),(select phone from crm_fake.threads where tenant_id=$1 limit 1),gen_random_uuid(),id,now()-interval '3 days' from made`,[demo.workspace])
 const s=await enter(people.owner,360),{page,click,fits}=s,rows=page.getByRole('button',{name:/^Open conversation with /})
 await click('Chats');await rows.first().waitFor();assert.equal(await rows.count(),50)
 await click('Load more conversations');await page.waitForFunction(()=>document.querySelectorAll('[aria-label^="Open conversation with "]').length>=65)
 assert.equal(await page.getByRole('button',{name:'Load more conversations'}).count(),0)
 const box=page.getByLabel('Search conversations');await box.fill('person 060');await page.waitForFunction(()=>{const all=document.querySelectorAll('[aria-label^="Open conversation with "]');return all.length===1&&all[0].ariaLabel==='Open conversation with Person 060'})
 await box.fill('mba fee');await page.getByRole('button',{name:'Open conversation with Sana Example'}).waitFor();assert.equal(await rows.count(),1)
 await box.fill('nothing like this');await page.getByText('No matches').waitFor();await fits();await shot(page,'chats-none');assert.deepEqual(s.errors,[])
})
