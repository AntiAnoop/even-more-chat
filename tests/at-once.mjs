import test,{before,after,describe} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import pg from 'pg'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'
import {answerQuestions} from '../server/assistant.ts'

// Many people and workers at the same moment, on a real PostgreSQL server. The embedded database used by
// the other tests handles one request at a time, so it cannot show races or deadlocks.
// Only a server on this computer is accepted. Every test works in its own throw-away database.
const url=new URL(process.env.AT_ONCE_URL??'postgres://postgres:postgres@127.0.0.1:54322/postgres')
if(url.hostname!=='127.0.0.1')throw Error('Only a database on this computer')
const {owner,manager,agent,analyst}=people,second='agent2@demo.test'
const names=[],base='at_once_'+randomUUID().slice(0,8)
let ids,w,admin
const place=name=>{const u=new URL(url);u.pathname='/'+name;return u.href}
function connect(name,max=24){
 const pool=new pg.Pool({connectionString:place(name),max});pool.on('error',()=>{});pool.on('connect',c=>c.on('error',()=>{}))
 const query=async(sql,args)=>{const {rows}=await pool.query(sql,args);return {rows}}
 const transaction=async work=>{
  const c=await pool.connect();let broken
  try{await c.query('begin');const r=await work({query:(sql,args)=>c.query(sql,args),exec:sql=>c.query(sql)});await c.query('commit');return r}
  catch(e){await c.query('rollback').catch(x=>{broken=x});throw e}finally{c.release(broken)}
 }
 const call=(who,sql,args=[])=>transaction(async tx=>{
  await tx.query("select set_config('app.uid',$1,true)",[ids[who]]);await tx.exec('set local role authenticated')
  return (await tx.query('select '+sql+' v',args)).rows[0]?.v
 })
 const one=async(sql,args)=>(await query(sql,args)).rows[0]?.v
 return {pool,query,exec:sql=>pool.query(sql),transaction,call,one,close:()=>pool.end()}
}
before(async()=>{
 admin=new pg.Client({connectionString:url.href});await admin.connect()
 for(const role of ['authenticated','anon'])if(!(await admin.query('select from pg_roles where rolname=$1',[role])).rowCount)await admin.query('create role '+role)
 await admin.query('create database '+base);names.push(base)
 const db=connect(base,4),exec=db.exec
 db.exec=sql=>exec(sql.replace('create role authenticated;create role anon;',''))
 const d=await demoDatabase(db);ids=d.ids;w=d.workspace
 ids[second]=randomUUID();await db.query('insert into auth.users values($1,$2,now())',[ids[second],second])
 await db.call(second,'join_workspace($1)',[await db.call(owner,'invite_agent($1,$2)',[w,second])])
 await db.call(owner,"set_access($1,$2,'agent','north')",[w,ids[second]])
 await db.query("insert into crm_fake.capacity_policy values('outbound',now(),100000,50000),('automation',now(),100000,50000)")
 await db.call(owner,'set_pick_up($1,true)',[w]);await db.close()
})
after(async()=>{for(const name of names.reverse())await admin?.query(`drop database if exists ${name} with (force)`);await admin?.end()})
let turn=Promise.resolve()
// A copy of the prepared database. Copies are made one after another, the tests then run side by side.
async function fresh(t,max){
 const name=base+'_'+names.length;names.push(name)
 await (turn=turn.then(()=>admin.query(`create database ${name} template ${base}`)))
 const db=connect(name,max);t.after(()=>db.close());return db
}
const together=async(n,work)=>(await Promise.allSettled(Array.from({length:n},(_,i)=>work(i)))).map(r=>r.status==='fulfilled'?{v:r.value}:{code:r.reason.code??r.reason.message,why:r.reason.message})
const wins=list=>list.filter(r=>!r.code).length
const lead=async(db,name,phone=null,who=null)=>{const id=randomUUID();await db.call(owner,'capture_lead($1,$2,$3,$4,null,$5)',[w,id,name,phone,who&&ids[who]]);return id}
const line=db=>db.one('select phone v from crm_fake.numbers where tenant_id=$1',[w])
// Limits and messages must add up, whatever happened before.
async function sound(db){
 assert.deepEqual((await db.query(`select q.resource,q.reserved,q.committed,s.held,s.used from crm_fake.quota_windows q cross join lateral (select coalesce(sum(r.units) filter(where r.state in ('reserved','unknown')),0) held,
  coalesce(sum(r.units) filter(where r.state='settled'),0) used from crm_fake.reservations r where (q.tenant_id is null or r.tenant_id=q.tenant_id) and r.resource=q.resource and r.period=q.period) s where q.reserved<>s.held or q.committed<>s.used`)).rows,[],'limits add up')
 assert.deepEqual((await db.query(`select o.id,o.state,r.state held from crm_fake.outbound_intents o left join crm_fake.reservations r on r.tenant_id=o.tenant_id and r.event_id=o.id and r.resource='outbound'
  where r.state is distinct from case o.state when 'queued' then 'reserved' when 'sending' then 'reserved' when 'sent' then 'settled' when 'cancelled' then 'released' else 'unknown' end`)).rows,[],'every message has its place in the limit')
 assert.deepEqual((await db.query("select thread_id from crm_fake.runs where state in ('ready','waiting','asking') and thread_id is not null group by tenant_id,thread_id having count(*)>1")).rows,[],'one automation per chat')
}
// Counts how often each message was really allowed to leave.
const watched=db=>{const sent=new Map();return {sent,db:{...db,query:async(sql,args)=>{
 const r=await db.query(sql,args);if(/begin_(attempt|recipient)/.test(sql)&&r.rows[0]?.token)sent.set(args[1],(sent.get(args[1])??0)+1);return r}}}}

