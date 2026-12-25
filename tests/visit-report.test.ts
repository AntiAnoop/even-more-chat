import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'

const {owner,agent}=people
type Group={name:string,came:number,booked:number}[]
type Report={came:number,booked:number,missed:number,places:Group,hosts:Group,sources:Group}
test('people who came are counted once, and only a later booking in that project counts',async()=>{
 const {db,call,workspace:w,ids}=await demoDatabase()
 try{
  await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'properties',shown:true},{key:'visits',shown:true}])])
  const one=async(sql:string,args:unknown[]=[])=>(await db.query<{v:string}>(sql,args)).rows[0].v,who=(name:string)=>one('select id v from public.leads where tenant_id=$1 and name=$2',[w,name])
  const projects:string[]=[],flats:string[][]=[];for(const name of ['Green Park','Hill View']){const id=randomUUID();projects.push(id);await call(owner,'save_project($1,$2,null,$3,null,null,null,null,null)',[w,id,name]);await call(owner,"add_units($1,$2,'A',1,3,'[{\"type\":\"2 BHK\",\"price\":100}]',0)",[w,id]);flats.push((await call<{units:{id:string}[]}>(owner,'get_project($1,$2)',[w,id])).units.map(u=>u.id))}
  const visit=async(lead:string,project:string|null,ago:number,state:string)=>{const id=randomUUID();await call(owner,"book_visit($1,$2,$3,$4,'Our office',$5,date_trunc('hour',now())+make_interval(days=>1,hours=>$6),60,'')",[w,id,lead,project,ids[agent],Math.round(ago*7)%20])
   await db.query("delete from crm_fake.visit_times where visit_id=$1",[id]);await db.query("update crm_fake.visits set starts=date_trunc('hour',now())-make_interval(days=>$2),ends=date_trunc('hour',now())-make_interval(days=>$2)+interval '1 hour' where id=$1",[id,ago]);if(state!=='planned')await call(owner,'end_visit($1,$2,0,$3)',[w,id,state]);return id}
  const book=(unit:string,lead:string,version=0)=>call(owner,"mark_unit($1,$2,$3,'booked',$4,null)",[w,unit,version,lead]),report=(days=30,person=owner)=>call<Report>(person,'visit_report($1,$2)',[w,days])
  assert.deepEqual(await report(),{came:0,booked:0,missed:0,places:[],hosts:[],sources:[]})
  const mira=await who('Mira Example'),arjun=await who('Arjun Example'),sana=await who('Sana Example'),riya=await who('Riya Example')
  // Mira came twice and booked there. Arjun booked in the other project. Sana had booked before she came. Riya did not come.
  await visit(mira,projects[0],3,'done');await visit(mira,projects[0],2,'done');await book(flats[0][0],mira)
  await visit(arjun,projects[0],4,'done');await book(flats[1][0],arjun)
  await book(flats[0][1],sana);await db.query("update crm_fake.item_claims set created_at=now()-interval '20 days' where lead_id=$1",[sana]);await visit(sana,projects[0],5,'done')
  await visit(riya,projects[0],1,'missed');await visit(riya,projects[1],6,'planned');await visit(sana,null,45,'done')
  const r=await report();assert.deepEqual([r.came,r.booked,r.missed],[3,1,1]);assert.deepEqual(r.places,[{name:'Green Park',came:3,booked:1}]);assert.deepEqual(r.hosts,[{name:agent,came:3,booked:1}]);assert.equal(r.sources.reduce((n,s)=>n+s.came,0),3)
  // Sana booked 20 days ago: before her last visit, but after the one 45 days ago.
  assert.equal((await report(90)).places.find(p=>p.name==='Our office')!.booked,1)
  // A visit without a project counts any later booking. A booking that was given up does not count.
  await visit(arjun,null,5,'done');assert.deepEqual((await report()).places.find(p=>p.name==='Our office'),{name:'Our office',came:1,booked:1})
  await db.query('update crm_fake.item_claims set ended_at=now() where lead_id=$1',[arjun]);assert.equal((await report()).booked,1)
  // Others see only their own leads, and no numbers for teammates.
  const mine=await report(30,agent);assert.ok(mine.came<=3);assert.deepEqual(mine.hosts,[]);await assert.rejects(report(30,applicants.sunrise),{code:'42501'});await assert.rejects(report(5),{code:'22023'})
 }finally{await db.close()}
})
test('a visit marked done moves the enquiry for a flat in that project, and no other',async()=>{
 const {db,call,workspace:w,ids}=await demoDatabase()
 try{
  await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'properties',shown:true},{key:'visits',shown:true}])])
  const lead=(await db.query<{id:string}>("select id from public.leads where name='Mira Example'")).rows[0].id,deals:string[]=[],projects:string[]=[]
  for(const name of ['Green Park','Hill View']){const id=randomUUID(),deal=randomUUID();projects.push(id);deals.push(deal);await call(owner,'save_project($1,$2,null,$3,null,null,null,null,null)',[w,id,name]);await call(owner,"add_units($1,$2,'A',1,1,'[{\"type\":\"2 BHK\",\"price\":100}]',0)",[w,id]);const unit=(await call<{units:{id:string}[]}>(owner,'get_project($1,$2)',[w,id])).units[0].id;await call(owner,"advance_booking($1,$2,$3,$4,null,'enquiry',0)",[w,lead,deal,unit])}
  const id=randomUUID();await call(owner,"book_visit($1,$2,$3,$4,'x',$5,date_trunc('hour',now())+interval '1 day',60,'')",[w,id,lead,projects[0],ids[agent]]);await db.query("update crm_fake.visits set starts=starts-interval '2 days',ends=ends-interval '2 days' where id=$1",[id]);await call(owner,"end_visit($1,$2,0,'done')",[w,id])
  const steps=(await db.query<{id:string,step:string}>("select id,step from public.deals where kind='booking'")).rows;assert.equal(steps.find(d=>d.id===deals[0])!.step,'visited');assert.equal(steps.find(d=>d.id===deals[1])!.step,'enquiry')
  assert.equal((await db.query("select 1 from public.lead_activity where body like 'Booking visited: %'")).rows.length,1)
 }finally{await db.close()}
})
