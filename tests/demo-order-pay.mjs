import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// An order in a chat, its exact total as a QR code, and the money recorded by a person.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo;await call(people.owner,'save_sections($1,$2,$3)',[w,(await call(people.owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'payments',shown:true}])]);await call(people.owner,"save_pay_setup($1,null,'Demo Shop','shop@practice',true)",[w]);await call(people.owner,"save_product($1,$2,null,'Kurta',null,'',129900,null,null,null,true,null,false)",[w,crypto.randomUUID()])
 const {page,click,fits,errors}=await enter(people.owner,360);await click('Chats');await click('Open conversation with Mira Example');await click('Attach and more');await click('New order');await click('Add Kurta');await click('Add order');await click('Ask by UPI');await click('Send QR in this chat')
 await page.getByLabel('Practice QR code for ₹1,299').waitFor();await page.getByRole('button',{name:'Send request'}).scrollIntoViewIfNeeded();await fits();await shot(page,'order-pay-1-qr');await click('Send request');await page.getByText(/Payment request: Order #\d+\s+Amount: ₹1,299/).first().waitFor()
 const o=(await db.query("select id,number::int from public.orders where total=129900 order by created_at desc limit 1")).rows[0];const wide=await enter(people.owner,360),p=wide.page;await wide.click('More');await wide.click('Orders');await wide.click('Open order '+o.number);await wide.click('Record payment');await p.getByLabel('Bank or UPI reference number').fill('UTR123456');await wide.fits();await shot(p,'order-pay-2-record');await wide.click('Save payment')
 await p.getByText(/^Paid$/).first().waitFor();assert.equal((await db.query('select paid from public.orders where id=$1',[o.id])).rows[0].paid,'paid');assert.deepEqual([...errors,...wide.errors],[])
 console.log('PASS order payment')
})
