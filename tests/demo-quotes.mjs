import {withDemo} from './app.mjs'

// The owner of a travel company writes a quote, sends it, changes it, gets a yes and asks for the advance.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await db.query("update public.tenants set category='travel' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['quotes','payments'].map(key=>({key,shown:true})))]);await call(people.owner,"save_pay_setup($1,null,'Tours','tours@practice',true)",[w])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),see=text=>page.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Quotes');await see('No open quotes');await click('New quote');await page.getByRole('button',{name:/Mira Example/}).first().click();await fill('What is it for?','Goa trip, 4 days');await fill('Name of line 1','Hotel, 3 nights');await fill('How many in line 1','3');await fill('Price of one in line 1','4000')
 await click('Add a line');await fill('Name of line 2','Taxi');await fill('Price of one in line 2','2500');await fill('Discount in rupees (optional)','500');await see('Total: ₹14,000');await fill('Day by day (optional)','Arrive and rest\nBeach and old town');await fits();await shot(page,'quotes-1-edit');await click('Save quote');await see('Not sent yet')
 await click('Back to More');await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Send a quote');await click('Send quote #1');await page.getByText(/Total: ₹14,000/).last().waitFor();await fits();await shot(page,'quotes-2-chat')
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('More');await agent.click('Quotes');await a.getByText('Waiting for an answer',{exact:true}).first().waitFor();await agent.click('Change quote #1');await a.getByLabel('Discount in rupees (optional)',{exact:true}).fill('1000');await agent.fits();await agent.click('Save quote');await a.getByText('Version 1 was ₹14,000',{exact:true}).waitFor()
 await agent.click('I sent it myself');await agent.click('Customer accepted');await agent.click('Show: Accepted quotes');await agent.click('Ask by UPI');await a.getByText('Now: ₹4,050',{exact:true}).waitFor();await agent.click('Add these payments');await a.getByText(/^Advance payment/).first().waitFor();await agent.fits();await a.waitForTimeout(500);await shot(a,'quotes-3-paid')
 const again=await enter(people.owner,360);await again.click('More');await again.click('Reports');await again.page.getByText('1 of 1 quotes accepted · 100%',{exact:true}).waitFor();await again.fits()
 console.log('PASS a quote is written, sent, changed, accepted and paid in parts')
})
