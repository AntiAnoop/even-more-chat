import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// A boutique adds sizes and colours once, and an order takes the right one.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo,kurta=crypto.randomUUID(),stock=async name=>(await db.query('select stock from public.products where name=$1',[name])).rows[0]?.stock
 await call(people.owner,"save_product($1,$2,null,'Kurta',null,'',129900,null,null,null,true,null,false)",[w,kurta])
 const {page,click,fits,errors}=await enter(people.owner,360);await click('More');await click('Products');await click('Edit Kurta');await click('Add sizes and colours')
 await page.getByLabel('Sizes',{exact:true}).fill('S, M');await page.getByLabel('Colours',{exact:true}).fill('Red, Blue');await click('Add to the list');await page.getByLabel('In stock: S, Red',{exact:true}).fill('4');await page.getByLabel('In stock: M, Blue',{exact:true}).fill('2');await page.getByLabel('Own price: M, Blue',{exact:true}).fill('1499');await click('Remove S, Blue')
 await fits();await shot(page,'choices-1-list');await click('Save sizes and colours');await page.getByText('₹1,299 · 3 choices',{exact:true}).waitFor();assert.equal(await stock('Kurta (M, Blue)'),2)
 await click('Back to More');await click('Orders');await click('New order');await click('Order for Mira Example');await click('Add Kurta');await page.getByText('Which Kurta?',{exact:true}).waitFor();await page.getByText('Only 2 left',{exact:true}).waitFor();await fits();await shot(page,'choices-2-pick')
 await click('Add Kurta (M, Blue)');await page.getByLabel('How many Kurta (M, Blue)').fill('2');await click('Add order');await click('Confirm order');await page.getByRole('button',{name:'Mark as packed'}).waitFor();assert.equal(await stock('Kurta (M, Blue)'),0);assert.equal(await stock('Kurta (S, Red)'),4);assert.deepEqual(errors,[])
 console.log('PASS sizes and colours')
})
