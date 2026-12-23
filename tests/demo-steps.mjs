import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

// An owner adds a template step on a phone, tries it, turns it on, and a new lead without a chat receives it.
await withDemo(async({demo,people,enter,until,shot})=>{
 const {db,call,ids,workspace:w}=demo,template=randomUUID()
 const owner=await enter(people.owner,360),{page,click,fits}=owner
 await click('More');await click('Automations');await click('New automation')
 await page.getByLabel('Automation name').fill('Two day note');await click('A lead is added')
 await click('Add step Send template');await page.getByText('You need an approved template first. Create one in Templates.').waitFor()
 assert.equal(await page.getByRole('button',{name:'Save automation',exact:true}).isEnabled(),false)
 await call(people.owner,"save_template($1,$2,null,'visit_note','en','utility','Hello {{name}}, see you at {{place}}.',$3)",[w,template,JSON.stringify({name:'Sam',place:'Pune'})])
 await call(people.owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 await click('Back to Automations');await click('Leave');await click('Refresh Automations');await click('New automation')
 await page.getByLabel('Automation name').fill('Two day note');await click('A lead is added')
 await click('Add step Send template');await click('Step 1 uses template visit_note')
 await page.getByText('Step 1: choose what fills each part of the template.').waitFor()
 await page.getByLabel('Text for place').fill('our office');await click('Run test')
 await page.getByText('1. Send template: Hello Mira, see you at our office.').waitFor()
 await fits();await shot(page,'template-step-phone')
 await click('Save automation');await click('Publish Two day note');await page.getByText('On',{exact:true}).waitFor()
 const lead=randomUUID()
 await db.transaction(async tx=>{
   await tx.query("select set_config('app.uid',$1,true)",[ids[people.owner]])
   await tx.query("select public.capture_lead($1,$2,'Nina Example','+919812312312',null,$3)",[w,lead,ids[people.agent]])
   await tx.query("select public.record_consent($1,$2,$3,true,'Signed form')",[w,lead,randomUUID()])
 })
 await until(owner,'Refresh Automations',()=>page.getByText('Finished: 1'))
 await click('Activity of Two day note');await until(owner,'Refresh Automations',()=>page.getByText('2. Template accepted by simulator'))
 await fits();await shot(page,'template-activity-phone');assert.deepEqual(owner.errors,[])
 const agent=await enter(people.agent,1280);await agent.click('Leads');await agent.click('Open lead Nina Example')
 await agent.page.getByText('Automation template accepted by simulator: visit_note').waitFor();await agent.fits();assert.deepEqual(agent.errors,[])
})
