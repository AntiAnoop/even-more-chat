import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// One item of an order comes back: asked, approved, received and refunded, all from the order page of a phone.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo,own=(sql,args=[])=>call(people.owner,sql,[w,...args]),kurta=crypto.randomUUID(),order=crypto.randomUUID(),lead=(await db.query("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id
 await own("save_product($1,$2,null,'Kurta',null,'',129900,null,5,null,true,null,false)",[kurta]);await own("save_order($1,$2,$3,null,$4,0,0,'','',259800)",[lead,order,JSON.stringify([{product:kurta,quantity:2}])]);await own("mark_order_paid($1,$2,0,'cod')",[order]);await own("move_order($1,$2,1,'confirmed',true)",[order]);await own("move_order($1,$2,2,'delivered',true)",[order])
 const {page,click,fits,errors}=await enter(people.owner,360);await click('More');await click('Orders');await click('Open order 1001');await click('Return or exchange');await click('Return 1 of Kurta');await click('Wrong size or fit');await fits();await page.getByText('Why?').scrollIntoViewIfNeeded();await shot(page,'returns-1-ask');await click('Save return')
 await click('Approve this return');assert.equal(await page.getByLabel('Amount to refund').inputValue(),'1299');await fits();await page.getByLabel('Amount to refund').scrollIntoViewIfNeeded();await shot(page,'returns-2-approve');await click('Approve return');await click('Picked up');await click('Received');await click('Yes, received');await page.getByText(/^₹1,299 to send back by/).waitFor()
 await click('Back to Orders');await click('Show orders: Returns');await click('Open the return of order 1001');await click('Record the refund');await page.getByLabel('Bank or UPI reference number').fill('UTR12345');await click('Save refund');await page.getByText('₹1,299 sent back').waitFor();await page.getByText('₹1,299 sent back').scrollIntoViewIfNeeded();await fits();await shot(page,'returns-3-done')
 await click('Back to Orders');await click('Back to More');await click('Reports');await page.getByText('Why things came back').waitFor();await page.getByText('Why things came back').scrollIntoViewIfNeeded();await fits();await shot(page,'sales-report')
 assert.equal((await db.query('select stock from public.products where id=$1',[kurta])).rows[0].stock,4);assert.deepEqual(errors,[])
 console.log('PASS returns')
})
