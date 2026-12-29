import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'

const {owner,manager,agent,analyst}=people
type Group={name:string,came:number|null,applied:number,enrolled:number}[]
type Report={came:number,applied:number,seat:number,enrolled:number,courses:Group,sources:Group,people:Group}
test('each person counts once, from the enquiry to the seat they still have',async()=>{
 const {db,call,workspace:w,ids}=await demoDatabase()
 try{
  await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true}])])
  const report=(days=30,who=owner)=>call<Report>(who,'admission_report($1,$2)',[w,days])
  await db.query("update public.leads set created_at=now()-interval '200 days' where tenant_id=$1",[w]);assert.deepEqual(await report(),{came:0,applied:0,seat:0,enrolled:0,courses:[],sources:[],people:[]})
  const course=async(name:string)=>{const id=randomUUID();await db.query("insert into crm_fake.items(tenant_id,id,kind,name,created_by) values($1,$2,'course',$3,$4)",[w,id,name,ids[owner]]);return id},bba=await course('BBA'),mba=await course('MBA')
  const lead=async(source:string|null,ago:number,assigned:string|null=null)=>{const id=randomUUID();await call(owner,'capture_lead($1,$2,$3,null,$4,$5)',[w,id,'New person',source,assigned]);await db.query('update public.leads set created_at=now()-make_interval(days=>$2) where id=$1',[id,ago]);return id}
  const apply=(who:string,item:string,student:string,state:string)=>db.query("insert into crm_fake.applications(tenant_id,id,lead_id,course_id,student,state,created_by) values($1,$2,$3,$4,$5,$6,$7)",[w,randomUUID(),who,item,student,state,ids[owner]])
  const a=await lead('Website',1,ids[agent]),b=await lead('Website',2,ids[agent]),c=await lead(null,3);await lead('Walk-in',4);const old=await lead('Website',60)
  // A parent with two children is one person. Someone who gave the seat up has none.
  await apply(a,bba,'Asha','enrolled');await apply(a,bba,'Kabir','offered');await apply(a,mba,'Asha','refused');await apply(b,bba,'Ravi','withdrawn');await apply(c,mba,'Tara','offered');await apply(old,mba,'Old','enrolled')
  const r=await report();assert.deepEqual([r.came,r.applied,r.seat,r.enrolled],[4,3,2,1])
  assert.deepEqual(r.courses,[{name:'BBA',came:null,applied:2,enrolled:1},{name:'MBA',came:null,applied:2,enrolled:0}])
  assert.deepEqual(r.sources,[{name:'Website',came:2,applied:2,enrolled:1},{name:'Not set',came:1,applied:1,enrolled:0},{name:'Walk-in',came:1,applied:0,enrolled:0}])
  assert.deepEqual(r.people.sort((x,y)=>y.enrolled-x.enrolled),[{name:agent,came:2,applied:2,enrolled:1},{name:'Nobody yet',came:2,applied:1,enrolled:0}])
  assert.deepEqual([(await report(90)).came,(await report(90)).enrolled],[5,2])
  // Others see only the leads they may open, and agents and analysts no numbers for teammates.
  const mine=await report(30,agent);assert.deepEqual([mine.came,mine.enrolled,mine.people],[2,1,[]]);assert.deepEqual((await report(30,analyst)).people,[]);assert.ok((await report(30,manager)).came<=4)
  await assert.rejects(report(30,applicants.sunrise),{code:'42501'});await assert.rejects(report(5),{code:'22023'})
 }finally{await db.close()}
})
