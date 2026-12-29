import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,operatorDemo,people,applicants} from '../server/demo.ts'
import {dispatchReplies} from '../server/fake-provider.ts'
import {dispatchCampaigns} from '../server/campaigns.ts'
import {runAutomations,simulatorRound,tidy} from '../server/automation.ts'

type Item={id:string,name:string,state:string,version:number,closed:boolean,members:number,leads:number,messages:number,held:number,stuck:number}
type Queue={places:number,items:Item[],recent:{name:string,decision:string,reason:string|null,mine:boolean}[]}
const {owner,manager,agent,analyst,operator}=people,denied={code:'42501'},stale={code:'P0001'},invalid={code:'22023'},paused={code:'RS001'}
async function setup(){
 const demo=await demoDatabase(),{db,ids,call,as}=demo,waiting=await operatorDemo(demo)
 // Sessions pass two-step verification unless a test says otherwise.
 await db.exec("create or replace function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal',coalesce(nullif(current_setting('app.aal',true),''),'aal2'))$$")
 const queue=(who=operator)=>call<Queue>(who,'operator_queue()')
 const decide=(w:string,decision:string|null,reason:string|null,expected:number|null,who=operator)=>call(who,'decide_workspace($1,$2,$3,$4)',[w,decision,reason,expected])
 // Uses the version the queue shows now.
 const now=async(w:string,decision:string,reason:string|null=null)=>decide(w,decision,reason,(await queue()).items.find(i=>i.id===w)!.version)
 const state=async(w:string)=>(await db.query<{activation:string}>('select activation from public.tenants where id=$1',[w])).rows[0].activation
 const second=async()=>{const id=randomUUID();await db.query("insert into auth.users values($1,'second@demo.test',now())",[id]);await db.query('insert into crm_fake.operators(user_id) values($1)',[id]);ids['second@demo.test']=id;return 'second@demo.test'}
 const count=async(sql:string,args:unknown[]=[])=>(await db.query<{n:number}>('select count(*)::int n from '+sql,args)).rows[0].n
 return {...demo,as,waiting,queue,decide,now,state,second,count}
}
test('only an operator with a confirmed e-mail and two-step verification can decide',async()=>{
 const {db,ids,as,waiting:[w],queue,decide,state,call}=await setup()
 try{
 for(const who of [owner,manager,agent,analyst,applicants.sunrise]){
   assert.equal(await call(who,'is_operator()'),false);await assert.rejects(queue(who),denied);await assert.rejects(decide(w,'approve',null,1,who),denied)
 }
 // The list itself is out of reach for every signed-in user, and for the operator.
 for(const who of [owner,operator])for(const sql of ['select * from crm_fake.operators','insert into crm_fake.operators(user_id) values(auth.uid())','delete from crm_fake.operators','select * from crm_fake.operator_log','select crm_fake.places_left()'])await assert.rejects(as(ids[who],tx=>tx.query(sql)),denied)
 for(const sql of ["update public.tenants set activation='approved'","update public.tenants set review=9"])await assert.rejects(as(ids[operator],tx=>tx.query(sql)),denied)
 await db.exec('set role anon')
 for(const f of ['is_operator()','operator_queue()',`decide_workspace('${w}','approve',null,1)`,`workspace_review('${w}')`])await assert.rejects(db.query('select public.'+f),denied)
 await db.exec('reset role')
 for(const level of ['aal1','other']){
   await db.query("select set_config('app.aal',$1,false)",[level])
   assert.equal(await call(operator,'is_operator()'),false);assert.equal(await call(operator,'owner_step_up()'),true)
   await assert.rejects(queue(),denied);await assert.rejects(decide(w,'approve',null,1),denied)
 }
 assert.equal(await call(agent,'owner_step_up()'),false)
 await db.exec("select set_config('app.aal','',false)");assert.equal(await call(operator,'is_operator()'),true)
 await db.query('update auth.users set email_confirmed_at=null where id=$1',[ids[operator]])
 await assert.rejects(queue(),denied);await assert.rejects(decide(w,'approve',null,1),denied)
 await db.query('update auth.users set email_confirmed_at=now() where id=$1',[ids[operator]]);await queue()
 await db.query('delete from crm_fake.operators');await assert.rejects(queue(),denied);assert.equal(await state(w),'requested')
 }finally{await db.close()}
})
test('approve, decline, ask again, pause and lift, each recorded once',async()=>{
 const {db,call,waiting:[w,other],queue,decide,now,state,second,count,workspace}=await setup()
 const mine=applicants.sunrise,review=(who=mine)=>call<{state:string,reason:string|null}>(who,'workspace_review($1)',[w]),ask=(who=mine)=>call(who,'request_activation($1)',[w])
 try{
 const first=await queue();assert.equal(first.places,5);assert.deepEqual(first.items.map(i=>[i.name,i.state,i.version,i.members,i.leads]),[['Sunrise Tuition','requested',1,1,2],['Lotus Dental','requested',1,1,0]])
 await ask();assert.equal((await queue()).items[0].version,1)
 for(const [d,r,v] of [['decline',null,1],['decline','  ',1],['decline','x'.repeat(301),1],['decline','a\nb',1],['delete',null,1],[null,null,1],['approve',null,null]] as const)await assert.rejects(decide(w,d,r,v),invalid)
 for(const [d,v] of [['restrict',1],['lift',1],['approve',0],['approve',2]] as const)await assert.rejects(decide(w,d,'Reason',v),stale)
 await assert.rejects(decide(randomUUID(),'approve',null,1),denied)
 // A workspace that never asked cannot be approved.
 await assert.rejects(decide(workspace,'approve',null,0),stale)
 const two=await second()
 await decide(w,'decline',' Tell us what you teach ',1);await decide(w,'decline','Tell us what you teach',1)
 await assert.rejects(decide(w,'decline','Tell us what you teach',1,two),stale);await assert.rejects(decide(w,'approve',null,1),stale)
 assert.deepEqual(await review(),{state:'declined',reason:'Tell us what you teach'});assert.ok(!(await queue()).items.some(i=>i.id===w))
 for(const who of [owner,agent,operator])await assert.rejects(review(who),denied)
 for(const who of [owner,operator])await assert.rejects(ask(who),denied)
 await ask();assert.deepEqual(await review(),{state:'requested',reason:null})
 await now(w,'approve');assert.equal(await state(w),'approved');assert.equal((await queue()).places,4);await assert.rejects(ask(),stale)
 await now(w,'restrict','Complaints');assert.deepEqual(await review(),{state:'restricted',reason:'Complaints'});assert.equal((await queue()).places,4);await assert.rejects(ask(),stale)
 await now(w,'lift');assert.deepEqual(await review(),{state:'approved',reason:null})
 const {recent}=await queue(two);assert.deepEqual(recent.map(r=>[r.decision,r.reason,r.mine]),[['lift',null,false],['restrict','Complaints',false],['approve',null,false],['decline','Tell us what you teach',false]])
 assert.deepEqual((await db.query<{event:string}>("select event from public.access_history where tenant_id=$1 and event not like 'access%' order by occurred_at",[w])).rows.map(r=>r.event),
  ['review requested','approval declined: Tell us what you teach','review requested','workspace approved','sending paused by operator: Complaints','sending allowed again by operator'])
 await assert.rejects(db.exec("update crm_fake.operator_log set reason='x'"),denied);await assert.rejects(db.exec('delete from crm_fake.operator_log'),denied)
 // Approval alone connects nothing.
 assert.equal(await count('crm_fake.numbers where tenant_id=$1',[w]),0);assert.equal(await state(other),'requested')
 }finally{await db.close()}
})
test('five places, one decision at a time, and closing works in every state',async()=>{
 const {db,ids,as,call,waiting:[w,other],queue,decide,now,state,count}=await setup()
 try{
 const more:string[]=[]
 for(let i=0;i<4;i++){const id=await call(owner,'create_workspace($1)',['School '+i]);await call(owner,'request_activation($1)',[id]);more.push(id)}
 for(const id of more)await now(id,'approve')
 await now(more[0],'restrict','Checking');assert.equal((await queue()).places,1)
 // The count is read under a lock that both operators need.
 await as(ids[operator],async tx=>{await tx.query('select decide_workspace($1,$2,null,1)',[w,'approve'])
   await tx.exec('reset role');assert.equal((await tx.query("select 1 from pg_locks where locktype='advisory' and classid=7035 and granted")).rows.length,1)})
 await assert.rejects(now(other,'approve'),{code:'RS002'});assert.equal(await state(other),'requested');assert.equal((await queue()).places,0)
 // A paused workspace keeps its place, so lifting never needs a new one.
 await now(more[0],'lift');await now(more[0],'restrict','Again');await call(owner,"close_workspace($1,'School 0')",[more[0]]);assert.equal((await queue()).places,0)
 assert.equal((await queue()).items.find(i=>i.id===more[0])!.closed,true);await call(owner,'reopen_workspace($1)',[more[0]]);assert.equal(await state(more[0]),'restricted')
 // A closed workspace is not approved. Deleting a closed one frees its place and its decisions.
 await call(applicants.lotus,"close_workspace($1,'Lotus Dental')",[other])
 await call(owner,"close_workspace($1,'School 1')",[more[1]]);await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[more[1]])
 assert.equal((await tidy(db as never)).deleted,more[1]);assert.equal((await queue()).places,1);assert.equal(await count('crm_fake.operator_log where tenant_id=$1',[more[1]]),0)
 await assert.rejects(now(other,'approve'),{code:'55000'});await decide(other,'decline','Closed',1);assert.equal(await state(other),'declined')
 }finally{await db.close()}
})
test('a pause stops every outgoing message, keeps the rest working, and lifting sends nothing old',async()=>{
 const {db,call,queue,now,state,count,workspace:w}=await setup()
 const thread=(name:string)=>call<string>(owner,'(select thread_id from demo_inbox($1) where lead_name=$2)',[w,name])
 const reply=(t:string,text:string,id=randomUUID())=>call(agent,'demo_reply($1,$2,$3,$4)',[w,t,id,text])
 const hear=async(t:string,kind:string,body:string)=>{await db.query('select crm_fake.ingest(phone,gen_random_uuid(),contact,$2,$3,now()) from crm_fake.threads where id=$1',[t,kind,body]);await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()')}
 const left=()=>count("crm_fake.outbound_intents where state in ('sending','sent')").then(async n=>n+await count("crm_fake.recipients where attempt is not null"))
 try{
 await call(owner,'request_activation($1)',[w]);await now(w,'approve')
 const mira=await thread('Mira Example'),arjun=await thread('Arjun Example'),sana=await thread('Sana Example')
 const lead=await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,randomUUID(),'Nila Example','+919800000001']);await call(owner,'record_consent($1,$2,$3,true,$4)',[w,lead,randomUUID(),'Signed form'])
 const template=randomUUID();await call(owner,"save_template($1,$2,null,'offer','en','marketing','Hello','{}')",[w,template]);await call(owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 const campaign=async(when:string|null,go=true)=>{const id=randomUUID();await call(owner,"save_campaign($1,$2,null,'Offer',$3,null,null,'{}')",[w,id,template])
   if(go){const seen=await call<{digest:string}>(owner,'preview_campaign($1,$2)',[w,id]);await call(owner,'confirm_campaign($1,$2,0,$3,$4)',[w,id,seen.digest,when])}return id}
 const later=await campaign(null),draft=await campaign(null,false),drafted=await call<{digest:string}>(owner,'preview_campaign($1,$2)',[w,draft])
 const flow=randomUUID(),graph=(m:string)=>JSON.stringify({trigger:{type:'inbound'},steps:[{id:'w',type:'wait',minutes:1},{id:'a',type:'message',text:m}]})
 await call(owner,"save_workflow($1,$2,null,'Flow',$3)",[w,flow,graph('Bot hello')]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await hear(sana,'text','Fees?');await runAutomations(db as never);await runAutomations(db as never);assert.equal(await count("crm_fake.runs where state='waiting'"),1)
 await hear(arjun,'text','Visit?')
 await reply(mira,'/timeout');await dispatchReplies(db as never)
 const old=randomUUID();assert.equal(await reply(mira,'Old reply',old),'queued')
 const seen=(await queue()).items.find(i=>i.id===w)!;assert.deepEqual([seen.held,seen.stuck,seen.members,seen.leads],[1,0,4,6])
 const before=await left()
 await now(w,'restrict','Too many complaints')
 // Everything waiting is stopped at once, and its share of the daily limit comes back.
 assert.equal((await db.query<{state:string}>('select state from crm_fake.outbound_intents where id=$1',[old])).rows[0].state,'cancelled')
 assert.equal(await count("crm_fake.reservations where state='reserved'"),0);assert.equal(await count("public.campaigns where state='paused'"),1);assert.equal(await count('public.workflows where enabled'),0)
 assert.equal(await count("crm_fake.runs where state in ('ready','waiting','asking')"),0);assert.equal(await count('crm_fake.automation_events where done_at is null'),0)
 // People, campaigns and automations are all refused.
 assert.equal(await reply(arjun,'New reply'),'blocked');await assert.rejects(campaign(null,false),paused)
 const versions=async()=>({c:(await db.query<{version:number}>('select version from public.campaigns where id=$1',[later])).rows[0].version,f:(await db.query<{version:number}>('select version from public.workflows')).rows[0].version})
 const v=await versions()
 await assert.rejects(call(owner,'confirm_campaign($1,$2,0,$3,null)',[w,draft,drafted.digest]),paused);await assert.rejects(call(owner,"control_campaign($1,$2,$3,'resume')",[w,later,v.c]),paused)
 await assert.rejects(call(owner,'publish_workflow($1,$2,$3)',[w,flow,v.f]),paused);await assert.rejects(call(owner,'switch_workflow($1,$2,$3,true)',[w,flow,v.f]),paused)
 // Even a reply that reached the queue some other way is cancelled when it would be sent.
 await db.exec('alter table crm_fake.outbound_intents disable trigger unrestricted_only')
 const slipped=randomUUID();await db.query("select crm_fake.reserve($1,'outbound',$2,1)",[w,slipped]);await db.query("insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body) values($1,$2,$3,'Slipped')",[w,slipped,arjun])
 await db.exec('alter table crm_fake.outbound_intents enable trigger unrestricted_only')
 await simulatorRound(db as never);assert.equal((await db.query<{state:string}>('select state from crm_fake.outbound_intents where id=$1',[slipped])).rows[0].state,'cancelled')
 await assert.rejects(db.query("insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body) values($1,gen_random_uuid(),$2,'x')",[w,arjun]),paused)
 for(let i=0;i<3;i++)await simulatorRound(db as never);assert.equal(await left(),before)
 // Reading, notes, exports, incoming messages, STOP and drafts still work.
 assert.ok((await call<{items:unknown[]}>(agent,'demo_thread($1,$2)',[w,mira])).items.length)
 const note=await call<string>(owner,"(select id from leads where name='Mira Example')");await call(agent,'add_note($1,$2,$3,$4)',[w,note,randomUUID(),'Called'])
 assert.equal((await call<unknown[]>(owner,'export_workspace($1,null)',[w])).length,6);await call(owner,'export_lead($1,$2)',[w,note])
 await hear(arjun,'text','Hello again');await hear(sana,'opt_out','STOP');assert.equal((await call<{reply:string}>(agent,'demo_thread($1,$2)',[w,sana])).reply,'opted_out')
 await call(owner,"save_workflow($1,$2,$3,'Flow',$4)",[w,flow,v.f,graph('Changed')])
 // Lifting sends nothing by itself. Campaigns and automations wait for the owner.
 await now(w,'lift');assert.equal(await state(w),'approved');for(let i=0;i<3;i++)await simulatorRound(db as never)
 assert.equal(await left(),before);assert.equal(await count("crm_fake.runs where state in ('ready','waiting','asking')"),0)
 assert.equal(await reply(arjun,'After the pause'),'queued');await simulatorRound(db as never);assert.equal(await left(),before+1)
 await call(owner,"control_campaign($1,$2,$3,'resume')",[w,later,(await versions()).c]);assert.equal((await dispatchCampaigns(db as never)).sent,1)
 // Closing works while paused, and is still paused after reopening.
 await now(w,'restrict','Again');await call(owner,"close_workspace($1,'Demo Academy')",[w]);await call(owner,'reopen_workspace($1)',[w]);assert.equal(await reply(arjun,'Later'),'blocked')
 }finally{await db.close()}
})
test('an operator cannot reach anything inside a workspace',async()=>{
 const {db,ids,as,call,queue,now,workspace:w}=await setup()
 try{
 await call(owner,'request_activation($1)',[w]);await now(w,'approve')
 // Names and counts only: nothing the customer, the team or their messages would recognise.
 const text=JSON.stringify(await queue());for(const secret of ['Mira','Tara','BBA','@demo.test','+91',...Object.values(ids).filter(id=>id!==ids[operator])])assert.ok(!text.includes(secret),secret)
 const {rows}=await db.query<{name:string,args:string[],types:string[]}>(`select p.proname as name,coalesce(p.proargnames[1:p.pronargs],'{}') args,array(select format_type(t,null) from unnest(p.proargtypes) with ordinality u(t,n) order by n) types
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'execute')`)
 // lower_limit is the operator's own tool and returns nothing. The recovery ones and delete_my_account touch only the caller's own account. The three that create or start make a new workspace of the caller's own.
 const open=['is_operator','owner_step_up','verified_member','operator_queue','decide_workspace','lower_limit','create_workspace','start_workspace','start_business','create_recovery_codes','recovery_codes_left','delete_my_account']
 let checked=0
 for(const f of rows.filter(r=>!open.includes(r.name))){
   const values=f.types.map((t,i)=>f.args[i]==='workspace'||f.args[i]==='w'?w:t==='uuid'?randomUUID():null)
   const sql=`select * from public.${f.name}(${f.types.map((t,i)=>`$${i+1}::${t}`).join(',')})`
   const result=await as(ids[operator],tx=>tx.query<Record<string,unknown>>(sql,values)).then(r=>r.rows,(e:{code:string})=>e.code)
   // Refused, or empty. api_* functions answer with an error for an unknown key.
   const nothing=Array.isArray(result)?result.every(r=>Object.values(r).every(v=>v===null||v===false||v==='unknown'||JSON.stringify(v)==='{"error":"invalid_key"}'||JSON.stringify(v)==='[]')):result==='42501'
   assert.ok(nothing,f.name+' '+JSON.stringify(result));checked++
 }
 assert.ok(checked>50,String(checked))
 const tables=await db.query<{t:string}>("select format('%I.%I',schemaname,tablename) t from pg_tables where schemaname in ('public','crm_fake')")
 for(const {t} of tables.rows){const seen=await as(ids[operator],tx=>tx.query('select 1 from '+t)).then(r=>r.rows.length,(e:{code:string})=>e.code);assert.ok(seen===0||seen==='42501',t+' '+seen)}
 }finally{await db.close()}
})
test('many requests never hide a workspace that may need a pause',async()=>{
 const {db,call,queue,now,workspace:w}=await setup()
 try{
 await call(owner,'request_activation($1)',[w]);await now(w,'approve')
 await db.exec("insert into public.tenants(id,name,activation,requested_at) select gen_random_uuid(),'Request '||n,'requested',now()-interval '1 day' from generate_series(1,120) n")
 const q=await queue() as {items:{id:string,state:string}[]};assert.ok(q.items.some(i=>i.id===w));assert.equal(q.items.filter(i=>i.state==='requested').length,100)
 }finally{await db.close()}
})
