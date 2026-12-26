import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner sets up points, a payment earns them, a friend's code is added, some are used, and the chat tells the customer.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true},{key:'offers',shown:true}])])
 const s=await enter(people.owner,360),{page,click,fits}=s,see=t=>page.getByText(t,{exact:true}).first().waitFor(),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),points=async n=>assert.equal(Number((await db.query("select coalesce(sum(points),0) n from crm_fake.reward_entries e join public.leads l on l.id=e.lead_id where l.name='Mira Example'")).rows[0].n),n)
 await click('More');await click('Offers');await click('Set up points');await fill('What 1 point is worth','200');await see('A point cannot be worth more than what is paid for it.');assert.ok(await page.getByRole('button',{name:'Save points',exact:true}).isDisabled())
 await fill('What 1 point is worth','2');await see('This gives back 2% of what customers pay.');await fill('Smallest number of points to use','50');await fill('Points for bringing a friend, for both','25');await fits();await shot(page,'rewards-1-setup');await click('Save points');await see('1 point for every ₹100 paid');await fits()
 const code=(await db.query("select crm_fake.friend_code(tenant_id,id) c from public.leads where tenant_id=$1 and name='Arjun Example'",[w])).rows[0].c,lead=(await db.query("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id
 await call(people.owner,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify([{id:crypto.randomUUID(),title:'Advance',amount:1000000,due_on:'2099-01-05'}])])
 await click('Back to More');await click('Leads');await click('Open lead Mira Example');await click("Add friend's code");await fill('Code of the friend who sent them','0000000');await click('Save friend');await see('No customer has this code. Check it with the customer.');await fill('Code of the friend who sent them',code);await click('Save friend');await see('Brought by Arjun Example')
 // ₹10,000 recorded on this page shows its points at once: 100 and 25 for the friend.
 await click('Record payment');await fill('Bank or UPI reference number','UTR123456');await click('Save payment');await see('+100');await see('+25');await points(125);await page.getByText('Points',{exact:true}).first().scrollIntoViewIfNeeded();await fits();await shot(page,'rewards-2-lead')
 await click('Use points');await fill('Points to use','40');await see('Between 50 and 125');await fill('Points to use','60');await see('Give a discount of ₹120 on the order or bill yourself. This only takes the points away.');await fill('What for','Order 12');await fits();await shot(page,'rewards-3-use');await click('Take points away');await see('−60');await points(65)
 await click('Back to Leads');await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('Send an offer');await page.getByRole('button',{name:'Send their points',exact:true}).waitFor();await fits();await click('Send their points');await page.getByText(/Your points: 65, worth ₹130/).first().waitFor();await shot(page,'rewards-4-chat')
 assert.deepEqual(s.errors,[]);console.log('PASS points, a friend, using points and telling the customer')
})
