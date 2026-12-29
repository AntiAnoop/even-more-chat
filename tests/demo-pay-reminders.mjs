import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner picks a ready reminder. Its words fill themselves from the payment.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),t=randomUUID()
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])])
 await call(people.owner,"save_template($1,$2,null,'payment_reminder','en','utility',$3,$4)",[w,t,'Hello {{name}}, {{amount}} for {{payment}} is due on {{date}}. UPI: {{upi}}.',JSON.stringify({name:'Mira',amount:'one',payment:'Booking',date:'5 January',upi:'me'})]);await call(people.owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
 const {page,click,fits}=await enter(people.owner,360);await click('More');await click('Automations')
 await click('Start from Payment due soon')
 await page.getByText('3 days before',{exact:true}).first().waitFor();await fits();await shot(page,'reminder-1-start')
 await page.getByRole('button',{name:'Step 1 uses template payment_reminder',exact:true}).click();await page.getByText(/Payment amount/).first().waitFor();await fits();await shot(page,'reminder-2-words')
 await page.getByRole('button',{name:/^Save/}).first().click();await page.waitForTimeout(800)
 const {rows}=await db.query('select draft::text v from public.workflows where tenant_id=$1',[w]);assert.equal(rows.length,1);assert.match(rows[0].v,/"part": ?"payment"/);assert.match(rows[0].v,/"part": ?"upi"/)
 console.log('PASS a payment reminder from an example')
})
