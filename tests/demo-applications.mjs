import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// A student applies for a batch with one seat, gets it, and the next student is told that the batch is full.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),course=crypto.randomUUID()
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true}])])
 await call(people.owner,"save_course($1,$2,null,'BBA',18000000,'{\"papers\":[\"Marksheet\",\"Photo\"]}')",[w,course]);await call(people.owner,"save_batch($1,$2,$3,null,'Morning','{\"seats\":1}')",[w,course,crypto.randomUUID()])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 const apply=async(lead,student)=>{await click('New application');await click('Choose lead '+lead);await fill('Student name',student);await click('Course: BBA');await click('Batch: Morning')}
 await click('More');await click('Applications');await see('No applications yet');await apply('Mira Example','Kabir Example');await fill('Parent name (optional)','Mira Example');await fill('Parent phone (optional)','12');assert.ok(await page.getByRole('button',{name:'Save application',exact:true}).isDisabled())
 await fill('Parent phone (optional)','98111 00001');await fits();await shot(page,'applications-1-new');await click('Save application');await see('Parent: Mira Example · +919811100001')
 await click('Change step of Kabir Example');await fits();await shot(page,'applications-2-move');await click('Move Kabir Example to Seat given');await page.getByRole('button',{name:'Change step of Kabir Example',exact:true}).waitFor()
 await apply('Arjun Example','Tara Example');await click('Save application');await click('Change step of Tara Example');await click('Move Tara Example to Seat given');await see('This batch is full. Choose another batch, or add seats to it.');await fits();await shot(page,'applications-3-full')
 await click('Show applications: Seat given');await see('Kabir Example');await click('Back to More');await click('Courses');await page.getByText(/Seats left: 0 of 1/).waitFor();await click('Back to More')
 await click('Leads');await click('Open lead Mira Example').catch(()=>page.getByText('Mira Example',{exact:true}).first().click());await page.getByRole('button',{name:'Change step of Kabir Example',exact:true}).waitFor();await fits()
 await click('Received: Photo');await page.getByText('Papers received: 1 of 2',{exact:true}).waitFor()
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('Chats');await agent.click('Open conversation with Mira Example');await agent.click('Attach and more');await agent.click('Ask for papers');await a.getByText('Marksheet',{exact:true}).waitFor();await agent.fits();await shot(a,'applications-4-papers')
 await agent.click('Ask papers of Kabir Example');await a.getByText(/Papers for Kabir Example, BBA:\s+- Marksheet\s+Please/).last().waitFor()
 // The owner sets up the automatic reminder from an example.
 const boss=await enter(people.owner,360);await boss.click('More');await boss.click('Automations');await boss.click('Start from Remind about missing papers');await boss.page.getByText(/^Goes out 3 and 7 days after the last change/).waitFor();await boss.fits();await shot(boss.page,'applications-5-reminder')
 console.log('PASS students apply, get a seat, and a full batch refuses')
})
