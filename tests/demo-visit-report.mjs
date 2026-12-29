import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

// One person came and booked, another came only. The report says so on a phone and to an agent on a computer.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db,ids}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),project=randomUUID()
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'properties',shown:true},{key:'visits',shown:true}])])
 await call(people.owner,"save_project($1,$2,null,'Green Park Phase 1',null,null,null,null,null)",[w,project]);await call(people.owner,"add_units($1,$2,'A',1,1,'[{\"type\":\"2 BHK\",\"price\":100}]',0)",[w,project])
 for(const [n,name] of ['Mira Example','Arjun Example'].entries()){
  const lead=(await db.query('select id from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0].id,id=randomUUID()
  await call(people.owner,"book_visit($1,$2,$3,$4,'x',$5,date_trunc('hour',now())+make_interval(days=>1,hours=>$6),60,'')",[w,id,lead,project,ids[people.agent],n*2]);await db.query("update crm_fake.visits set starts=starts-interval '3 days',ends=ends-interval '3 days' where id=$1",[id]);await call(people.owner,"end_visit($1,$2,0,'done')",[w,id])
  if(!n)await call(people.owner,"mark_unit($1,$2,0,'booked',$3,null)",[w,(await call(people.owner,'get_project($1,$2)',[w,project])).units[0].id,lead])
 }
 const {page,click,fits}=await enter(people.owner,360);await click('More');await click('Reports')
 const line=page.getByText('1 of 2 people booked after their visit · 50%',{exact:true});await line.waitFor();await line.scrollIntoViewIfNeeded();await page.getByText('By team member',{exact:true}).waitFor();await fits();await shot(page,'visit-report')
 const agent=await enter(people.agent,1280);await agent.click('More');await agent.click('Reports');await agent.page.getByText('Site visits to bookings',{exact:true}).waitFor();await agent.fits()
 console.log('PASS visits to bookings')
})
