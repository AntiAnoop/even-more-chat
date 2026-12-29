import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The counsellor splits a course fee into three on the lead page. The payments appear below, and what came shows on the application.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),course=crypto.randomUUID(),mira=(await db.query("select id from public.leads where name='Mira Example'")).rows[0].id
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true},{key:'payments',shown:true}])]);await call(people.owner,"save_pay_setup($1,null,'Demo Academy','demo@practice',true)",[w])
 await call(people.owner,"save_course($1,$2,null,'BBA',10000000,'{\"application_fee\":100000}')",[w,course]);await call(people.owner,"save_application($1,$2,null,$3,$4,null,'Kabir Example',null,null)",[w,crypto.randomUUID(),mira,course])
 const {page,click,fits,errors}=await enter(people.owner,360);await click('Leads');await click('Open lead Mira Example');await click('Add fees for Kabir Example');assert.equal(await page.getByLabel('Course fee',{exact:true}).inputValue(),'100000')
 await click('3 instalments');await page.getByText('Course fee 3 of 3',{exact:true}).waitFor();await page.getByText('₹33,334',{exact:true}).waitFor();await fits();await shot(page,'fees-1-plan');await click('Save fees')
 await page.getByText('Fees: ₹0 paid of ₹1,01,000',{exact:true}).waitFor();await page.getByText('Kabir Example · BBA',{exact:true}).first().waitFor();const due=(await db.query("select id,due_on::text from crm_fake.dues where title='Application fee'")).rows[0]
 await call(people.owner,"record_payment($1,$2,$3,100000,'cash',null,$4,false)",[w,crypto.randomUUID(),due.id,due.due_on]);await click('Back to Leads');await click('More');await click('Applications');await page.getByText('Fees: ₹1,000 paid of ₹1,01,000',{exact:true}).waitFor();await fits();await shot(page,'fees-2-paid');assert.deepEqual(errors,[])
 console.log('PASS fees of an application')
})
