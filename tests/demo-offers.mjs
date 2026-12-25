import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner adds an offer, an agent sends it in a chat, and it is gone from the chat once it is stopped.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w])
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'offers',shown:true}])])
 const {page,click,fits}=await enter(people.owner,360),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text),save=()=>page.getByRole('button',{name:'Save offer',exact:true})
 await click('More');await click('Offers');await page.getByText('No offers yet',{exact:true}).waitFor();await click('New offer');assert.ok(await save().isDisabled())
 await fill('Offer name','New Year offer');await fill('What the customer gets','Free modular kitchen');await fill('Last day','2020-01-01');await page.getByText('The last day is already over.',{exact:true}).waitFor();assert.ok(await save().isDisabled())
 await fill('Last day','2099-01-05');await fits();await shot(page,'offers-1-new');await click('Save offer');await page.getByText('Running now',{exact:true}).waitFor();await fits();await shot(page,'offers-2-list')
 const agent=await enter(people.agent,1280),a=agent.page;await agent.click('Chats');await agent.click('Open conversation with Mira Example');await agent.click('Attach and more');await agent.click('Send an offer');await a.getByText('Free modular kitchen',{exact:true}).waitFor();await agent.fits();await shot(a,'offers-3-chat')
 await agent.click('Send offer New Year offer');await a.getByText(/Last date: 5 January 2099/).last().waitFor();assert.equal((await db.query("select count(*)::int n from crm_fake.outbound_intents where body like 'New Year offer%'")).rows[0].n,1)
 await click('Stop offer New Year offer');await click('Yes, stop it');await page.getByText('Offer stopped',{exact:true}).waitFor()
 await agent.click('Attach and more');await agent.click('Send an offer');await a.getByText('No offer is running today. An owner or manager adds one in Offers.',{exact:true}).waitFor()
 console.log('PASS an offer is added, sent in a chat and stopped')
})
