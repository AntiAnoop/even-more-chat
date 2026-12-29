import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db,ids}=demo
 const {version}=await call(people.owner,'workspace_setup($1)',[w])
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
 const id=randomUUID(),lead=(await db.query("select id from public.leads where name='Mira Example'")).rows[0].id
 await call(people.owner,"book_visit($1,$2,$3,null,'Green Park Homes',$4,date_trunc('hour',now())+interval '3 days',60,'Meet at the main gate')",[w,id,lead,ids[people.agent]])
 await db.query("update crm_fake.visits set starts=date_trunc('hour',now())-interval '2 hours',ends=date_trunc('hour',now())-interval '1 hour' where id=$1",[id])
 for(const [who,width,editor] of [[people.owner,360,true],[people.manager,1280,true],[people.agent,360,false],[people.analyst,1280,false]]){
   const {page,click,fits}=await enter(who,width)
   await click('More')
   if(who===people.analyst){
     await page.getByRole('button',{name:'Reports',exact:true}).waitFor()
     assert.equal(await page.getByRole('button',{name:'Site visits',exact:true}).count(),0)
     await click('Leads');await click('Open lead Mira Example')
     await page.getByText('Green Park Homes',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Mark missed'}).count(),0)
     assert.equal(await page.getByRole('button',{name:'Book a visit',exact:true}).count(),0)
     continue
   }
   await click('Site visits');await click('Next week');await click('Previous week');await click('Mine');await click('Everyone')
   if(who===people.owner){
     await page.getByText('Green Park Homes',{exact:true}).waitFor()
     await fits();await shot(page,'visit-calendar')
     await click('Mark visited')
     await page.getByRole('button',{name:'Mark visited',exact:true}).waitFor({state:'detached'})
     assert.equal((await db.query('select state from crm_fake.visits where id=$1',[id])).rows[0].state,'done')
   }
   await page.emulateMedia({colorScheme:'dark'});await fits()
   assert.equal(await page.getByRole('button',{name:'Visiting hours',exact:true}).count(),editor?1:0)
   if(editor){
     await click('Visiting hours')
     const hours=page.getByLabel('Reminder hours before visit')
     await hours.fill('0');assert.ok(await page.getByRole('button',{name:'Save visiting hours'}).isDisabled())
     await hours.fill('3');await fits();await shot(page,'visit-hours-'+width);await click('Save visiting hours')
     await page.getByRole('button',{name:'Visiting hours',exact:true}).waitFor()
     assert.equal((await call(who,'visit_setup($1)',[w])).remind_hours,3)
   }
 }
})
