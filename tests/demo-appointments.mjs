import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

// A clinic: an appointment is booked from a lead, moved to another doctor and cancelled.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),consult=randomUUID(),teeth=randomUUID(),hours=JSON.stringify([1,2,3,4,5,6,7].map(day=>({day,opens:1020,closes:1200})))
 await db.query("update public.tenants set category='clinic' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['visits','people','services','payments'].map(key=>({key,shown:true})))])
 await call(people.owner,"save_calendar($1,array[1,2,3,4,5,6,7],600,1080,30,24,'12 Sample Road, Pune')",[w]);await call(people.owner,"save_service($1,$2,null,'Consultation',50000,'{\"again_fee\":30000,\"minutes\":15}')",[w,consult]);await call(people.owner,"save_service($1,$2,null,'Teeth cleaning',150000,'{\"minutes\":45}')",[w,teeth])
 for(const [name,does] of [['Dr. Meera Example',[consult]],['Dr. Rohan Example',[consult,teeth]]])await call(people.owner,"save_person($1,$2,null,$3,'{}',$4,'[]',$5)",[w,randomUUID(),name,hours,does])
 const {page,click,fits}=await enter(people.owner,360),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('Leads');await page.getByText('Mira Example',{exact:true}).first().click();await click('Book an appointment');await click('Choose service Teeth cleaning');await see('Fee: ₹1,500');await click('Choose service Consultation');await click('Follow-up visit');await see('Fee: ₹300')
 await click('Appointment with Dr. Meera Example');await page.getByRole('button',{name:/^Visit day: /}).nth(1).click();const time=page.getByRole('button',{name:/^Visit time: 5:15/}).first();await time.waitFor();await time.click();await see('Dr. Meera Example · 12 Sample Road, Pune');await fits();await shot(page,'appointments-1-book');await click('Book appointment');await see('Consultation · Follow-up visit');await see('With: Dr. Meera Example');await fits();await shot(page,'appointments-2-lead')
 await click('Move appointment');await click('Appointment with Dr. Rohan Example');await page.getByRole('button',{name:/^Visit time: /}).first().click();await click('Move appointment');await see('With: Dr. Rohan Example')
 await click('Cancel appointment');await click('Yes, cancel it');await see('Cancelled')
 if((await db.query("select count(*)::int n from crm_fake.visits where kind='appointment' and state='cancelled'")).rows[0].n!==1)throw Error('not cancelled once')
 // After the visit, the day to come back is chosen.
 await db.query("update crm_fake.visits set state='planned',starts=starts-interval '9 days',ends=ends-interval '9 days' where kind='appointment'")
 await click('Back to Leads');await page.getByText('Mira Example',{exact:true}).first().click();await click('Mark as came');await click('Set follow-up day');await click('30 days');await page.getByText(/^Should come back: /).waitFor();await fits();await shot(page,'appointments-3-back');await click('Save follow-up day');await click('Change follow-up day');await click('Close')
 if((await db.query("select count(*)::int n from crm_fake.visits where back_on is not null and state='done'")).rows[0].n!==1)throw Error('no day to come back')
 await call(people.owner,"save_pay_setup($1,null,'Clinic','clinic@practice',true)",[w]);await click('Back to Leads');await page.getByText('Mira Example',{exact:true}).first().click();await click('Ask for the fee by UPI');await page.getByText(/choose the payment\.$/).first().waitFor();await fits();await page.getByText(/choose the payment\.$/).first().scrollIntoViewIfNeeded();await shot(page,'appointments-5-fee')
 await click('Back to Leads');await click('More');await click('Reports');await page.getByText('1 came, 0 did not come · 0%',{exact:true}).first().waitFor();await page.getByText('By weekday',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'appointments-6-report');await page.getByRole('button',{name:/^Back/}).first().click()
 // Booking by the customer is one ready step.
 await click('Automations');await click('Start from Book in the chat');await page.getByRole('button',{name:'Step 1 writes in Hindi',exact:true}).click();await fits();await page.getByText(/^The customer chooses the service/).scrollIntoViewIfNeeded();await shot(page,'appointments-4-chat')
 await page.getByRole('button',{name:/^Save/}).first().click();await page.waitForTimeout(800);const {rows}=await db.query('select draft::text v from public.workflows where tenant_id=$1',[w]);if(rows.length!==1||!/"lang": ?"hi"/.test(rows[0].v))throw Error('step not saved')
 console.log('PASS an appointment is booked, moved to another doctor and cancelled, and a follow-up day is set')
})
