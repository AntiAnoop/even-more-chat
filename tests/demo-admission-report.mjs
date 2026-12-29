import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'

// One student enrolled, one applied, the others only asked. The report says so on a phone and to an agent on a computer.
await withDemo(async({demo,people,enter,shot})=>{
 const {call,workspace:w,db,ids}=demo,{version}=await call(people.owner,'workspace_setup($1)',[w]),course=randomUUID()
 await call(people.owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true}])])
 await db.query("insert into crm_fake.items(tenant_id,id,kind,name,created_by) values($1,$2,'course','BBA',$3)",[w,course,ids[people.owner]])
 for(const [name,state] of [['Mira Example','enrolled'],['Arjun Example','applied']])await db.query("insert into crm_fake.applications(tenant_id,id,lead_id,course_id,student,state,created_by) select $1,$2,id,$3,name,$4,$5 from public.leads where tenant_id=$1 and name=$6",[w,randomUUID(),course,state,ids[people.owner],name])
 const {page,click,fits}=await enter(people.owner,360);await click('More');await click('Reports')
 const line=page.getByText('2 applied, 1 admitted · 50%',{exact:true});await line.waitFor();await line.scrollIntoViewIfNeeded();await page.getByText('By team member',{exact:true}).waitFor();await fits();await shot(page,'admission-report')
 const agent=await enter(people.agent,1280);await agent.click('More');await agent.click('Reports');await agent.page.getByText('Enquiry to admission',{exact:true}).waitFor();await agent.fits()
 console.log('PASS enquiry to admission')
})
