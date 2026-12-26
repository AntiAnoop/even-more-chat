import {withDemo} from './app.mjs'

// The owner of a travel company adds a package, starts a quote from it and sends it in a chat.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await db.query("update public.tenants set category='travel' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['packages','quotes'].map(key=>({key,shown:true})))])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Packages');await see('No packages yet');await click('New package');await fill('Package name','Goa weekend');await fill('Place (optional)','Goa');await fill('Number of days (optional)','2');await fill('Price in rupees (optional)','12500');await fill('Included (optional)','Hotel and breakfast');await fill('Day by day (optional)','Arrive\nBeach and home');await fits();await click('Save package');await see('₹12,500 for each person');await fits();await shot(page,'packages-1-list')
 await click('Back to More');await click('Quotes');await click('New quote');await page.getByRole('button',{name:/Mira Example/}).first().click();await click('Start from package Goa weekend');await see('Total: ₹12,500');await fits();await shot(page,'packages-2-quote');await click('Save quote');await see('Day 2: Beach and home')
 await click('Back to More');await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Send a package');await click('Send package Goa weekend');await page.getByText(/Price: ₹12,500 per person/).last().waitFor();await fits()
 const agent=await enter(people.agent,1280);await agent.click('More');await agent.click('Packages');await agent.page.getByText('Goa weekend',{exact:true}).waitFor();if(await agent.page.getByRole('button',{name:'New package'}).count())throw Error('An agent cannot change packages');await agent.fits()
 console.log('PASS a package is added, starts a quote and is sent in a chat')
})
