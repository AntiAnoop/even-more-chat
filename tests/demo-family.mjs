import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The student writes, the parent pays. The owner adds the parent once and chooses who gets what.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,db,workspace:w}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),course=crypto.randomUUID(),mira=(await db.query("select id from public.leads where name='Mira Example'")).rows[0].id
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['courses','applications','payments'].map(key=>({key,shown:true})))])
 await call(people.owner,"save_course($1,$2,null,'BBA',10000000,'{}')",[w,course]);await call(people.owner,"save_application($1,$2,null,$3,$4,null,'Mira Example','Meera Example','+919811100077')",[w,crypto.randomUUID(),mira,course])
 const {page,click,fits,errors}=await enter(people.owner,360);await click('More');await click('Applications');await click('Student and parent: Mira Example');assert.equal(await page.getByLabel('Their phone',{exact:true}).inputValue(),'+919811100077');await fits();await shot(page,'family-1-add')
 await click('Add this person');await page.getByText('Also linked: Meera Example',{exact:true}).waitFor();await click('Student and parent: Mira Example');await page.getByText(/^Meera Example has not agreed to messages yet/).waitFor();await fits();await shot(page,'family-2-choose')
 await click('Fees go to: Meera Example');await page.getByText('Also linked: Meera Example · gets fees',{exact:true}).waitFor()
 await click('Back to More');await click('Leads');await click('Open lead Meera Example');await page.getByText('Also linked: Meera Example · gets fees',{exact:true}).waitFor();await fits();assert.deepEqual(errors,[])
 console.log('PASS student and parent')
})
