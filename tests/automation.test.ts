import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations,simulatorRound} from '../server/automation.ts'

type Listed={id:string,version:number,published:number,enabled:boolean,changed:boolean,counts:Record<string,number>,recent:{state:string,reason:string|null,log:string[]}[]}
test('automations stay bounded, versioned, in scope and give way to people',async()=>{
 const {db,ids,call,workspace:w}=await demoDatabase()
 const {owner,manager,agent,analyst}=people,denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'}
 const stages=(await call<{stages:{id:string,name:string}[]}>(owner,'crm_config($1)',[w])).stages,stage=(n:string)=>stages.find(s=>s.name===n)!.id
 const thread=(name:string)=>call(owner,`(select thread_id from demo_inbox($1) where lead_name=$2)`,[w,name])
 const lead=(name:string)=>call(owner,'(select id from leads where name=$1)',[name])
 const say=async(name:string,body:string,kind='text')=>{
   await db.query('select crm_fake.ingest(h.phone,$2,h.contact,$3,$4,now()) from crm_fake.threads h where h.id=$1',[await thread(name),randomUUID(),kind,body])
   for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}
 }
 const bot=async(name:string)=>(await db.query<{body:string,state:string}>('select body,state from crm_fake.outbound_intents where thread_id=$1 and run_id is not null order by created_at',[await thread(name)])).rows
 const save=async(graph:object,who=owner,id=randomUUID(),expected:number|null=null)=>{await call(who,'save_workflow($1,$2,$3,$4,$5)',[w,id,expected,'Welcome',JSON.stringify(graph)]);return id}
 const list=(who=owner)=>call<Listed[]>(who,'list_workflows($1)',[w]),get=async(id:string)=>(await list()).find(f=>f.id===id)!
 const publish=async(id:string,who=owner)=>call(who,'publish_workflow($1,$2,$3)',[w,id,(await get(id)).version])
 const turn=async(id:string,on:boolean)=>call(owner,'switch_workflow($1,$2,$3,$4)',[w,id,(await get(id)).version,on])
 const simulate=(graph:object,answers:string[]=[],hour=11,tags:string[]=[])=>call<{end:string,trace:{type:string,text:string|null}[]}>(owner,'simulate_workflow($1,$2,$3,$4,$5,$6)',[w,JSON.stringify(graph),stage('New'),tags,hour,answers])
 const welcome={trigger:{type:'inbound',keyword:''},steps:[
   {id:'hours',type:'condition',test:'hours',value:'0-24',yes:'next',no:'human'},
   {id:'ask',type:'ask',text:'Hello {{name}}, what do you need?',options:[{label:'Fees',go:'fees'},{label:'Talk to us',go:'human'}]},
   {id:'fees',type:'message',text:'Fees start at 1 lakh.'},{id:'tag',type:'tag',tag:'Fees'},{id:'move',type:'stage',stage:stage('Contacted')},
   {id:'task',type:'task',title:'Share the brochure',days:1},{id:'stop',type:'condition',test:'tag',value:'fees',yes:'end',no:'next'},{id:'human',type:'handoff'}]}
 try{
 // Only marketers, and only graphs that move forward.
 for(const who of [agent,analyst]){await assert.rejects(save(welcome,who),denied);await assert.rejects(list(who),denied)}
 const one=(step:object,extra:object[]=[])=>({trigger:{type:'inbound'},steps:[{id:'a',...step},...extra]})
 for(const bad of [{},{trigger:{type:'inbound'},steps:[]},one({type:'code',run:'x'}),one({type:'message',text:'{{phone}}'}),one({type:'wait',minutes:0}),one({type:'wait',minutes:99999}),
   one({type:'stage',stage:randomUUID()}),one({type:'ask',text:'?',options:[{label:'A',go:'a'}]}),one({type:'ask',text:'?',options:[{label:'A',go:'zz'}]}),one({type:'message',text:'x'},[{id:'a',type:'handoff'}]),
   {trigger:{type:'inbound'},steps:Array.from({length:31},(_,i)=>({id:'s'+i,type:'handoff'}))},{trigger:{type:'stage'},steps:welcome.steps}])await assert.rejects(save(bad),invalid)

 // The simulator shows the path and changes nothing.
 assert.equal((await simulate(welcome)).end,'asking')
 const path=await simulate(welcome,['fees'],11,['fees'])
 assert.deepEqual(path.trace.map(t=>t.type),['condition','ask','answer','message','tag','stage','task','condition']);assert.equal(path.end,'done')
 assert.match(path.trace[1].text!,/Hello Mira, what do you need\?\n1\. Fees\n2\. Talk to us/)
 assert.equal((await simulate(welcome,['huh','what'])).end,'handed_off')
 assert.equal((await db.query<{n:number}>('select count(*)::int n from crm_fake.runs')).rows[0].n,0)

 // Nothing runs before publishing, and earlier messages are not replayed.
 const id=await save(welcome)
 await say('Mira Example','Hi');assert.deepEqual((await runAutomations(db)).events,{})
 await publish(id);assert.deepEqual((await runAutomations(db)).events,{})
 await say('Mira Example','Hello')
 assert.deepEqual(await runAutomations(db),{events:{started:1},advanced:1});await runAutomations(db)
 assert.equal((await bot('Mira Example')).length,1)
 // Editing the draft does not affect a run already in progress.
 await save({...welcome,steps:[{id:'x',type:'message',text:'New version'}]},owner,id,(await get(id)).version)
 assert.equal((await get(id)).changed,true)
 await say('Mira Example','1');await runAutomations(db)
 assert.deepEqual((await bot('Mira Example')).map(m=>m.body.split('\n')[0]),['Hello Mira Example, what do you need?','Fees start at 1 lakh.'])
 const after=await call<{stage:string,tags:string[],tasks:{title:string}[]}>(agent,'lead_detail($1,$2)',[w,await lead('Mira Example')])
 assert.equal(after.stage,'Contacted');assert.deepEqual(after.tags,['fees']);assert.deepEqual(after.tasks.map(t=>t.title),['Share the brochure'])
 assert.deepEqual((await get(id)).counts,{done:1})
 // Generated IDs must pass the validation used by the app.
 const made=await db.query<{id:string}>('select id from crm_fake.outbound_intents where run_id is not null union all select id from public.tasks')
 assert.equal(made.rows.length,3);for(const row of made.rows)assert.match(row.id,/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
 // The general welcome runs once a day for each conversation.
 await say('Mira Example','Thanks');assert.deepEqual((await runAutomations(db)).events,{ignored:1})

 // Two unclear answers hand over to a person and create a task.
 await say('Arjun Example','Hey');await runAutomations(db)
 await say('Arjun Example','banana');await runAutomations(db);await say('Arjun Example','mango');await runAutomations(db)
 assert.equal((await get(id)).counts.handed_off,1)
 const tasks=await call<{tasks:{title:string}[]}>(agent,'lead_detail($1,$2)',[w,await lead('Arjun Example')])
 assert.deepEqual(tasks.tasks.map(t=>t.title),['Reply to this customer'])
 await say('Arjun Example','Hello again');assert.deepEqual((await runAutomations(db)).events,{human:1})

 // A person's reply stops the bot, including its message still waiting to go.
 await say('Sana Example','Hi');await runAutomations(db)
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,await thread('Sana Example'),randomUUID(),'I will help you'])
 assert.deepEqual((await get(id)).recent[0],{...(await get(id)).recent[0],state:'stopped',reason:'human_replied'})
 await simulatorRound(db);assert.deepEqual((await bot('Sana Example')).map(m=>m.state),['cancelled'])
 await say('Sana Example','2');assert.deepEqual((await runAutomations(db)).events,{human:1})

 // Stage triggers, waits and pausing. Automation changes never trigger automations.
 await turn(id,false);await assert.rejects(turn(id,false),stale)
 const follow=await save({trigger:{type:'stage',stage:stage('Qualified')},steps:[{id:'w',type:'wait',minutes:60},{id:'s',type:'stage',stage:stage('Closed')}]},manager)
 await publish(follow,manager)
 const loop=await save({trigger:{type:'stage',stage:stage('Closed')},steps:[{id:'s',type:'stage',stage:stage('Qualified')}]});await publish(loop)
 const riya=await lead('Riya Example'),move=async(to:string)=>call(agent,'move_lead($1,$2,(select version from leads where id=$2),$3)',[w,riya,to])
 await move('Qualified');await runAutomations(db);assert.deepEqual((await get(follow)).counts,{waiting:1})
 assert.equal((await runAutomations(db)).advanced,0)
 await turn(follow,false);await db.exec("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'")
 assert.equal((await runAutomations(db)).advanced,0);await turn(follow,true)
 await runAutomations(db);assert.deepEqual((await get(follow)).counts,{done:1})
 assert.equal(await call(owner,'(select stage from leads where id=$1)',[riya]),'Closed');await runAutomations(db)
 assert.deepEqual((await get(loop)).counts,{})
 // Managers see their own automations only, and lose effect with their access.
 assert.deepEqual((await list(manager)).map(f=>f.id),[follow]);await assert.rejects(publish(loop,manager),denied)
 await move('Qualified');await runAutomations(db)
 await call(owner,'set_access($1,$2,$3,$4)',[w,ids[manager],'manager','south'])
 await db.exec("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'");await runAutomations(db)
 assert.equal((await get(follow)).recent[0].reason,'access_changed')

 // STOP ends the run, closed windows are explained, and the daily limit is respected.
 await turn(loop,false);await turn(follow,false)
 const keyword=await save({trigger:{type:'inbound',keyword:'fee'},steps:[{id:'a',type:'ask',text:'Which course?',options:[{label:'BBA',go:'next'}]},{id:'b',type:'message',text:'Thanks'}]});await publish(keyword)
 await db.exec("update crm_fake.threads set human_at=null")
 await say('Mira Example','fee please');await runAutomations(db);await say('Mira Example','STOP','opt_out')
 await db.exec("update crm_fake.runs set run_at=now()-interval '1 minute' where state='asking'");await runAutomations(db)
 assert.equal((await get(keyword)).recent[0].state,'stopped')
 await say('Riya Example','nothing relevant');assert.deepEqual((await runAutomations(db)).events,{ignored:1})
 await db.exec("insert into crm_fake.capacity_policy values('automation',clock_timestamp(),0,0)")
 await say('Riya Example','fee?');assert.deepEqual((await runAutomations(db)).events,{limit:1})
 assert.equal((await get(keyword)).recent[0].reason,'limit')
 await assert.rejects(db.exec("update public.workflow_versions set graph='{}'"),denied)
 }finally{await db.close()}
})
