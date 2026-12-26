import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'
import {showcase} from '../server/demo.ts'

// A collection is made and sent, a product is sold out for today, and somebody who asked is told that it is back.
await withDemo(async({demo,people,enter,shot})=>{
 await showcase(demo);const one=async(sql,args=[])=>(await demo.db.query(sql,args)).rows[0]
 const owner=await enter(people.owner,360),{page,click,fits}=owner,see=(text,p=page)=>p.getByText(text,{exact:true}).first().waitFor()
 await click('More');await click('Products');await click('Collections');await see('No collections yet');await click('New collection');await page.getByLabel('Collection name').fill('Festive');await click('Put in Campus hoodie');await click('Put in Notebook set');await see('Products chosen: 2');await fits();await shot(page,'cat-1-edit');await click('Save collection');await see('Festive · 2')
 await click('Back to Products');await click('Show products: Festive');await see('Campus hoodie');await page.getByText('Steel bottle',{exact:true}).waitFor({state:'hidden'})
 await click('Edit Notebook set');await page.getByRole('switch',{name:'Sold out for today'}).click();for(let i=0;i<40&&!(await one('select count(*)::int n from crm_fake.sold_out')).n;i++)await page.waitForTimeout(100);await click('Back to Products');await see('Sold out for today');await fits();await shot(page,'cat-2-list')
 // In the chat: the bottle is out of stock, so the customer goes on the list. Then the collection is sent.
 const agent=await enter(people.agent,360),a=agent.page;await agent.click('Chats');await agent.click('Open conversation with Mira Example');await agent.click('Attach and more');await agent.click('Send a product');await agent.click('Choose Steel bottle');await agent.click('Tell them when it is back');await see('They are on the list. You see them in Products.',a);await agent.fits();await shot(a,'cat-3-ask')
 await agent.click('Choose another');await agent.click('Send collection Festive');await a.getByText(/From our collection Festive:\s+• Campus hoodie/).first().waitFor();assert.ok(!(await one("select body from crm_fake.outbound_intents where body like 'From our%'")).body.includes('Notebook'))
 // A sold out dish cannot be put in an order.
 await agent.click('Attach and more');await agent.click('New order');await see('Sold out for today',a);assert.ok(await a.getByRole('button',{name:'Add Notebook set',exact:true}).isDisabled())
 await click('Refresh Products');await see('Not in stock yet');await demo.db.query("update public.products set stock=4 where code='BT-01'");await click('Refresh Products');await click('Tell Mira Example that Steel bottle is back');await see('Told that it is back');await page.getByText('Asked for these',{exact:true}).scrollIntoViewIfNeeded();await fits();await shot(page,'cat-4-told')
 await click('Back to More');await click('Automations');await page.getByRole('button',{name:/Back in stock/}).first().click();await see('For customers on the list Asked for these, in Products. Each one is told once for each product.');assert.equal(await page.getByLabel('After how many days?',{exact:true}).count(),0)
 console.log('PASS collections, sold out for today and back in stock')
})
