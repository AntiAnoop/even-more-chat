import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner starts from an example, changes the number of days, and picks a yearly date.
await withDemo(async({demo,people,enter,shot})=>{
 const {page,click,fits}=await enter(people.owner,360),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Automations');await page.getByRole('button',{name:/Ask for a review/}).first().click()
 await see('After a purchase or visit');const days=page.getByLabel('After how many days?',{exact:true});assert.equal(await days.inputValue(),'3');await days.fill('0');await see('Write a number of days from 1 to 730.');await days.fill('5');assert.equal(await page.getByText('Write a number of days from 1 to 730.',{exact:true}).count(),0)
 await days.scrollIntoViewIfNeeded();await fits();await shot(page,'later-1-after')
 await click('Start when: They have not come back');await see('Counts from their last order or visit. Nobody gets it who has something booked, an open order or wrote in the last 3 days.')
 const dates=(await demo.db.query("select label from public.lead_fields where tenant_id=$1 and kind='date' and not archived",[demo.workspace])).rows
 await click('Start when: Every year on a date');if(!dates.length)await see('First add a date field for leads, such as Birthday, in Pipeline and fields.');await page.getByLabel('How many days before? 0 is the same day',{exact:true}).waitFor();await fits();await shot(page,'later-2-yearly')
 await click('Start when: Before a booking');await see('Before a booking');assert.equal(await page.getByLabel('How many days before? 0 is the same day',{exact:true}).inputValue(),'1');await fits();await shot(page,'later-3-before')
 // A visit becomes a video call, and the customer gets its link.
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),doctor=crypto.randomUUID(),lead=(await db.query("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id;await db.query("update public.tenants set category='clinic' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['visits','people','services'].map(key=>({key,shown:true})))])
 await call(people.owner,"save_person($1,$2,null,'Dr. Meera Example','{}',$3,'[]','{}')",[w,doctor,JSON.stringify([1,2,3,4,5,6,7].map(day=>({day,opens:600,closes:1200})))]);const day=(await db.query('select (crm_fake.today($1)+1)::text d',[w])).rows[0].d;await call(people.owner,"book_appointment($1,$2,$3,null,$4,$5,false,'')",[w,crypto.randomUUID(),lead,doctor,day+'T11:00:00+05:30'])
 const v=await enter(people.owner,360);await v.click('Leads');await v.page.getByText('Mira Example',{exact:true}).first().click();await v.click('Make it a video call');await v.page.getByLabel('Link of the video call',{exact:true}).fill('meet.example.com');await v.page.getByText('A link starts with https://',{exact:true}).waitFor();await v.page.getByLabel('Link of the video call',{exact:true}).fill('https://meet.example.com/abc');await v.click('Save video link');await v.page.getByRole('button',{name:'Join the video call',exact:true}).waitFor();await v.page.getByText('Video call',{exact:true}).scrollIntoViewIfNeeded();await v.fits();await shot(v.page,'later-4-video')
 console.log('PASS automations that start some time later: days, silence and a yearly date')
})
