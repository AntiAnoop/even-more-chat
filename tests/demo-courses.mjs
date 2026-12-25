import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner adds a course with a batch, an agent sends it in a chat, and the owner deletes it.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'courses',shown:true}])])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=text=>page.getByText(text,{exact:true}).first().waitFor(),off=name=>page.getByRole('button',{name,exact:true}).isDisabled()
 await click('More');await click('Courses');await see('No courses yet');await click('New course');assert.ok(await off('Save course'))
 await fill('Course name','BBA');await fill('How long is it? (optional)','3 years');await click('In class');await fill('Full fee in rupees (optional)','abc');await see('Write the fee as a number, like 45000.');assert.ok(await off('Save course'))
 await fill('Full fee in rupees (optional)','180000');await fill('Who can join? (optional)','12th pass with 50%');await fits();await shot(page,'courses-1-new');await click('Save course');await see('Fee: ₹1,80,000')
 await click('Add a batch to BBA');await fill('Batch name','June morning');await fill('Seats (optional)','0');assert.ok(await off('Save batch'));await fill('Seats (optional)','40');await fill('First class (optional)','2099-06-01');await fits();await shot(page,'courses-2-batch');await click('Save batch')
 await see('Open for joining');await fits();await shot(page,'courses-3-list')
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('Chats');await agent.click('Open conversation with Mira Example');await agent.click('Attach and more');await agent.click('Send a course');await a.getByText('Who can join: 12th pass with 50%',{exact:true}).waitFor();await agent.fits();await shot(a,'courses-4-chat')
 await agent.click('Send course BBA');await a.getByText(/Batch: June morning, starts 1 June 2099/).last().waitFor();assert.equal((await db.query("select count(*)::int n from crm_fake.outbound_intents where body like 'BBA%'")).rows[0].n,1)
 await click('Edit course BBA');await click('Delete course');await click('Yes, delete it');await see('No courses yet')
 console.log('PASS a course with a batch is added, sent in a chat and deleted')
})
