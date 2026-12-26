import {withDemo} from './app.mjs'

// The owner of a repair company plans a job, tells the customer, and it is marked done.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await db.query("update public.tenants set category='services' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['quotes','jobs'].map(key=>({key,shown:true})))])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Jobs');await see('No jobs today');await click('New job');await page.getByRole('button',{name:/Mira Example/}).first().click();await fill('What is the job?','AC service, 2 units');await fill('Area (optional)','Kothrud');await fill('Full address (optional)','12 Example Road')
 await click('Arrive: 10 am – 12 pm');await click('Goes: You');await fits();await shot(page,'jobs-1-edit');await click('Save job');await see('Job planned');await see('12 Example Road, Kothrud');await fits();await shot(page,'jobs-2-list')
 await click('Back to More');await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Send job details');await click('Send job #1');await page.getByText(/Our team arrives between 10:00 am and 12:00 pm/).last().waitFor();await fits()
 const wide=await enter(people.owner,1280),b=wide.page;await wide.click('More');await wide.click('Jobs');await wide.click('Start the trip #1');await b.getByText('On the way',{exact:true}).first().waitFor();await wide.click('Start work #1');await wide.click('Mark job done #1');await wide.click('Show: Done jobs');await b.getByText('Job done',{exact:true}).first().waitFor();await wide.fits();await b.waitForTimeout(500);await shot(b,'jobs-3-done')
 await wide.click('Reports');await b.getByText('1 of 1 jobs done',{exact:true}).waitFor();await wide.fits()
 console.log('PASS a job is planned, sent to the customer, done and counted')
})
