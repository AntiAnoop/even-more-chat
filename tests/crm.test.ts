import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

type Config={version:number,stages:{id:string,name:string,outcome:string}[],fields:{id:string,label:string,kind:string}[]}
type Detail={version:number,stage:string,name:string,phone:string|null,tags:string[],details:Record<string,unknown>,tasks:{id:string,title:string,done_at:string|null,version:number}[],activity:{kind:string,body:string,mine:boolean}[]}
test('pipelines, fields, notes and tasks stay in scope and keep data',async()=>{
 const {db,ids,call,as,workspace:w}=await demoDatabase()
 const denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'}
 const {owner,manager,agent,analyst}=people
 const config=()=>call<Config>(agent,'crm_config($1)',[w])
 const detail=(who:string,lead:string)=>call<Detail|null>(who,'lead_detail($1,$2)',[w,lead])
 const find=(who:string,search='',stage:string|null=null)=>as(ids[who],async tx=>(await tx.query<{id:string,name:string}>('select * from find_leads($1,$2,$3,0)',[w,search,stage])).rows)
 try{
 // A second agent on another team, and a separate tenant.
 const other='other@demo.test',outsider='outsider@demo.test'
 for(const email of [other,outsider]){ids[email]=randomUUID();await db.query('insert into auth.users values($1,$2,now())',[ids[email],email])}
 const code=await call(owner,'invite_agent($1,$2)',[w,other]);await call(other,'join_workspace($1)',[code])
 await call(owner,'set_access($1,$2,$3,$4)',[w,ids[other],'agent','south'])
 const wB=await call(outsider,"create_workspace('Separate tenant')")

 // Agents capture for themselves, managers for their team, analysts never.
 const lead=randomUUID()
 const capture=(who:string,id:string,assignee:string|null,name='Asha Example')=>call(who,'capture_lead($1,$2,$3,$4,$5,$6)',[w,id,name,'+919800000001','Walk-in',assignee])
 await capture(agent,lead,ids[other])
 assert.equal((await find(agent,'asha')).length,1);assert.equal((await find(other,'asha')).length,0)
 await capture(agent,lead,null)
 assert.equal((await find(owner,'asha')).length,1)
 await assert.rejects(capture(agent,lead,null,'Someone else'),invalid)
 await assert.rejects(capture(manager,randomUUID(),ids[other]),denied)
 await assert.rejects(capture(manager,randomUUID(),null),denied)
 await assert.rejects(capture(analyst,randomUUID(),ids[agent]),denied)
 await assert.rejects(capture(outsider,randomUUID(),null),denied)
 await capture(owner,randomUUID(),null,'Unassigned Example')
 assert.equal((await find(manager,'unassigned')).length,0)

 // Only owners configure. Stale versions are refused.
 let c=await config()
 assert.deepEqual(c.stages.map(s=>s.name),['New','Contacted','Qualified','Closed'])
 const pipeline=(who:string,version:number,stages:unknown[],replacement:string|null=null)=>call(who,'save_pipeline($1,$2,$3,$4)',[w,version,JSON.stringify(stages),replacement])
 await assert.rejects(pipeline(manager,c.version,c.stages),denied)
 const renamed=c.stages.map(s=>s.name==='New'?{...s,name:'Inquiry'}:s)
 await pipeline(owner,c.version,renamed)
 assert.equal((await detail(agent,lead))?.stage,'Inquiry')
 await assert.rejects(pipeline(owner,c.version,renamed),stale)
 c=await config()
 // A stage holding leads needs an explicit replacement, and a failed save changes nothing.
 const next=[...c.stages.slice(1),{name:'Lost',outcome:'lost'}]
 await assert.rejects(pipeline(owner,c.version,next),{code:'23503'})
 assert.deepEqual(await config(),c)
 await assert.rejects(pipeline(owner,c.version,next,'Inquiry'),invalid)
 await assert.rejects(pipeline(owner,c.version,[]),invalid)
 await pipeline(owner,c.version,next,'Contacted')
 let d=(await detail(agent,lead))!
 assert.equal(d.stage,'Contacted')
 await assert.rejects(call(agent,'move_lead($1,$2,$3,$4)',[w,lead,d.version,'Inquiry']),invalid)
 await call(agent,'move_lead($1,$2,$3,$4)',[w,lead,d.version,'Lost'])
 assert.equal((await find(agent,'',"Lost")).length,1)
 // New leads take the first stage.
 const second=randomUUID();await capture(agent,second,null,'Second Example')
 assert.equal((await detail(agent,second))?.stage,'Contacted')

 // Custom fields are typed on the server.
 const fields=async(list:unknown[])=>call(owner,'save_fields($1,$2,$3)',[w,(await config()).version,JSON.stringify(list)])
 await assert.rejects(fields([{label:'Course',kind:'select',options:[]}]),{code:'23514'})
 await fields([{label:'Course',kind:'select',options:['BBA','MBA']},{label:'Score',kind:'number'},{label:'Visit',kind:'date'},{label:'Site',kind:'link'}])
 c=await config()
 const [course,score,visit,site]=c.fields.map(f=>f.id)
 const update=async(details:object,who=agent,version?:number,phone='+919800000001')=>call(who,'update_lead($1,$2,$3,$4,$5,$6,$7,$8)',
   [w,lead,version??(await detail(agent,lead))!.version,'Asha Example',phone,'Walk-in',['Hot',' hot ','Campus'],JSON.stringify(details)])
 for(const bad of [{[course]:'PhD'},{[score]:'12'},{[visit]:'2026-02-31'},{[site]:'javascript:alert(1)'},{[randomUUID()]:'x'}])await assert.rejects(update(bad),invalid)
 await assert.rejects(update({},agent,undefined,'98000'),{code:'23514'})
 await update({[course]:'MBA',[score]:82,[visit]:'2027-01-15',[site]:'https://example.com'})
 d=(await detail(agent,lead))!
 assert.deepEqual(d.tags,['campus','hot']);assert.equal(d.details[course],'MBA')
 await assert.rejects(update({},agent,d.version-1),stale)
 for(const who of [analyst,other,outsider])await assert.rejects(update({},who),denied)
 // Removing a field keeps its values, and adding it again brings them back.
 await fields(c.fields.filter(f=>f.id!==course))
 await assert.rejects(update({[course]:'BBA'}),invalid)
 await update({[score]:90})
 await fields([...(await config()).fields,{label:'Course',kind:'select',options:['BBA','MBA']}])
 d=(await detail(agent,lead))!
 assert.equal(d.details[course],'MBA');assert.equal(d.details[score],90)

 // Notes and tasks are created once per request.
 const note=randomUUID(),task=randomUUID(),due=new Date(Date.now()+86400000)
 const addNote=(who:string,body='Prefers evening calls',id=note)=>call(who,'add_note($1,$2,$3,$4)',[w,lead,id,body])
 const addTask=(who:string,id=task,when=due)=>call(who,'add_task($1,$2,$3,$4,$5)',[w,lead,id,'Call back',when])
 await addNote(agent);await addNote(agent);await assert.rejects(addNote(agent,'Changed'),invalid)
 await addTask(agent);await addTask(agent)
 await assert.rejects(addTask(agent,randomUUID(),new Date(0)),invalid)
 for(const who of [analyst,other,outsider]){await assert.rejects(addNote(who,'x',randomUUID()),denied);await assert.rejects(addTask(who,randomUUID()),denied)}
 d=(await detail(manager,lead))!
 assert.equal(d.activity.filter(a=>a.kind==='note').length,1);assert.equal(d.tasks.length,1);assert.ok(d.activity.every(a=>!a.mine||a.kind==='stage'))
 const tasks=(who:string)=>as(ids[who],async tx=>(await tx.query('select * from open_tasks($1)',[w])).rows.length)
 assert.deepEqual([await tasks(agent),await tasks(analyst),await tasks(other),await tasks(outsider)],[1,1,0,0])
 await assert.rejects(call(analyst,'finish_task($1,$2,0,true)',[w,task]),denied)
 await call(agent,'finish_task($1,$2,0,true)',[w,task])
 await assert.rejects(call(agent,'finish_task($1,$2,0,true)',[w,task]),stale)
 assert.equal(await tasks(agent),0)

 // Other teams and tenants see nothing. Clients cannot write to the tables.
 for(const who of [other,outsider]){
   assert.equal(await detail(who,lead),null)
   assert.equal(await call(who,'(select count(*)::int from lead_activity where lead_id=$1)',[lead]),0)
 }
 await assert.rejects(call(outsider,'crm_config($1)',[w]),denied)
 await assert.rejects(call(owner,'crm_config($1)',[wB]),denied)
 for(const table of ['tasks','lead_activity','pipeline_stages','lead_fields'])await assert.rejects(as(ids[owner],tx=>tx.query('delete from public.'+table)),denied)
 await assert.rejects(call(owner,'require_lead_editor($1,$2)',[w,lead]),denied)

 // Access follows the lead when it is transferred.
 d=(await detail(owner,lead))!
 await call(owner,'assign_lead($1,$2,$3,$4)',[w,lead,d.version,ids[other]])
 assert.equal(await detail(agent,lead),null);assert.equal((await detail(other,lead))?.activity[0].kind,'assignment')
 }finally{await db.close()}
})