test('two agents reach for the same chat and one gets it',{concurrency:true},async t=>{
 const db=await fresh(t),phone=await line(db)
 for(let i=0;i<25;i++){
  const id=await lead(db,'Free '+i),chat=randomUUID()
  await db.query('insert into crm_fake.threads(id,tenant_id,phone,contact,last_inbound,lead_id) values($1,$2,$3,$4,now(),$5)',[chat,w,phone,randomUUID(),id])
  const r=await together(12,n=>db.call(n%2?agent:second,'pick_up_chat($1,$2)',[w,chat]))
  assert.deepEqual(r.filter(x=>x.code),[]);const holder=await db.one('select assigned v from public.leads where id=$1',[id])
  r.forEach((x,n)=>assert.equal(x.v,ids[n%2?agent:second]===holder?'yours':'taken'))
 }
})
test('two people save the same lead and neither overwrites the other unseen',async t=>{
 const db=await fresh(t)
 for(let i=0;i<15;i++){
  const id=await lead(db,'Shared '+i,null,agent),v=await db.one('select version v from public.leads where id=$1',[id])
  const r=await together(12,n=>n%3===0?db.call(owner,'move_lead($1,$2,$3,$4)',[w,id,v,'Qualified']):n%3===1?db.call(agent,"update_lead($1,$2,$3,$4,null,null,'{}','{}')",[w,id,v,'Name '+n]):db.call(owner,'assign_lead($1,$2,$3,$4)',[w,id,v,ids[second]]))
  assert.equal(wins(r),1,JSON.stringify(r));assert.ok(r.filter(x=>x.code).every(x=>['refresh_required'].includes(x.why)||x.code==='42501'),JSON.stringify(r))
  assert.equal(await db.one('select version v from public.leads where id=$1',[id]),v+1)
 }
})
test('pressing a button many times does it once',async t=>{
 const db=await fresh(t),mira=(await db.query("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where l.name='Mira Example'")).rows[0]
 const count=(sql,args)=>db.one('select count(*)::int v from '+sql,args),ok=r=>assert.deepEqual([...new Set(r.map(x=>x.why).filter(Boolean))],[])
 const reply=randomUUID(),note=randomUUID(),task=randomUUID(),made=randomUUID(),batch=randomUUID(),before=await count('public.leads')
 ok(await together(20,()=>db.call(agent,"demo_reply($1,$2,$3,'Once only')",[w,mira.id,reply])));assert.equal(await count('crm_fake.outbound_intents where id=$1',[reply]),1)
 ok(await together(20,()=>db.call(agent,"add_note($1,$2,$3,'Once')",[w,mira.lead_id,note])));assert.equal(await count('public.lead_activity where id=$1',[note]),1)
 ok(await together(20,()=>db.call(agent,"add_task($1,$2,$3,'Call',now()+interval '1 day')",[w,mira.lead_id,task])));assert.equal(await count('public.tasks where id=$1',[task]),1)
 ok(await together(20,()=>db.call(owner,"capture_lead($1,$2,'One','+919800011111',null,null)",[w,made])));assert.equal(await count('public.leads'),before+1)
 ok(await together(10,()=>db.call(owner,'import_leads($1,$2,$3,null,true)',[w,batch,JSON.stringify([{name:'A',phone:'+919800022221'},{name:'B',phone:'+919800022222'}])])));assert.equal(await count('public.leads'),before+3)
 const key=(await db.call(owner,"create_api_key($1,'Site',array['leads:write'],30)",[w])),secret=typeof key==='string'?key:key.key??key.secret
 ok(await together(20,()=>db.one("select public.api_add_lead($1,'order-1','Api','+919800033333','Site') v",[secret])));assert.equal(await count("public.leads where phone='+919800033333'"),1)
 ok(await together(20,n=>db.one("select public.api_add_lead($1,$2,'Api','+919800044444','Site') v",[secret,'ref-'+n])));assert.equal(await count("public.leads where phone='+919800044444'"),1)
 const guest='guest@demo.test',person=randomUUID();ids[guest]=person;await db.query('insert into auth.users values($1,$2,now())',[person,guest])
 const code=await db.call(owner,'invite_agent($1,$2)',[w,guest]);assert.equal(wins(await together(12,()=>db.call(guest,'join_workspace($1)',[code]))),1);assert.equal(await count('public.memberships where user_id=$1',[person]),1)
 await sound(db)
})
test('several workers share the queue and handle each message once',async t=>{
 const db=await fresh(t),phone=await line(db),before=await db.one('select count(*)::int v from crm_fake.messages'),at=Date.now()-60000,events=Array.from({length:120},()=>[randomUUID(),randomUUID()])
 const results=await together(360,n=>db.one("select crm_fake.ingest($1,$2,$3,'text','Hello',$4) v",[phone,...events[n%120],new Date(at+n%120)]))
 assert.equal(results.filter(r=>r.v==='created').length,120);assert.equal(results.filter(r=>r.v==='duplicate').length,240)
 const seen=[];await Promise.all(Array.from({length:12},async()=>{for(;;){const {rows:[job]}=await db.query('select * from crm_fake.claim_next()');if(!job){if(await db.one('select count(*)::int v from crm_fake.jobs where finished_at is null and failed_at is null'))continue;return}
  seen.push(job.job);assert.equal(await db.one('select crm_fake.finish($1,$2,$3) v',[job.workspace,job.job,job.token]),true)}}))
 assert.equal(seen.length,120);assert.equal(new Set(seen).size,120);assert.equal(await db.one('select count(*)::int v from crm_fake.messages'),before+120)
})
test('campaigns and replies leave once, and nothing leaves after STOP',async t=>{
 const real=await fresh(t),phone=await line(real),people=[]
 for(let i=0;i<60;i++){const id=await lead(real,'Person '+i,'+9198111'+String(10000+i),agent);await real.call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,id,randomUUID()]);people.push(id)}
 const tpl=randomUUID(),camp=randomUUID(),chats=[]
 await real.call(owner,"save_template($1,$2,null,'offer','en','marketing','Hello','{}')",[w,tpl]);await real.call(owner,'submit_template($1,$2,0)',[w,tpl]);await real.query('select crm_fake.review_templates()')
 await real.call(owner,"save_campaign($1,$2,null,'Offer',$3,null,null,'{}')",[w,camp,tpl]);const p=await real.call(owner,'preview_campaign($1,$2)',[w,camp]);assert.equal(p.ready,60)
 assert.ok(wins(await together(10,()=>real.call(owner,'confirm_campaign($1,$2,$3,$4,null)',[w,camp,p.version,p.digest])))>=1);assert.equal(await real.one('select count(*)::int v from crm_fake.recipients'),60)
 for(let i=0;i<40;i++){const chat=randomUUID(),contact=randomUUID();await real.query('insert into crm_fake.threads(id,tenant_id,phone,contact,last_inbound,lead_id) values($1,$2,$3,$4,now(),$5)',[chat,w,phone,contact,people[i]]);chats.push({chat,contact,lead:people[i]})
  await real.call(agent,'demo_reply($1,$2,$3,$4)',[w,chat,randomUUID(),i%7?'Reply':'/timeout'])}
 const {db,sent}=watched(real),stopped=chats.filter((_,i)=>i%4===0),when=new Map()
 // Ten STOP messages arrive while four workers are sending.
 await Promise.all([...Array.from({length:4},async()=>{for(let i=0;i<12;i++)await simulatorRound(db)}),
  ...stopped.map(async c=>{assert.equal(await real.one("select crm_fake.ingest($1,$2,$3,'opt_out','STOP',now()) v",[phone,randomUUID(),c.contact]),'created');when.set(c.chat,await real.one('select clock_timestamp() v'))})])
 await simulatorRound(db);assert.ok(sent.size>60);assert.deepEqual([...sent].filter(([,n])=>n!==1),[],'sent twice')
 for(const [chat,at] of when)assert.equal(await real.one('select count(*)::int v from crm_fake.outbound_intents where thread_id=$1 and started_at>$2',[chat,at]),0,'a reply left after STOP')
 for(const c of stopped)assert.equal(await real.one('select count(*)::int v from crm_fake.recipients where lead_id=$1 and started_at>$2',[c.lead,when.get(c.chat)]),0,'a campaign message left after STOP')
 assert.equal(await real.one("select count(*)::int v from crm_fake.outbound_intents where state in ('queued','sending')"),0);await sound(real)
})
test('finishing a send never blocks somebody who changes the same person',async t=>{
 const db=await fresh(t),phone=await line(db),person=await lead(db,'Slow','+919811900001',agent),chat=randomUUID(),tpl=randomUUID(),camp=randomUUID(),message=randomUUID()
 await db.call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,person,randomUUID()]);await db.query('insert into crm_fake.threads(id,tenant_id,phone,contact,last_inbound,lead_id) values($1,$2,$3,$4,now(),$5)',[chat,w,phone,randomUUID(),person])
 await db.call(owner,"save_template($1,$2,null,'offer','en','marketing','Hello','{}')",[w,tpl]);await db.call(owner,'submit_template($1,$2,0)',[w,tpl]);await db.query('select crm_fake.review_templates()')
 await db.call(owner,"save_campaign($1,$2,null,'Offer',$3,null,null,'{}')",[w,camp,tpl]);const p=await db.call(owner,'preview_campaign($1,$2)',[w,camp]);assert.equal(p.ready,1);await db.call(owner,'confirm_campaign($1,$2,$3,$4,null)',[w,camp,p.version,p.digest])
 assert.equal(await db.call(owner,"send_chat_template($1,$2,$3,$4,'{}','Hello')",[w,chat,message,tpl]),'queued')
 const to=await db.one('select id v from crm_fake.recipients where tenant_id=$1',[w]),a=await db.one('select crm_fake.begin_attempt($1,$2) v',[w,message]),b=await db.one('select token v from crm_fake.begin_recipient($1,$2)',[w,to]);assert.ok(a);assert.ok(b)
 for(const [fn,id,token] of [['finish_attempt',message,a],['finish_recipient',to,b]]){
  let done
  // Holds the person, lets the send finish meanwhile, then asks for the shared limit, as erasing and sending do.
  await db.transaction(async tx=>{await tx.query('select from public.leads where id=$1 for update',[person]);done=db.one(`select crm_fake.${fn}($1,$2,$3,'sent') v`,[w,id,token]).catch(e=>e.code);await new Promise(r=>setTimeout(r,400));await tx.query("select pg_advisory_xact_lock(7021,hashtext('outbound'))")})
  assert.equal(await done,'sent',fn)
 }
 await sound(db)
})
// The assistant's settings for a workspace. Answering by itself needs the name typed.
const assistant=async(db,mode)=>db.call(owner,'save_assistant_settings($1,$2,$3,$4,$5)',[w,await db.one('select coalesce((select version from crm_fake.assistant_settings where tenant_id=$1),0) v',[w]),mode,JSON.stringify({person:ids[owner],cap:500,hours:'any',opens:9,closes:18,notice:'A person will reply.'}),'Demo Academy'])
test('a person, a STOP and the switch win over the assistant, and every question is answered once',async t=>{
 const real=await fresh(t,20),phone=await line(real),chats=[]
 await real.call(owner,"save_knowledge($1,gen_random_uuid(),null,'answer','What are the MBA fees?','The MBA fee is 500 rupees.')",[w]);await assistant(real,'answer')
 for(let i=0;i<60;i++){const chat=randomUUID(),contact=randomUUID();await real.query('insert into crm_fake.threads(id,tenant_id,phone,contact,last_inbound,lead_id) values($1,$2,$3,$4,now(),$5)',[chat,w,phone,contact,await lead(real,'Asks '+i,'+9198222'+String(10000+i),agent)]);chats.push({chat,contact})}
 const {db,sent}=watched(real),ended=new Map(),now=()=>real.one('select clock_timestamp() v')
 const ask=c=>real.one("select crm_fake.ingest($1,$2,$3,'text','What are the MBA fees?',clock_timestamp()) v",[phone,randomUUID(),c.contact])
 await Promise.all(chats.map(ask));let stop
 await Promise.all([...Array.from({length:4},async()=>{for(let i=0;i<14;i++)await simulatorRound(db)}),...Array.from({length:2},async()=>{for(let i=0;i<10;i++)await answerQuestions(db)}),
  // A third writes again, a third hears from a person, and some send STOP, all while the workers answer.
  ...chats.map(async(c,i)=>{if(i%3===0)await ask(c);else if(i%3===1){assert.equal(await real.call(agent,'demo_reply($1,$2,$3,$4)',[w,c.chat,randomUUID(),'A person here']),'queued');ended.set(c.chat,await now())}
   else if(i%2){await real.one("select crm_fake.ingest($1,$2,$3,'opt_out','STOP',clock_timestamp()) v",[phone,randomUUID(),c.contact]);ended.set(c.chat,await now())}})])
 for(const c of chats.filter(c=>!ended.has(c.chat)))await ask(c)
 await Promise.all([...Array.from({length:3},async()=>{for(let i=0;i<6;i++)await simulatorRound(db)}),(async()=>{await real.call(owner,'stop_assistant($1)',[w]);stop=await now()})()]);for(let i=0;i<3;i++)await simulatorRound(db)
 const left=(await real.query("select id,thread_id,started_at at from crm_fake.outbound_intents where assistant and state in ('sent','sending','unknown')")).rows;assert.ok(left.length>10,'only '+left.length)
 assert.deepEqual(left.filter(o=>ended.has(o.thread_id)&&o.at>ended.get(o.thread_id)||o.at>stop),[]);assert.deepEqual([...sent].filter(([,n])=>n!==1),[])
 assert.equal(await real.one("select count(*)::int v from crm_fake.outbound_intents where assistant and state='queued'"),0);assert.equal(await real.one("select count(*)::int v from crm_fake.assistant_requests where kind='reply' and state in ('waiting','working')"),0)
 assert.equal(await real.one('select count(*)::int v from (select 1 from crm_fake.assistant_requests where intent is not null group by intent having count(*)>1) x'),0);await sound(real)
})
test('an automation starts once for each event, however many workers look',async t=>{
 const db=await fresh(t),flow=randomUUID(),ready=[]
 await db.call(owner,'save_workflow($1,$2,null,$3,$4)',[w,flow,'Tagged',JSON.stringify({trigger:{type:'tag',tag:'hot'},steps:[{id:'a',type:'tag',tag:'seen'}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await db.call(owner,'switch_workflow($1,$2,$3,true)',[w,flow,await db.one('select version v from public.workflows where id=$1',[flow])]).catch(()=>{})
 for(let i=0;i<30;i++){const id=await lead(db,'Tagged '+i,null,agent);ready.push(id);await db.call(agent,"update_lead($1,$2,(select version from public.leads where id=$2),$3,null,null,array['hot'],'{}')",[w,id,'Tagged '+i])}
 await Promise.all(Array.from({length:6},async()=>{for(let i=0;i<4;i++)await simulatorRound(db)}))
 assert.deepEqual((await db.query('select lead_id from crm_fake.runs where workflow_id=$1 group by lead_id having count(*)<>1',[flow])).rows,[])
 assert.equal(await db.one('select count(distinct lead_id)::int v from crm_fake.runs where workflow_id=$1',[flow]),30);await sound(db)
})
// A form that asks for permission, with a welcome that is on.
async function adForm(db){
 const form=randomUUID(),tpl=randomUUID(),request=randomUUID()
 await db.call(owner,"save_template($1,$2,null,'welcome','en','marketing','Hello','{}')",[w,tpl]);await db.call(owner,'submit_template($1,$2,0)',[w,tpl]);await db.query('select crm_fake.review_templates()')
 await db.call(owner,"save_ad_form($1,$2,'Form',null,true,null,null,$3)",[w,form,JSON.stringify({question:'Offers?',answers:['Yes']})])
 return {start:()=>db.call(owner,"start_ad_welcome($1,$2,$3,0,$4,'{}')",[w,form,request,tpl]),
  arrive:(id,phone,said,ago=0)=>db.one("select crm_fake.receive_ad_lead($1,$2,$3,'Ad Person',$4,clock_timestamp()-make_interval(secs=>$5),'{}',$6) v",[w,form,id,phone,ago,JSON.stringify({'Offers?':said})])}
}
test('one ad form submission counts once, and a decision made at the same moment is never lost',async t=>{
 const db=await fresh(t),ad=await adForm(db),count=(sql,args)=>db.one('select count(*)::int v from '+sql,args)
 assert.deepEqual((await together(12,ad.start)).filter(r=>r.code),[]);assert.equal(await count('public.workflows'),1)
 for(let i=0;i<15;i++){
  const phone='+9198444'+String(10001+i),r=await together(12,()=>ad.arrive('same-'+i,phone,'Yes'))
  assert.deepEqual(r.map(x=>x.v??x.why).sort(),['created',...Array(11).fill('exists')])
  assert.deepEqual([await count('public.leads where phone=$1',[phone]),await count('public.consent_events where phone=$1',[phone])],[1,1])
 }
 await Promise.all(Array.from({length:6},async()=>{for(let i=0;i<4;i++)await simulatorRound(db)}))
 assert.deepEqual((await db.query("select phone,count(*)::int n from crm_fake.outbound_intents where template_id is not null and state='sent' group by phone having count(*)<>1")).rows,[]);assert.equal(await count("crm_fake.outbound_intents where template_id is not null and state='sent'"),15)
 // Two records share a number. A person withdraws on one while a yes from a minute ago arrives for the other.
 for(let i=0;i<25;i++){
  const phone='+9198555'+String(10000+i),first=await lead(db,'Pair A',phone),other=await lead(db,'Pair B',phone)
  const r=await together(6,n=>n===3?db.call(owner,"record_consent($1,$2,$3,false,'By phone')",[w,other,randomUUID()]):ad.arrive(`pair-${i}-${n}`,phone,'Yes',60+n))
  assert.deepEqual(r.filter(x=>x.code),[]);assert.equal(await db.one('select public.consent_state($1,$2) v',[w,first]),'withdrawn')
 }
 await sound(db)
})
test('changes to many leads at once and arrivals for the same people never block each other',async t=>{
 const db=await fresh(t),ad=await adForm(db),phones=Array.from({length:12},(_,i)=>'+9198777'+String(10000+i))
 for(let i=0;i<60;i++)await lead(db,'Many '+i,phones[i%12],i%2?agent:null)
 const stages=async n=>{const now=(await db.query('select p.id,p.name,p.outcome from public.pipeline_stages p where p.tenant_id=$1 order by p.position',[w])).rows,first=now[0];return db.call(owner,'save_pipeline($1,$2,$3,$4)',[w,await db.one('select crm_version v from public.tenants where id=$1',[w]),JSON.stringify([...now.slice(1),{name:'Fresh '+n,outcome:first.outcome}]),now[1].name])}
 for(let i=0;i<20;i++){
  const r=await together(8,n=>n===0?stages(i):n===1?db.call(owner,'set_access($1,$2,$3,$4)',[w,ids[agent],'agent','north']):ad.arrive(`many-${i}-${n}`,phones[(i+n)%12],n%2?'Yes':'No',n))
  assert.deepEqual(r.filter(x=>x.code==='40P01'||x.code&&!['P0001','22023','23503'].includes(x.code)),[])
 }
 await sound(db)
})
test('merging and erasing never lose or revive what others add at that moment',async t=>{
 const db=await fresh(t),lost=[]
 for(let i=0;i<20;i++){
  const phone='+9198222'+String(10000+i),a=await lead(db,'Twin A',phone,agent),b=await lead(db,'Twin B',phone,agent),notes=Array.from({length:8},()=>randomUUID())
  const r=await together(9,n=>n===4?db.call(owner,'merge_leads($1,$2,$3)',[w,a,JSON.stringify({[a]:0,[b]:0})]):db.call(agent,"add_note($1,$2,$3,'Seen')",[w,n%2?a:b,notes[n>4?n-1:n]]))
  assert.equal(r[4].code,undefined,r[4].why)
  for(const [n,x] of r.entries())if(n!==4&&!x.code&&!await db.one('select count(*)::int v from public.lead_activity where id=$1 and lead_id=$2',[notes[n>4?n-1:n],a]))lost.push(n)
  assert.deepEqual([...new Set(r.map(x=>x.code).filter(x=>x&&x!=='42501'))],[],JSON.stringify(r))
  const e=await together(7,n=>n===3?db.call(owner,'erase_lead($1,$2,(select version from public.leads where id=$2))',[w,a]):db.call(agent,"add_note($1,$2,$3,'Late')",[w,a,randomUUID()]))
  assert.deepEqual([...new Set(e.map(x=>x.code).filter(x=>x&&!['42501'].includes(x)))],[],JSON.stringify(e))
  assert.equal(await db.one('select count(*)::int v from public.lead_activity where lead_id=any($1)',[[a,b]]),0,'something stayed after erasing')
 }
 assert.deepEqual(lost,[])
})
test('a coupon is used no more often than allowed, and the last size is sold once',async t=>{
 const db=await fresh(t),buyers=[],id=randomUUID(),version=()=>db.one('select version v from public.products where id=$1',[id]);for(let n=0;n<12;n++)buyers.push(await lead(db,'Coupon '+n,'+9198224000'+(10+n),agent))
 await db.call(owner,'save_sections($1,$2,$3)',[w,(await db.call(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'offers',shown:true}])]);await db.call(owner,"save_product($1,$2,null,'Kurta',null,'',1000,null,null,null,true,null,false)",[w,id])
 for(let i=0;i<5;i++){
  const today=await db.one('select crm_fake.today($1)::text v',[w]),code='CODE'+i,offer=randomUUID();await db.call(owner,"save_offer($1,$2,null,'Sale','',$3,$3,null,$4)",[w,offer,today,JSON.stringify({code,amount:100,uses:3,once:true})])
  await db.call(owner,'save_choices($1,$2,$3,$4)',[w,id,await version(),JSON.stringify([{size:'S'+i,stock:5},{size:'M'+i,stock:50}])]);const [a,b]=(await db.call(owner,'list_choices($1,$2)',[w,id])).map(c=>c.id)
  const order=(n,p,off)=>{const made=randomUUID();return db.call(agent,"save_order($1,$2,$3,null,$4,0,0,'','',$5,$6)",[w,buyers[n],made,JSON.stringify(p.map(product=>({product,quantity:1}))),p.length*1000-off,off?code:null]).then(()=>made)}
  const r=await together(12,n=>order(n,[b],100));assert.equal(wins(r),3);assert.ok(r.filter(x=>x.code).every(x=>x.why==='refresh_required'),JSON.stringify(r));assert.equal(await db.one('select count(*)::int v from public.orders where offer_id=$1',[offer]),3)
  // Everyone confirms the same small stock while the main product gets a new price.
  const made=[];for(let n=0;n<12;n++)made.push(await order(n,n%2?[a,b]:[b,a],0))
  const sold=await together(13,async n=>n<12?db.call(owner,"move_order($1,$2,0,'confirmed',true)",[w,made[n]]):db.call(owner,"save_product($1,$2,$3,'Kurta '||$4,null,$4,1000,null,null,null,true,null,false)",[w,id,await version(),'Round '+i]))
  assert.deepEqual(sold.filter(x=>x.code),[]);assert.equal(sold.slice(0,12).filter(x=>!x.v.length).length,5);assert.equal(await db.one('select stock v from public.products where id=$1',[a]),0)
 }
})
test('the last item is sold once, and an outside shop is heard once',async t=>{
 const db=await fresh(t),buyers=[],kinds={},count=(sql,args)=>db.one('select count(*)::int v from '+sql,args)
 const product=async(code,stock)=>{const id=randomUUID();await db.call(owner,"save_product($1,$2,null,$3,$3,'',1000,null,$4,null,true,null,false)",[w,id,code,stock]);return id}
 // Everyone buys for a different person, because orders of one person already wait for each other.
 for(let n=0;n<12;n++)buyers.push(await lead(db,'Buyer '+n,'+9198223000'+(10+n),agent))
 const order=async(items,n=0)=>{const id=randomUUID();await db.call(agent,"save_order($1,$2,$3,null,$4,0,0,'','',$5)",[w,buyers[n],id,JSON.stringify(items.map(p=>({product:p,quantity:1}))),items.length*1000]);return id}
 const seen=r=>{for(const x of r)if(x.code)kinds[x.code]=(kinds[x.code]??0)+1}
 for(let i=0;i<8;i++){
  // Two products in both orders, so two buyers would wait for each other if they were not locked by ID.
  const a=await product('A'+i,5),b=await product('B'+i,20),orders=[];for(let n=0;n<12;n++)orders.push(await order(n%2?[a,b]:[b,a],n))
  const r=await together(13,n=>n<12?db.call(n%3?agent:owner,"move_order($1,$2,0,'confirmed',true)",[w,orders[n]]):db.call(owner,'import_products($1,$2,$3,true)',[w,randomUUID(),JSON.stringify([{code:'B'+i,name:'B again'},{code:'A'+i,name:'A again'}])]))
  assert.deepEqual(r.filter(x=>x.code),[]);const sold=orders.filter((_,n)=>!r[n].v.length)
  assert.equal(sold.length,5);assert.equal(await db.one('select stock v from public.products where id=$1',[a]),0);assert.equal(await db.one('select stock v from public.products where id=$1',[b]),15)
  // Cancelled by six people at once: the stock comes back once.
  const back=await together(6,()=>db.call(owner,"move_order($1,$2,1,'cancelled',true)",[w,sold[0]]));assert.equal(wins(back),1);assert.ok(back.filter(x=>x.code).every(x=>x.why==='refresh_required'));assert.equal(await db.one('select stock v from public.products where id=$1',[a]),1)
  // Removing a product while it is being ordered and edited.
  const version=await db.one('select version v from public.products where id=$1',[b])
  const change=await together(9,n=>n===4?db.call(owner,'remove_product($1,$2,$3)',[w,b,version]):n%2?order([a,b],n):db.call(agent,"save_order($1,$2,$3,0,$4,0,0,'','',1000)",[w,buyers[n+1],orders[n+1],JSON.stringify([{product:b,quantity:1}])]));seen(change)
 }
 assert.deepEqual(Object.keys(kinds).filter(k=>k!=='P0001'),[],JSON.stringify(kinds));assert.equal(await count('public.products where stock<0'),0)
 assert.equal(await count('(select number from public.orders group by tenant_id,number having count(*)>1) x'),0)
 const same=randomUUID(),p=await product('Same',null);assert.equal(wins(await together(12,()=>db.call(agent,"save_order($1,$2,$3,null,$4,0,0,'','',1000)",[w,buyers[0],same,JSON.stringify([{product:p,quantity:1}])]))),12);assert.equal(await count('public.orders where id=$1',[same]),1)
 // The same cart and order many times, while carts are being raised and the reminder starts.
 const flow=randomUUID(),items=JSON.stringify([{name:'Same',code:'Same',quantity:1,price:1000}]);await db.call(owner,"save_workflow($1,$2,null,'Cart',$3)",[w,flow,JSON.stringify({trigger:{type:'cart'},steps:[{id:'w',type:'wait',minutes:60},{id:'k',type:'task',title:'Ask',days:0}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,flow])
 for(let i=0;i<10;i++){
  const at=new Date(Date.now()-2*36e5),phone='+91982240000'+i
  const carts=await together(12,()=>db.one("select crm_fake.receive_cart($1,$2,'Shopper',$3,$4,$5) v",[w,'cart'+i,phone,at,items]));assert.deepEqual(carts.map(x=>x.v).sort(),['created',...Array(11).fill('exists')])
  const r=await together(12,n=>n%4===0?db.one('select crm_fake.cart_events() v'):n%4===1?simulatorRound(db):db.one("select crm_fake.receive_order($1,$2,'Shopper',$3,clock_timestamp(),$4,'{}',$5) v",[w,'order'+i,phone,items,'cart'+i]))
  assert.deepEqual(r.filter(x=>x.code),[]);assert.equal(r.filter(x=>x.v==='matched').length,1);assert.equal(await count('public.leads where phone=$1',[phone]),1)
 }
 await simulatorRound(db);assert.equal(await count("crm_fake.runs where workflow_id=$1 and state in ('ready','waiting','asking')",[flow]),0,'a reminder went on after buying');assert.equal(await count("public.orders where external like 'order%'"),10);await sound(db)
 // Orders written by hand end the reminder too, while carts are raised, reminders run and the shop sends another cart.
 for(let i=0;i<10;i++){
  const phone='+91982250000'+i;await db.one("select crm_fake.receive_cart($1,$2,'Shopper',$3,$4,$5) v",[w,'hand'+i,phone,new Date(Date.now()-2*36e5),items]);const person=await db.one('select id v from public.leads where phone=$1',[phone]),id=randomUUID()
  const r=await together(12,n=>n%4===0?db.one('select crm_fake.cart_events() v'):n%4===1?simulatorRound(db):n%4===2?db.one("select crm_fake.receive_cart($1,$2,'Shopper',$3,$4,$5) v",[w,'hand'+i,phone,new Date(Date.now()-36e5*1.5-n),items]):db.call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',1000)",[w,person,id,JSON.stringify([{product:p,quantity:1}])]))
  assert.deepEqual(r.filter(x=>x.code),[]);assert.equal(await db.one("select state v from crm_fake.carts where external=$1",['hand'+i]),'ordered');assert.equal(await count('public.orders where id=$1',[id]),1)
  // Confirmed and cancelled while automations run.
  const moves=await together(6,n=>n<2?db.call(owner,"move_order($1,$2,0,$3,true)",[w,id,n?'confirmed':'cancelled']):simulatorRound(db));assert.deepEqual([...new Set(moves.map(x=>x.why).filter(x=>x&&x!=='refresh_required'))],[]);assert.equal(wins(moves.slice(0,2)),1)
 }
 await simulatorRound(db);assert.equal(await count("crm_fake.runs where workflow_id=$1 and state in ('ready','waiting','asking')",[flow]),0,'a reminder went on after buying by hand');await sound(db)
})
// A project with one tower of flats. Returns their IDs.
async function flats(db,floors,name='Tower Park'){
 const site=randomUUID(),{version}=await db.call(owner,'workspace_setup($1)',[w]);await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'properties',shown:true}])])
 await db.call(owner,'save_project($1,$2,null,$3,null,null,null,null,null)',[w,site,name]);await db.call(owner,"add_units($1,$2,'A',1,$3,'[{\"price\":100}]',0)",[w,site,floors])
 return {site,ids:(await db.query("select id from crm_fake.items where kind='unit' order by position")).rows.map(r=>r.id)}
}
test('one flat goes to one person, also when its hold ends at that moment',async t=>{
 const db=await fresh(t),buyers=[],{ids:homes,site}=await flats(db,12);for(let n=0;n<12;n++)buyers.push(await lead(db,'Home '+n,'+9198229000'+(10+n),agent))
 const mark=(home,version,state,who,by=agent)=>db.call(by,'mark_unit($1,$2,$3,$4,$5,$6)',[w,home,version,state,who,state==='hold'?24:null]),fine=['P0001','IT001'],live=home=>db.one('select count(*)::int v from crm_fake.item_claims where item_id=$1 and ended_at is null',[home])
 for(const [i,home] of homes.slice(0,10).entries()){
  const first=await together(12,n=>mark(home,0,n%2?'hold':'booked',buyers[n],n%3?agent:owner));assert.equal(wins(first),1);assert.deepEqual([...new Set(first.map(x=>x.code).filter(x=>x&&!fine.includes(x)))],[],JSON.stringify(first));assert.equal(await live(home),1)
  // Its time is over: the clean-up ends it while others already take it.
  const holder=await db.one("update crm_fake.item_claims set state='hold',until=clock_timestamp()-interval '1 second' where item_id=$1 and ended_at is null returning lead_id v",[home])
  const next=await together(12,n=>n%4===3?db.one('select crm_fake.end_holds() v'):mark(home,1,'hold',buyers[(n+i)%12]));assert.ok(wins(next.filter((_,n)=>n%4!==3))<=1,JSON.stringify(next));assert.deepEqual([...new Set(next.map(x=>x.code).filter(x=>x&&!fine.includes(x)))],[],JSON.stringify(next))
  // When the clean-up came first, everybody has to look again. Then the flat is free for the next person.
  if(!await live(home))await mark(home,await db.one('select version v from crm_fake.items where id=$1',[home]),'hold',buyers[i]);assert.equal(await live(home),1)
  assert.equal(await db.one("select count(*)::int v from public.lead_activity where lead_id=$1 and body=$2",[holder,`Hold is over: A, ${i+1}01 · Tower Park`]),1)
 }
 // Removing everything while somebody books: one of the two happens, never both.
 const version=await db.one('select version v from crm_fake.items where id=$1',[site]);const last=await together(8,n=>n===3?db.call(owner,'remove_item($1,$2,$3)',[w,homes[11],0]):mark(homes[11],0,'booked',buyers[n]));assert.equal(wins(last),1,JSON.stringify(last))
 assert.equal((await together(1,()=>db.call(owner,'remove_item($1,$2,$3)',[w,site,version])))[0].code,'IT001')
})
// Everybody works at random for a while. Refusals are fine; deadlocks, broken rules and internal errors are not.
async function busy(db,ms,ready=()=>{}){
 const phone=await line(db),codes={},pick=list=>list[Math.floor(Math.random()*list.length)],contacts=Array.from({length:60},()=>randomUUID()),bad=[]
 for(let i=0;i<200;i++)await lead(db,'Busy '+i,'+9198333'+String(10000+i%120),i%3?agent:second)
 const leads=(await db.query('select id v from public.leads')).rows.map(r=>r.v);let done=0
 // Actions that use something up for good happen now and then, so there is always work left.
 const last={},rare=(name,gap,work)=>async()=>{const now=Date.now();if(now-(last[name]??0)<gap)return 'later';last[name]=now;return work()}
 const chat=()=>db.one('select id v from crm_fake.threads order by random() limit 1'),version=id=>db.one('select version v from public.leads where id=$1',[id])
 const flow=randomUUID();await db.call(owner,'save_workflow($1,$2,null,$3,$4)',[w,flow,'Hello',JSON.stringify({trigger:{type:'inbound'},steps:[{id:'a',type:'message',text:'Hi'},{id:'b',type:'message',text:'Which course?'}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,flow])
 const ad=await adForm(db);await ad.start();const {ids:homes}=await flats(db,60,'Busy Park')
 const jobs={
  hold:async()=>{const id=pick(homes),state=pick(['hold','hold','booked','open']);return db.call(pick([owner,manager,agent]),'mark_unit($1,$2,$3,$4,$5,$6)',[w,id,await db.one('select version v from crm_fake.items where id=$1',[id]),state,state==='open'?null:pick(leads),state==='hold'?5:null])},
  end_holds:rare('end_holds',300,async()=>{await db.query("update crm_fake.item_claims set until=clock_timestamp() where id in (select id from crm_fake.item_claims where ended_at is null and state='hold' order by random() limit 3 for update skip locked)");return db.one('select crm_fake.end_holds() v')}),
  ad:async()=>ad.arrive(randomUUID(),'+9198333'+String(10000+Math.floor(Math.random()*150)),pick(['Yes','Yes','No','']),Math.floor(Math.random()*120)),
  receive:async()=>db.one("select crm_fake.ingest($1,$2,$3,'text','Hello',now()) v",[phone,randomUUID(),pick(contacts)]),
  stop:rare('stop',500,()=>db.one("select crm_fake.ingest($1,$2,$3,'opt_out','STOP',now()) v",[phone,randomUUID(),pick(contacts)])),
  link:async()=>db.query('update crm_fake.threads set lead_id=(select id from public.leads order by random() limit 1) where id=(select id from crm_fake.threads where lead_id is null order by random() limit 1 for update skip locked)').catch(e=>{if(e.code!=='23503')throw e}),
  reply:async()=>db.call(pick([owner,manager,agent,second]),"demo_reply($1,$2,$3,$4)",[w,await chat(),randomUUID(),pick(['Hi','Hi','/timeout','/lost','/reject'])]),
  pick_up:async()=>db.call(pick([agent,second]),'pick_up_chat($1,$2)',[w,await chat()]),
  assign:async()=>{const id=pick(leads);return db.call(owner,'assign_lead($1,$2,$3,$4)',[w,id,await version(id),pick([ids[agent],ids[second],null])])},
  move:async()=>{const id=pick(leads);return db.call(pick([owner,manager,agent]),'move_lead($1,$2,$3,$4)',[w,id,await version(id),pick(['New','Contacted','Qualified'])])},
  note:async()=>db.call(pick([owner,agent,second]),"add_note($1,$2,$3,'Note')",[w,pick(leads),randomUUID()]),
  task:async()=>db.call(pick([owner,agent]),"add_task($1,$2,$3,'Call',now()+interval '1 hour')",[w,pick(leads),randomUUID()]),
  consent:async()=>db.call(pick([owner,agent]),"record_consent($1,$2,$3,$4,'By phone')",[w,pick(leads),randomUUID(),Math.random()<.95]),
  finish:async()=>{const {rows:[c]}=await db.query('select id,last_inbound::text seen from crm_fake.threads order by random() limit 1');return db.call(pick([owner,agent]),'finish_conversation($1,$2,$3,true)',[w,c.id,c.seen])},
  list:async()=>db.call(pick([owner,manager,agent,analyst]),"chat_list($1,'open','',50,null,null)",[w]),
  home:async()=>db.call(pick([owner,manager]),'home_overview($1)',[w]),
  // Three questions may wait for one person, so a fourth is an ordinary refusal here.
  ask:async()=>db.call(pick([owner,agent,second]),"ask_assistant($1,$2,$3,$4,null,'en',null)",[w,await chat(),randomUUID(),pick(['suggest','summary'])]).catch(e=>{if(e.code!=='54000')throw e;return 'later'}),
  teach:rare('teach',300,()=>db.call(owner,"save_knowledge($1,gen_random_uuid(),null,'answer','Hello','Hello, how can we help?')",[w])),
  answers:rare('answers',400,()=>assistant(db,pick(['suggest','answer','answer']))),
  switch_chat:async()=>db.call(pick([owner,agent]),'set_chat_assistant($1,$2,$3)',[w,await chat(),Math.random()<.7]),
  merge:rare('merge',250,async()=>{const {rows}=await db.query('select array_agg(id) v,jsonb_object_agg(id,version) s from public.leads where phone is not null group by phone having count(*)>1 order by random() limit 1');return rows[0]?db.call(owner,'merge_leads($1,$2,$3)',[w,rows[0].v[0],JSON.stringify(rows[0].s)]):'later'}),
  erase:rare('erase',250,async()=>{const id=pick(leads);return db.call(owner,'erase_lead($1,$2,$3)',[w,id,await version(id)])}),
  role:rare('role',400,()=>db.call(owner,'set_access($1,$2,$3,$4)',[w,ids[second],pick(['agent','analyst','agent']),'north']))}
 const worked=Object.fromEntries(Object.keys(jobs).map(k=>[k,0]))
 const note=e=>{const code=e.code??e.message;codes[code]=(codes[code]??0)+1;if(!['42501','22023','P0001','55006','55000','IT001'].includes(code)&&bad.length<6)bad.push(code+' '+e.message+' | '+(e.detail??'')+' | '+(e.where??'').slice(0,300))}
 const {db:counting,sent}=watched(db),until=Date.now()+ms;ready()
 await Promise.all([...Array.from({length:16},async()=>{while(Date.now()<until){const k=pick(Object.keys(jobs));await jobs[k]().then(v=>{if(v!=='later'){done++;worked[k]++}},note)}}),...Array.from({length:3},async()=>{while(Date.now()<until)await simulatorRound(counting).then(()=>{done++},note)})])
 return {done,codes,bad,sent,worked}
}
describe('under pressure',{concurrency:3},()=>{
test('everybody works at once without deadlocks or broken numbers',async t=>{
 const db=await fresh(t,20),r=await busy(db,12000);t.diagnostic(`${r.done} actions, refused ${JSON.stringify(r.codes)}, ${r.sent.size} messages, ${JSON.stringify(r.worked)}`)
 assert.deepEqual(r.bad,[]);assert.ok(r.sent.size>50,'only '+r.sent.size+' messages');for(const [k,n] of Object.entries(r.worked))assert.ok(n>=5,k+' worked only '+n+' times');assert.deepEqual([...r.sent].filter(([,n])=>n!==1),[]);await sound(db)
})
test('connections that break in the middle leave nothing half done',async t=>{
 const db=await fresh(t,20),name=(await db.one('select current_database() v'));let cut=0,timer
 const cutting=()=>{timer=setInterval(()=>admin.query("select pg_terminate_backend(pid) from (select pid from pg_stat_activity where datname=$1 and state<>'idle' order by random() limit 2) x",[name]).then(r=>{cut+=r.rowCount},()=>{}),60)}
 const r=await busy(db,8000,cutting).finally(()=>clearInterval(timer));t.diagnostic(`${r.done} actions, ${cut} connections cut, ${JSON.stringify(r.codes)}`)
 assert.ok(cut>20);assert.ok(!r.bad.some(b=>/^(40P01|23|XX|42[^5])/.test(b)),JSON.stringify(r.bad));assert.deepEqual([...r.sent].filter(([,n])=>n!==1),[])
 // Sends that were cut off are held as unconfirmed, never repeated.
 await db.query("update crm_fake.outbound_intents set started_at=now()-interval '1 hour' where state='sending'");for(let i=0;i<3;i++)await simulatorRound(db)
 assert.equal(await db.one("select count(*)::int v from crm_fake.outbound_intents where state='sending'"),0);await sound(db)
})
test('a workspace that closes while everybody is busy stops cleanly',async t=>{
 const db=await fresh(t,20);let closed
 const r=await busy(db,3500,()=>{closed=new Promise(done=>setTimeout(()=>done(db.call(owner,"close_workspace($1,'Demo Academy')",[w])),1500))});await closed
 assert.deepEqual(r.bad,[]);await simulatorRound(db)
 assert.equal(await db.one("select count(*)::int v from crm_fake.outbound_intents where state in ('queued','sending')"),0)
 assert.equal(await db.one("select count(*)::int v from crm_fake.outbound_intents o join public.tenants t on t.id=o.tenant_id where o.created_at>t.closed_at"),0,'a message was written after closing');await sound(db)
})
})
// GitHub's checks name the container that holds the database, because the backup tools are inside it.
if(process.env.AT_ONCE_CONTAINER)test('a backup taken while everybody works can be restored and continued',async t=>{
 const db=await fresh(t,20),from=await db.one('select current_database() v')
 const copy=async()=>{const name=base+'_'+names.length;names.push(name);await admin.query(`create database ${name} template template0`)
  await promisify(execFile)('docker',['exec',process.env.AT_ONCE_CONTAINER,'bash','-c',`set -o pipefail; pg_dump -U postgres -Fc ${from} | pg_restore -U postgres -d ${name} --exit-on-error --no-comments`]);const c=connect(name,8);t.after(()=>c.close());return c}
 const print=async d=>{const {rows}=await d.query("select schemaname||'.'||tablename v from pg_tables where schemaname in ('public','crm_fake','auth') order by 1");const all={};for(const {v} of rows)all[v]=await d.one(`select count(*)||' '||md5(coalesce(string_agg(x::text,'|' order by x::text),'')) v from ${v} x`);return all}
 let middle;const r=await busy(db,5000,()=>{middle=new Promise(done=>setTimeout(()=>done(copy()),1000))}),early=await middle
 assert.deepEqual(r.bad,[]);assert.ok(await early.one('select count(*)::int v from crm_fake.outbound_intents')>5);await sound(early)
 const later=await copy();assert.deepEqual(await print(later),await print(db));assert.ok(Object.keys(await print(db)).length>45)
 // Work goes on from the copy. What was leaving when the backup was made is held, not sent again.
 const leaving=(await early.query("select id v from crm_fake.outbound_intents where state='sending'")).rows.map(x=>x.v);await early.query("update crm_fake.outbound_intents set started_at=now()-interval '1 hour' where state='sending'")
 const w2=watched(early);for(let i=0;i<4;i++)await simulatorRound(w2.db);assert.deepEqual([...w2.sent].filter(([id,n])=>n!==1||leaving.includes(id)),[]);await sound(early)
 // The access rules came along too.
 await assert.rejects(early.transaction(async tx=>{await tx.exec('set local role authenticated');await tx.query('select * from crm_fake.threads')}),{code:'42501'})
 assert.deepEqual((await early.query("select oid::regclass::text v from pg_class where relkind='r' and relnamespace::regnamespace::text in ('public','crm_fake') and not relrowsecurity")).rows,[])
})

test('one bank reference and one last payment count once, also when recorded together',async t=>{
 const db=await fresh(t),buyers=[],dues=[];const {version}=await db.call(owner,'workspace_setup($1)',[w]);await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])])
 for(let n=0;n<6;n++){buyers.push(await lead(db,'Payer '+n,'+9198339000'+(10+n),agent));dues.push(randomUUID());await db.call(owner,'add_dues($1,$2,null,$3)',[w,buyers[n],JSON.stringify([{id:dues[n],title:'Booking',amount:100000,due_on:'2027-01-05'}])])}
 const pay=(due,ref,amount=100000)=>db.call(owner,"record_payment($1,$2,$3,$4,'upi',$5,'2026-01-05',false)",[w,randomUUID(),due,amount,ref]),paid=due=>db.one('select coalesce(sum(amount),0)::int v from crm_fake.payment_entries where due_id=$1',[due])
 for(let round=0;round<5;round++){const same=await together(6,n=>pay(dues[n],'SAME'+round,1000));assert.equal(wins(same),1,JSON.stringify(same));assert.deepEqual([...new Set(same.map(x=>x.code).filter(Boolean))],['PY001'],JSON.stringify(same))}
 // Six people record the rest of one due: one of them is right, the others would be extra money.
 const left=100000-await paid(dues[0]),last=await together(6,n=>pay(dues[0],'LAST'+n,left));assert.equal(wins(last),1,JSON.stringify(last));assert.deepEqual([...new Set(last.map(x=>x.code).filter(Boolean))],['PY002'],JSON.stringify(last));assert.equal(await paid(dues[0]),100000)
 // Promising a refund while the entry it depends on is taken back: never a refund of money that is not there.
 for(let round=0;round<5;round++){
  const due=randomUUID(),entry=randomUUID();await db.call(owner,'add_dues($1,$2,null,$3)',[w,buyers[1],JSON.stringify([{id:due,title:'Part '+round,amount:5000,due_on:'2027-01-05'}])]);await db.call(owner,"record_payment($1,$2,$3,5000,'cash',null,'2026-01-05',false)",[w,entry,due])
  const both=await together(2,n=>n?db.call(owner,'undo_payment($1,$2)',[w,entry]):db.call(owner,"add_refund($1,$2,$3,5000,'2027-02-01')",[w,randomUUID(),due]));assert.equal(wins(both),1,JSON.stringify(both));assert.deepEqual(both.map(x=>x.code).filter(x=>x&&!['PY002','PY003'].includes(x)),[],JSON.stringify(both))
 }
})
test('reminders start once, and never lock up with somebody who records the money',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]);await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])]);await db.call(owner,"save_pay_setup($1,null,'Green Park','park@practice',true)",[w])
 const id=randomUUID();await db.call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Pay',JSON.stringify({trigger:{type:'payment'},steps:[{id:'k',type:'task',title:'Call about the payment',days:0}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,id])
 const day=await db.one('select (crm_fake.today($1)+20)::text v',[w]),morning=await db.one("select (($1::date-3)+time '11:00') at time zone time_zone v from public.tenants where id=$2",[day,w]),dues=[]
 for(let n=0;n<24;n++){const who=await lead(db,'Due '+n,'+9198449000'+(10+n),agent);dues.push(randomUUID());await db.call(owner,'add_dues($1,$2,null,$3)',[w,who,JSON.stringify([{id:dues[n],title:'Booking',amount:100000,due_on:day}])])}
 const all=await together(36,n=>n%3===0?db.one('select crm_fake.payment_reminders($1) v',[morning]):n%3===1?db.call(owner,"record_payment($1,$2,$3,100000,'cash',null,'2026-01-05',false)",[w,randomUUID(),dues[(n-1)/3]]):db.one('select crm_fake.next_event() v'))
 assert.deepEqual(all.filter(x=>x.code),[]);for(let i=0;i<3;i++)await db.one('select crm_fake.payment_reminders($1) v',[morning])
 // The first twelve were paid: at most one reminder each. The others get exactly one.
 for(const [n,due] of dues.entries()){const soon=await db.one("select count(*)::int v from crm_fake.payment_events where due_id=$1 and kind='soon'",[due]);assert.ok(n<12?soon<=1:soon===1,n+': '+soon)}
})
test('entries move on while automations start and customers are exchanged, and nothing locks up',async t=>{
 const db=await fresh(t),section=randomUUID(),steps=['New','Ready'].map((name,i)=>({id:randomUUID(),name,done:!!i})),id=randomUUID()
 await db.call(owner,"save_own_section($1,$2,null,'Repairs','note','[]',$3,false)",[w,section,JSON.stringify(steps)]);await db.call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Own',JSON.stringify({trigger:{type:'own',section},steps:[{id:'w',type:'wait',minutes:60},{id:'k',type:'task',title:'Call',days:0}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,id])
 const who=[],records=Array.from({length:8},()=>randomUUID());for(let n=0;n<8;n++)who.push(await lead(db,'Repair '+n,'+9198447000'+(10+n),agent))
 const put=(n,version,step,lead)=>db.call(owner,'save_record($1,$2,$3,$4,$5,$6,$7,$8)',[w,section,records[n],version,who[lead],'Mixer '+n,steps[step].id,'{}']);for(let n=0;n<8;n++)await put(n,null,0,n);for(let n=0;n<4;n++)await db.one('select crm_fake.next_event() v')
 // Neighbours exchange their customers while the worker starts runs and somebody else edits the same leads.
 const all=await together(32,n=>n%4===0?db.one('select crm_fake.next_event() v'):n%4===1?db.call(owner,'add_task($1,$2,$3,$4,now())',[w,who[(n>>2)%8],randomUUID(),'Call']):n%4===2?put((n>>2)%8,0,1,((n>>2)%8)^1):put((n>>2)%8,0,1,(n>>2)%8))
 assert.deepEqual(all.filter(x=>x.code&&x.code!=='P0001'),[]);for(const r of records)assert.equal(await db.one('select version v from crm_fake.custom_records where id=$1',[r]),1)
 // Whatever waited for the first step has been stopped.
 assert.equal(await db.one("select count(*)::int v from crm_fake.runs x join crm_fake.record_events e on e.tenant_id=x.tenant_id and e.id=x.event_id where e.step=$1 and x.state in ('ready','waiting','asking')",[steps[0].id]),0)
})
test('paper reminders start once, while papers arrive and students move on, and nothing locks up',async t=>{
 const db=await fresh(t),course=randomUUID(),id=randomUUID(),{version}=await db.call(owner,'workspace_setup($1)',[w]);await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true}])]);await db.call(owner,"save_course($1,$2,null,'BBA',null,'{\"papers\":[\"Photo\"]}')",[w,course])
 await db.call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,'Papers',JSON.stringify({trigger:{type:'application',status:'papers'},steps:[{id:'w',type:'wait',minutes:60},{id:'k',type:'task',title:'Call',days:0}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,id])
 const apps=Array.from({length:12},()=>randomUUID());for(let n=0;n<12;n++)await db.call(owner,'save_application($1,$2,null,$3,$4,null,$5,null,null)',[w,apps[n],await lead(db,'Paper '+n,'+9198445000'+(10+n),agent),course,'Paper '+n])
 const at=await db.one("select ((crm_fake.today($1)+3)+time '11:00') at time zone time_zone v from public.tenants where id=$1",[w]),remind=()=>db.one('select crm_fake.paper_reminders($1) v',[at])
 const all=await together(32,n=>n%4===0?remind():n%4===1?db.call(owner,"mark_paper($1,$2,0,'Photo',true)",[w,apps[n>>2]]):n%4===2?db.call(owner,"move_application($1,$2,0,'offered')",[w,apps[n>>2]]):db.one('select crm_fake.next_event() v'))
 assert.deepEqual(all.filter(x=>x.code&&x.code!=='P0001'),[],JSON.stringify(all));for(let i=0;i<2;i++)await remind();while(await db.one('select crm_fake.next_event() v'));
 for(const [n,a] of apps.entries()){const count=await db.one("select count(*)::int v from crm_fake.application_events where application_id=$1 and kind='papers'",[a]);assert.ok(n<8?count<=1:count===1,n+': '+count)}
 // The first eight have their paper or moved on, so nothing about papers still waits.
 assert.equal(await db.one("select count(*)::int v from crm_fake.runs x join crm_fake.application_events e on e.tenant_id=x.tenant_id and e.id=x.event_id where e.application_id=any($1) and e.kind='papers' and x.state in ('ready','waiting','asking')",[apps.slice(0,8)]),0)
})
test('the last seats of a batch are given once, also while students change batch',async t=>{
 const db=await fresh(t),course=randomUUID(),small=randomUUID(),other=randomUUID(),{version}=await db.call(owner,'workspace_setup($1)',[w]);await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true}])])
 await db.call(owner,"save_course($1,$2,null,'BBA',null,'{}')",[w,course]);await db.call(owner,"save_batch($1,$2,$3,null,'Small','{\"seats\":2}')",[w,course,small]);await db.call(owner,"save_batch($1,$2,$3,null,'Other','{\"seats\":9}')",[w,course,other])
 const who=[],apps=Array.from({length:12},()=>randomUUID());for(let n=0;n<12;n++){who.push(await lead(db,'Student '+n,'+9198446000'+(10+n),agent));await db.call(owner,'save_application($1,$2,null,$3,$4,$5,$6,null,null)',[w,apps[n],who[n],course,n<8?small:other,'Student '+n])}
 for(let n=8;n<12;n++)await db.call(owner,"move_application($1,$2,0,'offered')",[w,apps[n]])
 const all=await together(16,n=>n<12?n<8?db.call(owner,"move_application($1,$2,0,'offered')",[w,apps[n]]):db.call(owner,'save_application($1,$2,1,$3,$4,$5,$6,null,null)',[w,apps[n],who[n],course,small,'Student '+n]):db.call(owner,"save_batch($1,$2,$3,0,'Small','{\"seats\":2}')",[w,course,small]))
 assert.equal(all.slice(0,12).filter(x=>!x.code).length,2,JSON.stringify(all));assert.deepEqual(all.filter(x=>x.code&&!['AP001','P0001'].includes(x.code)),[])
 assert.equal(await db.one("select count(*)::int v from crm_fake.applications where batch_id=$1 and state in ('offered','enrolled')",[small]),2)
})
test('concurrent visits for different leads reserve one host only once',async t=>{
 const db=await fresh(t)
 const {version}=await db.call(owner,'workspace_setup($1)',[w])
 await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
 const buyers=await Promise.all(Array.from({length:6},(_,i)=>lead(db,'Visitor '+i,null,agent)))
 const at=await db.one("select date_trunc('day',now())+interval '3 days 10 hours' v")
 const results=await together(buyers.length,i=>db.call(owner,"book_visit($1,$2,$3,null,'Office',$4,$5,60,'')",[w,randomUUID(),buyers[i],ids[agent],at]))
 assert.equal(wins(results),1,JSON.stringify(results))
 assert.equal(results.filter(r=>r.code==='VS001').length,5)
 assert.equal(await db.one('select count(*)::int v from crm_fake.visit_times where tenant_id=$1',[w]),4)
})
test('one doctor gets one appointment at one time, also while leave is saved',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),doctor=randomUUID(),hours=JSON.stringify([1,2,3,4,5,6,7].map(day=>({day,opens:600,closes:660})))
 await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['people','visits'].map(key=>({key,shown:true})))]);await db.call(owner,"save_calendar($1,array[1,2,3,4,5,6,7],600,1080,60,24,'Main clinic')",[w])
 const save=(expected,away)=>db.call(owner,"save_person($1,$2,$3,'Dr. Rao','{}',$4,$5,'{}')",[w,doctor,expected,hours,JSON.stringify(away)]);await save(null,[])
 const buyers=await Promise.all(Array.from({length:6},(_,i)=>lead(db,'Patient '+i,null,agent))),day=await db.one('select (crm_fake.today($1)+3)::text v',[w]),[{at}]=await db.call(owner,'free_appointments($1,$2,null,$3,$4,null)',[w,buyers[0],doctor,day])
 const results=await together(7,i=>i===6?save(0,[{first:day,last:day}]):db.call(owner,"book_appointment($1,$2,$3,null,$4,$5,false,'')",[w,randomUUID(),buyers[i],doctor,at])),booked=wins(results.slice(0,6))
 assert.ok(!results[6].code,JSON.stringify(results));assert.ok(booked<=1,JSON.stringify(results));assert.equal(results.slice(0,6).filter(r=>r.code==='VS001').length,6-booked,JSON.stringify(results))
 assert.equal(await db.one('select count(*)::int v from crm_fake.visit_times where tenant_id=$1',[w]),booked*4);assert.equal((await db.call(owner,'list_people($1)',[w])).people[0].clashes,booked)
})

