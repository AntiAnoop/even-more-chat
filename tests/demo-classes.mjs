import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// A gym adds a class, books a seat, sends it, marks who came and closes one day.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]);await db.query("update public.tenants set category='salon' where id=$1",[w]);await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'memberships',shown:true}])])
 const s=await enter(people.owner,360),{page,click,fits}=s,see=t=>page.getByText(t,{exact:true}).first().waitFor(),fill=(name,text)=>page.getByLabel(name,{exact:true}).fill(text)
 await click('More');await click('Memberships');await click('Show: Classes');await see('No classes yet');await click('New class');await fill('Class name','Morning yoga');await fill('Teacher or trainer (optional)','Asha');for(const d of ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])await click(d);await fill('Seats','1');await fits();await shot(page,'classes-1-new');await click('Save class')
 await see('Booked: 0 of 1');await click('Book a seat in Morning yoga');await click('Choose lead Mira Example');await see('Class is full');await see('No running membership');await click('Send the seat to Mira Example');await see('Told');await fits();await page.getByText('Morning yoga',{exact:true}).scrollIntoViewIfNeeded();await shot(page,'classes-2-day')
 assert.match((await db.query('select body from crm_fake.outbound_intents order by created_at desc limit 1')).rows[0].body,/^Your seat: Morning yoga\n/);await click('Mira Example came to class');await see('Came to class')
 await click('Edit class Morning yoga');await click('Delete class');await click('Yes, delete it');await see('People are booked in this class. Free their seats or tell them first.');await click('Close')
 await click('No class this day');await click('Yes, no class');await see('These people are still booked. Tell them there is no class.');await click('Tell Mira Example there is no class');await see('Told');await fits();await shot(page,'classes-3-off');await click('Class takes place');await click('Free the seat of Mira Example');await see('Booked: 0 of 1')
 assert.deepEqual(s.errors.filter(e=>!/40[0-9]/.test(e)),[]);const a=await enter(people.agent,360);await a.click('More');await a.click('Memberships');await a.click('Show: Classes');await a.page.getByText('Booked: 0 of 1',{exact:true}).waitFor();assert.equal(await a.page.getByRole('button',{name:'New class'}).count(),0);await a.fits()
 console.log('PASS a class with seats')
})
