import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner of a clinic adds a service and a doctor with timings and leave, and an agent sends the service in a chat.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await db.query("update public.tenants set category='clinic' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'people',shown:true},{key:'services',shown:true}])])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=text=>page.getByText(text,{exact:true}).first().waitFor(),off=name=>page.getByRole('button',{name,exact:true}).isDisabled()
 await click('More');await click('Services');await see('No services yet');await click('New service');await fill('Service name','Consultation');await fill('Fee in rupees (optional)','500');await fill('Follow-up fee in rupees (optional)','300');await fill('What to bring (optional)','Old reports');await fits();await shot(page,'people-1-service');await click('Save service');await see('Fee: ₹500 · Follow-up fee: ₹300')
 await click('Back to More');await click('Doctors');await see('No doctors yet');await click('New doctor');await fill('Name','Dr. Meera Shah');await fill('Specialisation (optional)','Child specialist');await click('Consultation')
 await click('Mon');await click('Wed');assert.ok(await off('Save'));await fill('Branch (optional)','Main clinic');await click('Add timing');await see('Mon, Wed · 10:00 – 18:00 · Main clinic');await click('Wed');await see('This overlaps a timing that is already there.');await click('Wed')
 await fill('First day away','2099-01-05');await fill('Last day away (empty for one day)','2099-01-07');await click('Add leave');await fits();await shot(page,'people-2-doctor');await click('Save');await see('Services: Consultation');await fits();await shot(page,'people-3-list')
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('Chats');await agent.click('Open conversation with Mira Example');await agent.click('Attach and more');await agent.click('Send a service');await a.getByText('With: Dr. Meera Shah',{exact:true}).waitFor();await agent.fits();await agent.click('Send service Consultation');await a.getByText(/With: Dr. Meera Shah, Child specialist/).last().waitFor()
 await click('Edit person Dr. Meera Shah');await click('Delete person');await click('Yes, delete it');await see('No doctors yet')
 console.log('PASS a doctor with timings, leave and a service, sent in a chat and deleted')
})