test('one open flat enquiry and one confirmation survive concurrent retries',async t=>{
 const db=await fresh(t),{ids:[unit]}=await flats(db,1)
 const buyers=await Promise.all(Array.from({length:6},(_,n)=>lead(db,'Booking buyer '+n,null,agent)))
 const deals=buyers.map(()=>randomUUID())
 const step=(n,expected,next)=>db.call(agent,'advance_booking($1,$2,$3,$4,$5,$6,0)',[w,buyers[n],deals[n],unit,expected,next])
 const attempts=await together(6,n=>step(n,null,'enquiry'))
 assert.equal(wins(attempts),1,JSON.stringify(attempts))
 assert.equal(attempts.filter(r=>r.code==='23505').length,5,JSON.stringify(attempts))
 const winner=attempts.findIndex(r=>!r.code)
 await step(winner,0,'visited');await step(winner,1,'negotiating')
 const confirmed=await together(6,()=>step(winner,2,'booked'))
 assert.equal(wins(confirmed),6,JSON.stringify(confirmed))
 assert.deepEqual((await db.query("select lead_id,state from crm_fake.item_claims where tenant_id=$1 and item_id=$2",[w,unit])).rows,[{lead_id:buyers[winner],state:'booked'}])
 assert.deepEqual((await db.query('select id,step,version from public.deals where tenant_id=$1 and item_id=$2',[w,unit])).rows,[{id:deals[winner],step:'booked',version:3}])
})
test('a change made while its reminder is being written still stops that reminder',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),course=randomUUID(),app=randomUUID(),plan=randomUUID(),pass=randomUUID(),flow=async(type,status)=>{const id=randomUUID();await db.call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,type,JSON.stringify({trigger:{type,status},steps:[{id:'k',type:'task',title:'Call',days:0}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,id])}
 await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['courses','applications','memberships'].map(key=>({key,shown:true})))]);await flow('application','papers');await flow('membership','soon')
 await db.call(owner,"save_course($1,$2,null,'BBA',null,'{\"papers\":[\"Photo\"]}')",[w,course]);await db.call(owner,"save_application($1,$2,null,$3,$4,null,'Timing',null,null)",[w,app,await lead(db,'Timing one','+919844400001',agent),course])
 await db.call(owner,"save_plan($1,$2,null,'Gym',100000,1,'')",[w,plan]);await db.call(owner,'start_pass($1,$2,$3,$4,null,$5)',[w,pass,await lead(db,'Timing two','+919844400002',agent),plan,await db.one('select crm_fake.today($1)::text v',[w])])
 while(await db.one('select crm_fake.next_event() v'));
 const moment=day=>db.one("select (("+day+")+time '11:00') at time zone time_zone v from public.tenants where id=$1",[w])
 for(const [remind,at,change,news] of [
  ['paper_reminders',await moment('crm_fake.today($1)+3'),()=>db.call(owner,"mark_paper($1,$2,0,'Photo',true)",[w,app]),"select id from crm_fake.application_events where kind='papers'"],
  ['pass_reminders',await moment("(select ends_on-7 from crm_fake.passes where id='"+pass+"')"),()=>db.call(owner,'cancel_pass($1,$2,0)',[w,pass]),"select id from crm_fake.pass_events where kind='soon'"]]){
  let changed
  await db.transaction(async tx=>{assert.equal((await tx.query('select crm_fake.'+remind+'($1) v',[at])).rows[0].v,1,remind);changed=change();changed.catch(()=>{});await new Promise(done=>setTimeout(done,400))})
  await changed;assert.equal(await db.one('select count(*)::int v from ('+news+') x'),1);assert.equal(await db.one('select count(*)::int v from crm_fake.automation_events where done_at is null and id in ('+news+')'),0,remind);assert.equal(await db.one("select count(*)::int v from crm_fake.runs where state in ('ready','waiting','asking') and event_id in ("+news+')'),0,remind)
 }
})
test('quotes made at the same moment each get their own number, and one decision counts',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]);await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'quotes',shown:true}])])
 const who=[],made=Array.from({length:12},()=>randomUUID());for(let n=0;n<4;n++)who.push(await lead(db,'Quote '+n,'+9198443000'+(10+n),agent))
 const all=await together(12,n=>db.call(owner,"save_quote($1,$2,null,$3,'Work','[{\"name\":\"Work\",\"quantity\":1,\"price\":1000}]',0,'','[]',null,1000)",[w,made[n],who[n%4]]));assert.equal(wins(all),12,JSON.stringify(all))
 assert.deepEqual((await db.query('select number::int from crm_fake.quotes order by number')).rows.map(r=>r.number),made.map((_,n)=>n+1));await db.call(owner,"decide_quote($1,$2,0,'sent',null)",[w,made[0]])
 const both=await together(8,n=>db.call(owner,'decide_quote($1,$2,1,$3,null)',[w,made[0],n%2?'accepted':'refused']));assert.equal(wins(both),1,JSON.stringify(both));assert.deepEqual([...new Set(both.map(x=>x.code).filter(Boolean))],['P0001'],JSON.stringify(both))
})
test('the last room goes to one guest, also when a hold ends and rooms are exchanged',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),rooms=[randomUUID(),randomUUID()],stays=Array.from({length:12},()=>randomUUID()),who=[];await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'rooms',shown:true}])])
 for(const [n,room] of rooms.entries())await db.call(owner,"save_room($1,$2,null,$3,3,2,1000,'','[]')",[w,room,'Room '+n]);for(let n=0;n<12;n++)who.push(await lead(db,'Guest '+n,'+9198442000'+(10+n),agent))
 const save=(n,room,expected=null)=>db.call(owner,"save_stay($1,$2,$3,$4,$5,'2099-01-01','2099-01-03',1,1,null,2000,'')",[w,stays[n],expected,who[n],rooms[room]])
 const all=await together(12,n=>save(n,n%2));assert.equal(wins(all),6,JSON.stringify(all));assert.deepEqual([...new Set(all.map(x=>x.code).filter(Boolean))],['RM001'],JSON.stringify(all))
 // Everybody asks for the other room at once: nothing locks up, and no room is ever taken too often.
 const won=all.flatMap((x,n)=>x.code?[]:[n]),moved=await together(won.length*2,i=>i%2?db.call(owner,"move_stay($1,$2,0,'cancelled')",[w,stays[won[i>>1]]]):save(won[i>>1],1-won[i>>1]%2,0));assert.deepEqual(moved.filter(x=>x.code&&!['P0001','RM001'].includes(x.code)),[],JSON.stringify(moved))
 for(const room of rooms)assert.ok(await db.one("select coalesce(sum(count),0)::int v from crm_fake.stays where room_id=$1 and state='booked'",[room])<=3)
})
test('one date goes to one customer, also when dates are exchanged at once',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),ids=Array.from({length:12},()=>randomUUID()),who=[];await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'bookings',shown:true}])]);await db.call(owner,'set_day_limit($1,1)',[w])
 for(let n=0;n<12;n++)who.push(await lead(db,'Family '+n,'+9198443000'+(10+n),agent))
 const save=(n,day,expected=null)=>db.call(owner,"save_booking($1,$2,$3,$4,'Wedding','',$5,$5,null,null,24,'')",[w,ids[n],expected,who[n],day])
 const all=await together(12,n=>save(n,n%2?'2099-01-01':'2099-02-01'));assert.equal(wins(all),2,JSON.stringify(all));assert.deepEqual([...new Set(all.map(x=>x.code).filter(Boolean))],['BK001'],JSON.stringify(all))
 const won=all.flatMap((x,n)=>x.code?[]:[n]),moved=await together(8,i=>i%2?db.call(owner,"move_booking($1,$2,0,'booked')",[w,ids[won[(i>>1)%2]]]):save(won[(i>>1)%2],won[(i>>1)%2]%2?'2099-02-01':'2099-01-01',0));assert.deepEqual(moved.filter(x=>x.code&&!['P0001','BK001'].includes(x.code)),[],JSON.stringify(moved))
 for(const day of ['2099-01-01','2099-02-01'])assert.ok(await db.one("select count(*)::int v from crm_fake.bookings where tenant_id=$1 and first_day=$2 and state<>'cancelled'",[w,day])<=1)
})
test('the last test car and one person go to one customer at a time',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),cars=[randomUUID(),randomUUID()],drives=Array.from({length:12},()=>randomUUID()),who=[];await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'vehicles',shown:true},{key:'drives',shown:true}])])
 for(const [n,car] of cars.entries())await db.call(owner,"save_vehicle($1,$2,null,$3,'{}','[{\"name\":\"Price\",\"quantity\":1,\"price\":100}]',2)",[w,car,'Car '+n]);for(let n=0;n<12;n++)who.push(await lead(db,'Driver '+n,'+9198444000'+(10+n),agent))
 const save=(n,car,worker=null,from='10:00',till='11:00')=>db.call(owner,"save_drive($1,$2,null,$3,'drive',$4,null,$5,'2099-01-01',$6,$7,false,null,'')",[w,drives[n],who[n],cars[car],worker,from,till])
 const all=await together(8,n=>save(n,n%2));assert.equal(wins(all),4,JSON.stringify(all));assert.deepEqual([...new Set(all.map(x=>x.code).filter(Boolean))],['DR001'],JSON.stringify(all))
 const one=await together(4,n=>save(n+8,n%2,ids[owner],'14:00','15:00'));assert.equal(wins(one),1,JSON.stringify(one));assert.deepEqual([...new Set(one.map(x=>x.code).filter(Boolean))],['DR002'],JSON.stringify(one))
})
test('the last table goes to one party, also when the owner takes a table away',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),kinds=[randomUUID(),randomUUID()],ids=Array.from({length:12},()=>randomUUID()),who=[];await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'tables',shown:true}])])
 for(const [n,kind] of kinds.entries())await db.call(owner,'save_table_kind($1,$2,null,$3,4,3)',[w,kind,'Table '+n]);for(let n=0;n<12;n++)who.push(await lead(db,'Party '+n,'+9198445000'+(10+n),agent))
 const save=(n,kind,expected=null)=>db.call(owner,"save_table_booking($1,$2,$3,$4,$5,1,4,'2099-01-01','19:00','20:30','')",[w,ids[n],expected,who[n],kinds[kind]])
 const all=await together(12,n=>save(n,n%2));assert.equal(wins(all),6,JSON.stringify(all));assert.deepEqual([...new Set(all.map(x=>x.code).filter(Boolean))],['TB001'],JSON.stringify(all))
 // Everybody asks for the other size at once, while others cancel: nothing locks up and nothing is booked twice.
 const won=all.flatMap((x,n)=>x.code?[]:[n]),moved=await together(won.length*2,i=>i%2?db.call(owner,"move_table_booking($1,$2,0,'cancelled')",[w,ids[won[i>>1]]]):save(won[i>>1],1-won[i>>1]%2,0));assert.deepEqual(moved.filter(x=>x.code&&!['P0001','TB001'].includes(x.code)),[],JSON.stringify(moved))
 for(const kind of kinds)assert.ok(await db.one("select coalesce(sum(count),0)::int v from crm_fake.table_bookings where kind_id=$1 and state='planned'",[kind])<=3)
})
test('applications get one number each, and one change wins when several people press at once',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),ids=Array.from({length:12},()=>randomUUID()),who=[];await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'filings',shown:true}])])
 for(let n=0;n<4;n++)who.push(await lead(db,'Borrower '+n,'+9198446000'+(10+n),agent))
 const all=await together(12,n=>db.call(owner,"save_filing($1,$2,null,$3,'Loan',100,'[\"Slips\"]','')",[w,ids[n],who[n%4]]));assert.equal(wins(all),12,JSON.stringify(all));assert.deepEqual((await db.query('select number::int from crm_fake.filings order by number')).rows.map(r=>r.number),ids.map((_,n)=>n+1))
 const one=await together(9,n=>n%3?n%3===1?db.call(owner,"tick_filing($1,$2,0,'Slips',true)",[w,ids[0]]):db.call(owner,"move_filing($1,$2,0,'closed')",[w,ids[0]]):db.call(owner,"save_try($1,$2,0,$3,'Bank',null,'sent',null)",[w,ids[0],randomUUID()]));assert.equal(wins(one),1,JSON.stringify(one));assert.deepEqual([...new Set(one.map(x=>x.code).filter(Boolean))],['P0001'],JSON.stringify(one))
})
test('goods sent by several people at once never pass what was ordered, and a quote makes one order',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),p=randomUUID(),order=randomUUID(),quote=randomUUID();await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['dealers','quotes','products','orders'].map(key=>({key,shown:true})))])
 const who=await lead(db,'Dealer','+919844600099',agent);await db.call(owner,"save_product($1,$2,null,'Rod',null,'',100,null,null,null,true,null,false)",[w,p]);await db.call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',1000)",[w,who,order,JSON.stringify([{product:p,quantity:10}])]);await db.call(owner,"move_order($1,$2,0,'confirmed',false)",[w,order])
 const line=await db.one('select id v from public.order_lines where order_id=$1',[order]),sent=await together(8,()=>db.call(owner,"send_part($1,$2,1,$3,$4,'','',(now() at time zone 'Asia/Kolkata')::date)",[w,order,randomUUID(),JSON.stringify([{line,quantity:6}])]));assert.equal(wins(sent),1,JSON.stringify(sent));assert.equal(await db.one('select crm_fake.sent_out($1,$2,$3) v',[w,order,line]),6)
 await db.call(owner,"save_quote($1,$2,null,$3,'Rods',$4,0,'','[]',null,100)",[w,quote,who,JSON.stringify([{name:'Rod',quantity:1,price:100}])]);await db.call(owner,"decide_quote($1,$2,0,'sent',null)",[w,quote]);await db.call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,quote])
 const made=await together(8,()=>db.call(owner,'order_quote($1,$2,2,$3)',[w,quote,randomUUID()]));assert.equal(wins(made),1,JSON.stringify(made));assert.deepEqual([...new Set(made.map(x=>x.code).filter(Boolean))],['P0001'],JSON.stringify(made))
})
test('several workers looking for later messages at once start each of them once',async t=>{
 const db=await fresh(t),template=randomUUID(),flow=randomUUID(),me=await db.one('select id v from auth.users where email=$1',[owner]),people=[]
 await db.call(owner,"save_template($1,$2,null,'later_note','en','utility','Hello {{name}}',$3)",[w,template,JSON.stringify({name:'Mira'})]);await db.call(owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 await db.call(owner,"save_workflow($1,$2,null,'Later',$3)",[w,flow,JSON.stringify({trigger:{type:'later',status:'after',wait:3},steps:[{id:'t',type:'template',template,mapping:{name:{from:'name'}}}]})]);await db.call(owner,'publish_workflow($1,$2,0)',[w,flow])
 for(let n=0;n<6;n++){const id=await lead(db,'Buyer '+n,'+9198446001'+(10+n)),order=randomUUID();people.push(id);await db.query("insert into public.orders(tenant_id,id,number,lead_id,state,subtotal,total,created_by) values($1,$2,$3,$4,'delivered',100,100,$5)",[w,order,9000+n,id,me]);await db.query("insert into public.order_events(tenant_id,order_id,kind,detail,at) values($1,$2,'state','delivered',clock_timestamp()-interval '3 days')",[w,order])}
 const noon="((now() at time zone 'Asia/Kolkata')::date+time '12:00') at time zone 'Asia/Kolkata'",all=await together(8,()=>db.query(`select crm_fake.later_events(${noon})`));assert.equal(wins(all),8,JSON.stringify(all))
 // A worker that could not take the phone line leaves the work to the next round.
 await db.query(`select crm_fake.later_events(${noon})`);assert.equal(await db.one("select count(*)::int v from crm_fake.automation_events where kind='later' and lead_id=any($1)",[people]),6)
})
test('the same points cannot be used twice at once, and a friend is thanked once',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),who=await lead(db,'Regular','+919844600201',agent),friend=await lead(db,'New friend','+919844600202',agent),due=randomUUID(),day="(now() at time zone 'Asia/Kolkata')::date"
 await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['payments','offers'].map(key=>({key,shown:true})))]);await db.call(owner,'save_reward_setup($1,0,true,10000,100,0,30)',[w]);await db.call(owner,"change_points($1,$2,$3,100,'Start')",[w,who,randomUUID()])
 const used=await together(8,()=>db.call(agent,"change_points($1,$2,$3,-60,'Order')",[w,who,randomUUID()]));assert.equal(wins(used),1,JSON.stringify(used));assert.deepEqual([...new Set(used.map(x=>x.code).filter(Boolean))],['P0001'],JSON.stringify(used))
 assert.equal(await db.call(owner,'set_friend($1,$2,$3)',[w,friend,await db.one('select crm_fake.friend_code($1,$2) v',[w,who])]),'saved');await db.call(owner,'add_dues($1,$2,null,$3)',[w,friend,JSON.stringify([{id:due,title:'Fee',amount:80000,due_on:'2099-01-05'}])])
 const paid=await together(8,n=>db.call(owner,`record_payment($1,$2,$3,10000,'cash',null,${day},false)`,[w,randomUUID(),due]));assert.equal(wins(paid),8,JSON.stringify(paid))
 assert.equal(Number(await db.one('select crm_fake.points_of($1,$2) v',[w,who])),70);assert.equal(Number(await db.one('select crm_fake.points_of($1,$2) v',[w,friend])),38)
})
test('a gift card used by several people at once never goes below nothing',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),card=randomUUID(),use=randomUUID();await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'offers',shown:true}])]);await db.call(owner,"add_gift_card($1,$2,10000,'','2099-01-05',null)",[w,card])
 const all=await together(8,()=>db.call(owner,"use_gift_card($1,$2,$3,3000,'Bill')",[w,card,randomUUID()]));assert.equal(wins(all),3,JSON.stringify(all));assert.deepEqual([...new Set(all.map(x=>x.code).filter(Boolean))],['P0001'],JSON.stringify(all))
 const same=await together(6,()=>db.call(owner,"use_gift_card($1,$2,$3,500,'Bill')",[w,card,use]));assert.equal(wins(same),6,JSON.stringify(same));const back=await together(6,()=>db.call(owner,'undo_gift_use($1,$2)',[w,use]));assert.equal(wins(back),6,JSON.stringify(back))
 assert.equal(Number(await db.one('select crm_fake.gift_left(c) v from crm_fake.gift_cards c where c.id=$1',[card])),1000)
})
test('people arriving at once each get their own number, and one cancelled time is taken once',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),doctor=randomUUID(),service=randomUUID(),visits=[];await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify(['people','services','visits'].map(key=>({key,shown:true})))])
 await db.call(owner,"save_service($1,$2,null,'Consultation',50000,'{\"minutes\":15}')",[w,service]);await db.call(owner,"save_person($1,$2,null,'Dr. Meera','{}',$3,'[]',$4)",[w,doctor,JSON.stringify([1,2,3,4,5,6,7].map(day=>({day,opens:600,closes:1200}))),[service]])
 const today=await db.one('select crm_fake.today($1)::text v',[w]),person=await db.one('select id v from public.leads where tenant_id=$1 order by name limit 1',[w]),at=n=>new Date(Date.parse(today+'T10:00:00+05:30')+3*864e5+n*9e5).toISOString()
 for(let n=0;n<6;n++){const id=randomUUID();visits.push(id);await db.call(owner,"book_appointment($1,$2,$3,$4,$5,$6,false,'')",[w,id,person,service,doctor,at(n)]);await db.query("update crm_fake.visits set starts=starts-interval '3 days',ends=ends-interval '3 days' where id=$1",[id])}
 const all=await together(12,n=>db.call(owner,'arrive($1,$2,0,true)',[w,visits[n%6]]));assert.equal(wins(all),12,JSON.stringify(all));assert.equal(await db.one("select string_agg(number::text,',' order by number) v from crm_fake.visit_queue",[]),'1,2,3,4,5,6')
})
test('the last seats of a class go to as many people as there are seats',async t=>{
 const db=await fresh(t),{version}=await db.call(owner,'workspace_setup($1)',[w]),id=randomUUID(),people=[];await db.call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'memberships',shown:true}])]);await db.call(owner,"save_class($1,$2,null,'Yoga','','{1,2,3,4,5,6,7}',420,60,3)",[w,id])
 for(let n=0;n<8;n++)people.push(await lead(db,'Person '+n));const day=await db.one('select (crm_fake.today($1)+1)::text v',[w]),all=await together(8,n=>db.call(owner,'book_seat($1,$2,$3,$4)',[w,id,day,people[n]]))
 assert.equal(wins(all),3,JSON.stringify(all));assert.deepEqual([...new Set(all.map(x=>x.code).filter(Boolean))],['CL002']);assert.equal(await db.one('select count(*)::int v from crm_fake.class_seats',[]),3)
})
