import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The owner makes a code, and the discount of an order comes from it.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo;await call(people.owner,'save_sections($1,$2,$3)',[w,(await call(people.owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'offers',shown:true}])]);await call(people.owner,"save_product($1,$2,null,'Kurta',null,'',129900,null,null,null,true,null,false)",[w,crypto.randomUUID()])
 const {page,click,fits,errors}=await enter(people.owner,360),box=n=>page.getByLabel(n,{exact:true});await click('More');await click('Offers');await click('New offer');await box('Offer name').fill('Diwali sale');await page.getByRole('switch',{name:'Coupon code'}).click()
 await box('Code').fill('diwali10');await box('How many percent').fill('10');await box('Highest discount (optional)').fill('100');await box('Smallest order (optional)').fill('2000');await fits();await shot(page,'coupon-1-offer');await click('Save offer');await page.getByText('DIWALI10: 10% off, up to ₹100 · on orders from ₹2,000',{exact:true}).waitFor()
 await click('Back to More');await click('Orders');await click('New order');await click('Order for Mira Example');await click('Add Kurta');await click('Use code DIWALI10');await page.getByText('This code needs an order of ₹2,000 or more.',{exact:true}).waitFor();assert.ok(await page.getByRole('button',{name:'Add order',exact:true}).isDisabled())
 await box('How many Kurta').fill('2');await page.getByText('₹2,498',{exact:true}).waitFor();await fits();await shot(page,'coupon-2-order');await click('Add order');await page.getByText('Discount with DIWALI10',{exact:true}).waitFor();assert.deepEqual((await db.query("select discount::int,total::int from public.orders where coupon='DIWALI10'")).rows,[{discount:10000,total:249800}]);assert.deepEqual(errors,[])
 console.log('PASS coupon codes')
})
