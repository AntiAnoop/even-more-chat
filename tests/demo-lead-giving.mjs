import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner says which agent gets which course. A new lead then reaches that agent by itself.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo,field=(await db.query("insert into public.lead_fields(tenant_id,label,kind,options,position) values($1,'Course wanted','text','{}',90),($1,'Speaks','select','{Hindi,English}',91) returning id",[w])).rows[0].id
 const {page,click,fits,errors}=await enter(people.owner,360),off=name=>page.getByRole('button',{name,exact:true}).isDisabled()
 await click('More');await click('Team');await page.getByRole('switch',{name:'Give new leads automatically'}).click();await click('Add a rule')
 await click('Rule 1: Course wanted');assert.equal(await off('Save rules'),true);await page.getByLabel('has one of these words').fill('BBA, B.Com');await click('Rule 1: '+people.agent)
 await click('Add another rule');await click('Rule 2: Speaks');await click('Rule 2: Hindi');await click('Rule 2: '+people.agent);await fits();await shot(page,'giving-rules')
 await click('Save rules');await page.waitForFunction(()=>[...document.querySelectorAll('[role=button]')].some(b=>b.innerText.trim()==='Save rules'&&b.getAttribute('aria-disabled')==='true'));assert.equal(await page.getByLabel('has one of these words').inputValue(),'BBA, B.Com')
 const id=crypto.randomUUID();await call(people.owner,"capture_lead($1,$2,'Kavya Example',null,null,null)",[w,id]);await db.query('update public.leads set details=$1 where id=$2',[JSON.stringify({[field]:'BBA'}),id]);await db.query('select crm_fake.give_leads()')
 await click('Back to More');await click('Leads');await click('Open lead Kavya Example');await page.getByText('Given by a rule: Course wanted').first().waitFor();await fits();assert.deepEqual(errors,[])
 const agent=await enter(people.agent,360);await agent.click('Leads');await agent.page.getByText('Kavya Example').first().waitFor();assert.deepEqual(agent.errors,[])
 console.log('PASS new leads reach the right agent')
})
