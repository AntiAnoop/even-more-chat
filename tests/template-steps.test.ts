import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations,simulatorRound} from '../server/automation.ts'
import {dispatchReplies} from '../server/fake-provider.ts'
import {problems,workflows,type Graph} from '../shared/automation.ts'
import {templates} from '../shared/marketing.ts'

const {owner,manager,agent,analyst}=people,denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'},closed={code:'55000'}
async function setup(){
 const demo=await demoDatabase(),{db,ids,call,workspace:w}=demo
 const one=async<T>(sql:string,args:unknown[]=[])=>(await db.query<T>(sql,args)).rows[0]
 const count=async(sql:string,args:unknown[]=[])=>(await one<{n:number}>('select count(*)::int n from '+sql,args)).n
 const template=async(body:string,samples={},kind='utility',workspace=w,id=randomUUID())=>{
   await call(owner,'save_template($1,$2,null,$3,$4,$5,$6,$7)',[workspace,id,'visit_note','en',kind,body,JSON.stringify(samples)])
   await call(owner,'submit_template($1,$2,0)',[workspace,id]);await db.query('select crm_fake.review_templates()');return id
 }
 const step=(id:string,mapping:object={},key='t')=>({id:key,type:'template',template:id,mapping})
 const graph=(...steps:object[])=>({trigger:{type:'created'},steps})
 const save=async(g:object,who=owner,id=randomUUID(),expected:number|null=null)=>{await call(who,'save_workflow($1,$2,$3,$4,$5)',[w,id,expected,'Follow up',JSON.stringify(g)]);return id}
 const get=async(id:string)=>workflows.parse(await call(owner,'list_workflows($1)',[w])).find(f=>f.id===id)!
 const publish=async(id:string,who=owner)=>call(who,'publish_workflow($1,$2,$3)',[w,id,(await get(id)).version])
 const turn=async(id:string,on:boolean)=>call(owner,'switch_workflow($1,$2,$3,$4)',[w,id,(await get(id)).version,on])
 let n=0
 const add=async(name:string,{phone='+9198000'+String(10000+ ++n) as string|null,allowed=true,to=agent}={})=>{
   const id=randomUUID();await call(owner,'capture_lead($1,$2,$3,$4,null,$5)',[w,id,name,phone,ids[to]])
   if(allowed)await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,id,randomUUID()])
   return id
 }
 const sent=async(lead:string)=>(await db.query<{body:string,state:string,thread_id:string|null}>('select body,state,thread_id from crm_fake.outbound_intents where lead_id=$1 order by created_at',[lead])).rows
 const last=async(lead:string)=>{const r=(await one<{state:string,reason:string|null,log:string[]}>(`select r.state,r.reason,(select coalesce(jsonb_agg(g.detail order by g.seq),'[]') from crm_fake.run_log g where g.run_id=r.id) log
   from crm_fake.runs r where r.lead_id=$1 order by r.started_at desc limit 1`,[lead]));return r}
 const used=()=>one<{r:number,c:number}>("select coalesce(sum(reserved),0)::int r,coalesce(sum(committed),0)::int c from crm_fake.quota_windows where resource='outbound' and tenant_id=$1",[w])
 // Starts the automation for a new lead and stops just before sending.
 const start=()=>runAutomations(db)
 const chat=async(lead:string,at='now()',kind='text')=>{
   const contact=randomUUID();await db.query(`select crm_fake.ingest(phone,gen_random_uuid(),$1,$2,'Hello',${at}) from crm_fake.numbers where tenant_id=$3`,[contact,kind,w])
   for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}
   return (await one<{id:string}>('update crm_fake.threads set lead_id=$1 where contact=$2 returning id',[lead,contact])).id
 }
 return {...demo,w,one,count,template,step,graph,save,get,publish,turn,add,sent,last,used,start,chat}
}
const byName={name:{from:'name'}}

test('a template step is checked, published by the right people and tried without sending',async()=>{
 const {db,call,w,count,template,step,graph,save,get,publish,used}=await setup()
 try{
 const field=randomUUID();await db.query("insert into public.lead_fields(tenant_id,id,label,kind,position) values($1,$2,'Course','text',0)",[w,field])
 const t=await template('Hello {{name}}, ask us about {{course}}.',{name:'Sam',course:'BBA'})
 const draft=randomUUID();await call(owner,"save_template($1,$2,null,'later','en','utility','Hello','{}')",[w,draft])
 const other=await call(owner,"create_workspace('Second School')"),foreign=await template('Hello',{},'utility',other)
 const good=graph(step(t,{...byName,course:{from:'field',field}}))
 for(const s of [step(draft),step(foreign),step(randomUUID()),step('x'),{id:'t',type:'template'},step(t),step(t,byName),step(t,{...byName,course:{from:'text',text:'  '}}),step(t,{...byName,course:{from:'text',text:5}}),
   step(t,{...byName,course:{from:'text',text:'x'.repeat(201)}}),step(t,{...byName,course:{from:'field',field:randomUUID()}}),step(t,{...byName,course:{from:'phone'}}),step(t,{...byName,course:null}),{...step(t),mapping:[]}])
   await assert.rejects(save(graph(s)),invalid,JSON.stringify(s))
 for(const who of [agent,analyst])await assert.rejects(save(good,who),denied)
 const id=await save(good);await save(good,owner,id)
 await assert.rejects(call(owner,'publish_workflow($1,$2,9)',[w,id]),stale);await assert.rejects(call(manager,'publish_workflow($1,$2,0)',[w,id]),denied);await assert.rejects(call(owner,'publish_workflow($1,$2,0)',[other,id]),denied)
 // A template that stopped being approved after saving cannot be published.
 await db.query("update public.templates set state='rejected' where id=$1",[t]);await assert.rejects(publish(id),invalid)
 await db.query("update public.templates set state='approved' where id=$1",[t]);await publish(id);assert.equal((await get(id)).changed,false)
 const tried=await call<{end:string,trace:{text:string}[]}>(owner,'simulate_workflow($1,$2,null,$3,11,$4)',[w,JSON.stringify(good),[],[]])
 assert.deepEqual([tried.end,tried.trace[0].text],['done','Hello Mira, ask us about BBA.'])
 assert.equal(await count('crm_fake.outbound_intents'),0);assert.deepEqual(await used(),{r:0,c:0})
 // The screen explains the same problems before saving.
 const list=templates.parse(await call(owner,'list_templates($1)',[w])).filter(x=>x.state==='approved')
 assert.deepEqual(problems(good as Graph,list),[]);assert.equal(problems(good as Graph,[]).length,1)
 assert.equal(problems(graph(step(t,{...byName,course:{from:'text',text:''}})) as Graph,list).length,1);assert.equal(problems(graph(step(t,byName)) as Graph,list).length,1)
 }finally{await db.close()}
})

test('a template reaches a lead without a chat or with a closed window, once, and is counted once',async()=>{
 const {db,call,w,one,count,template,step,graph,save,get,publish,add,sent,last,used,start,chat}=await setup()
 try{
 const t=await template('Hello {{name}}.',{name:'Sam'}),flow=await save(graph({id:'w',type:'wait',minutes:2880},step(t,byName)));await publish(flow)
 const due=()=>db.exec("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'")
 // No conversation: nothing is invented, and the lead's history and export show the message.
 const nina=await add('Nina {{name}}'),threads=await count('crm_fake.threads');await start();assert.deepEqual(await sent(nina),[])
 await due();await start();await start()
 assert.deepEqual(await sent(nina),[{body:'Hello Nina {{name}}.',state:'queued',thread_id:null}]);assert.deepEqual(await used(),{r:1,c:0})
 await simulatorRound(db);await simulatorRound(db)
 assert.equal((await sent(nina))[0].state,'sent');assert.deepEqual(await used(),{r:0,c:1});assert.equal(await count('crm_fake.threads'),threads)
 assert.equal(await count("crm_fake.receipts"),1);assert.deepEqual((await last(nina)).log,['Waiting','Template waiting to send','Template accepted by simulator']);assert.deepEqual((await get(flow)).counts,{done:1})
 assert.equal(await count("public.lead_activity where lead_id=$1 and body='Automation template accepted by simulator: visit_note'",[nina]),1)
 assert.ok(JSON.stringify(await call(owner,'export_lead($1,$2)',[w,nina])).includes('Hello Nina'))
 // A chat that began after the lead was added, and whose window has closed.
 const omar=await add('Omar');await start();const thread=await chat(omar,"now()-interval '30 hours'");await due();await start()
 assert.equal((await sent(omar))[0].thread_id,thread);await simulatorRound(db)
 const shown=await call<{reply:string,items:{body:string,bot:boolean,state:string|null}[]}>(agent,'demo_thread($1,$2)',[w,thread])
 assert.equal(shown.reply,'window_closed');assert.deepEqual([shown.items.at(-1)!.body,shown.items.at(-1)!.bot,shown.items.at(-1)!.state],['Hello Omar.',true,'sent'])
 // Not confirmed: held, still counted, and never repeated. A crashed worker ends the same way.
 const held=await add('Held',{phone:'+919800009999'}),crash=await add('Crash');await start();await due();await start()
 const id=(await one<{id:string}>('select id from crm_fake.outbound_intents where lead_id=$1',[crash])).id
 const token=()=>one<{v:string|null}>('select crm_fake.begin_attempt($1,$2) v',[w,id])
 assert.ok((await token()).v);assert.equal((await token()).v,null)
 await db.query("update crm_fake.outbound_intents set started_at=now()-interval '6 minutes' where id=$1",[id])
 for(let i=0;i<3;i++)await dispatchReplies(db)
 assert.deepEqual([(await sent(held))[0].state,(await sent(crash))[0].state],['unknown','unknown']);assert.deepEqual(await used(),{r:2,c:2})
 assert.equal((await last(held)).log.at(-1),'Template not confirmed. It will not be repeated')
 // Rejected by the simulator gives the unit back.
 const no=await add('No',{phone:'+919800000000'});await start();await due();await start();await simulatorRound(db)
 assert.equal((await sent(no))[0].state,'cancelled');assert.deepEqual(await used(),{r:2,c:2})
 // Erasing removes text and number, also for a message that is still unconfirmed and settled later.
 const version=async(lead:string)=>(await one<{version:number}>('select version from public.leads where id=$1',[lead])).version
 const late=await add('Late');await start();await due();await start()
 await assert.rejects(call(owner,'erase_lead($1,$2,$3)',[w,late,await version(late)]),{code:'55006'});await simulatorRound(db)
 for(const lead of [late,held]){
   await call(owner,'erase_lead($1,$2,$3)',[w,lead,await version(lead)])
   assert.equal(await count('crm_fake.outbound_intents o where to_jsonb(o)::text like $1',['%'+lead+'%']),0)
 }
 assert.equal(await count("crm_fake.outbound_intents o where to_jsonb(o)::text ~ 'Hello (Late|Held)|919800009999'"),0)
 const lost=await one<{id:string,attempt:string}>("select id,attempt from crm_fake.outbound_intents where state='unknown' and lead_id is null")
 assert.equal((await one<{v:string}>("select crm_fake.finish_attempt($1,$2,$3,'sent') v",[w,lost.id,lost.attempt])).v,'sent')
 // Merging duplicates keeps the message with the lead that stays.
 const twin=await add('Nina again',{phone:(await one<{phone:string}>('select phone from public.leads where id=$1',[nina])).phone})
 await call(owner,'merge_leads($1,$2,$3)',[w,twin,JSON.stringify({[twin]:await version(twin),[nina]:await version(nina)})])
 assert.deepEqual((await sent(twin)).map(m=>m.body),['Hello Nina {{name}}.'])
 }finally{await db.close()}
})

test('each refusal is explained, when the step runs and again before sending',async()=>{
 const {db,ids,call,w,one,count,template,step,graph,save,publish,turn,add,sent,last,used,start,chat}=await setup()
 try{
 const field=randomUUID();await db.query("insert into public.lead_fields(tenant_id,id,label,kind,position) values($1,$2,'Course','text',0)",[w,field])
 const t=await template('Hello {{name}}, {{course}}.',{name:'Sam',course:'BBA'}),map={...byName,course:{from:'field',field}}
 const flow=await save(graph(step(t,map)),manager);await publish(flow,manager)
 const fill=(lead:string,course='BBA')=>db.query('update public.leads set details=$2 where id=$1',[lead,JSON.stringify({[field]:course})])
 const refused=async(lead:string,reason:string,text:RegExp)=>{await start();const r=await last(lead);assert.deepEqual([r.state,r.reason],['stopped',reason]);assert.match(r.log.at(-1)!,text);assert.deepEqual(await sent(lead),[])}
 await refused(await add('No number',{phone:null,allowed:false}),'no_phone',/no phone number/)
 // Unknown permission is not a yes, for a utility template too, exactly as in campaigns.
 const quiet=await add('Unknown',{allowed:false});await fill(quiet);await refused(quiet,'no_consent',/no marketing permission/)
 await refused(await add('No course'),'missing_data',/no value/)
 // With a header and footer too, a missing value still sends nothing, and a complete message carries both.
 const framed=await template('Fees for {{course}}.',{course:'BBA'});await db.query("update public.templates set header_text='Admissions',footer='Reply STOP to opt out' where id=$1",[framed])
 const framedFlow=await save(graph(step(framed,{course:{from:'field',field}})));await turn(flow,false);await publish(framedFlow)
 await refused(await add('No course framed'),'missing_data',/no value/)
 const whole=await add('Whole');await fill(whole);await start();assert.equal((await sent(whole))[0].body,'Admissions\n\nFees for BBA.\n\nReply STOP to opt out')
 await turn(framedFlow,false);await turn(flow,true)
 const edited=await add('Edited');await fill(edited);await db.query("update public.templates set body='Pay {{name}} {{course}}' where id=$1",[t])
 await refused(edited,'template_changed',/changed after publishing/)
 await db.query("update public.templates set body='Hello {{name}}, {{course}}.',buttons='[{\"type\":\"reply\",\"text\":\"New\"}]' where id=$1",[t])
 const button=await add('Button');await fill(button);await refused(button,'template_changed',/changed/)
 await db.query("update public.templates set buttons='[]',state='rejected' where id=$1",[t]);const gone=await add('Gone');await fill(gone);await refused(gone,'template_unavailable',/no longer approved/)
 await db.query("update public.templates set state='approved' where id=$1",[t])
 await db.exec('update crm_fake.numbers set enabled=false');const off=await add('Off');await fill(off);await refused(off,'number_off',/no WhatsApp number/);await db.exec('update crm_fake.numbers set enabled=true')
 // Another automation already active in the chat, and a person who replied while this one waited.
 const busy=await add('Busy');await fill(busy);const chatty=await chat(busy);await db.query("update crm_fake.automation_events set thread_id=null where lead_id=$1",[busy])
 await db.query("insert into crm_fake.runs(tenant_id,workflow_id,number,event_id,thread_id,state,run_at) values($1,$2,1,gen_random_uuid(),$3,'waiting',now()+interval '1 day')",[w,flow,chatty])
 await refused(busy,'chat_busy',/another automation/)

 // Refused at the last moment: queued, then something changed. The unit is given back.
 const before=await used()
 const late=async(name:string,change:(lead:string,phone:string)=>Promise<unknown>,text:RegExp,undo=async()=>{})=>{
   const lead=await add(name);await fill(lead);await start();assert.equal((await sent(lead))[0].state,'queued',name)
   await change(lead,(await one<{phone:string}>('select phone from public.leads where id=$1',[lead])).phone);await dispatchReplies(db)
   assert.equal((await sent(lead))[0].state,'cancelled',name);assert.match((await last(lead)).log.at(-1)!,text);await undo()
 }
 await late('Turned off',()=>turn(flow,false),/turned off/,async()=>{await turn(flow,true)})
 await late('Withdrawn',lead=>call(owner,"record_consent($1,$2,$3,false,'By phone')",[w,lead,randomUUID()]),/no marketing permission/)
 await late('Moved',lead=>db.query("update public.leads set phone='+919811111111' where id=$1",[lead]),/phone number changed/)
 await late('Edited later',()=>db.query("update public.templates set body='Something else' where id=$1",[t]),/changed after publishing/,async()=>{await db.query("update public.templates set body='Hello {{name}}, {{course}}.' where id=$1",[t])})
 await late('Unapproved',()=>db.query("update public.templates set state='rejected' where id=$1",[t]),/no longer approved/,async()=>{await db.query("update public.templates set state='approved' where id=$1",[t])})
 await late('Author',()=>call(owner,'set_access($1,$2,$3,$4)',[w,ids[manager],'manager','south']),/lost access/,async()=>{await call(owner,'set_access($1,$2,$3,$4)',[w,ids[manager],'manager','north'])})
 // STOP that has arrived but is not processed yet.
 const stopping=await add('Stopping');await fill(stopping);const h=await chat(stopping);await start()
 assert.equal((await sent(stopping))[0].thread_id,h);await db.query("select crm_fake.ingest(phone,gen_random_uuid(),contact,'opt_out','STOP',now()) from crm_fake.threads where id=$1",[h])
 await dispatchReplies(db);assert.equal((await sent(stopping))[0].state,'cancelled');assert.match((await last(stopping)).log.at(-1)!,/opted out/)
 await late('Person',async lead=>{const th=await chat(lead);await call(agent,'demo_reply($1,$2,$3,$4)',[w,th,randomUUID(),'I will help'])},/a person replied/)
 const after=await used();assert.deepEqual([after.r,after.c-before.c],[0,1])

 // A later step that cannot run does not take back the template before it.
 await turn(flow,false);const two=await save(graph(step(t,map),{id:'m',type:'message',text:'More'}));await publish(two)
 const pair=await add('Pair');await fill(pair);await simulatorRound(db);assert.equal((await last(pair)).reason,'reply_not_allowed');assert.equal((await sent(pair))[0].state,'sent')
 // Two days later, a person has already written: the automation gives way.
 await turn(two,false);const slow=await save(graph({id:'w',type:'wait',minutes:60},step(t,map)));await publish(slow)
 const met=await add('Met');await fill(met);await start();const th=await chat(met);await call(agent,'demo_reply($1,$2,$3,$4)',[w,th,randomUUID(),'Hello'])
 await db.exec("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting' and lead_id is not null");await refused(met,'human_replied',/a person replied/)
 // An unlinked chat has no lead to check.
 await turn(slow,false);const inbound=await save({trigger:{type:'inbound'},steps:[step(t,map)]});await publish(inbound)
 await db.query("select crm_fake.ingest(phone,gen_random_uuid(),gen_random_uuid(),'text','Hi',now()) from crm_fake.numbers where tenant_id=$1",[w])
 await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');await start()
 assert.equal((await one<{reason:string}>('select reason from crm_fake.runs where workflow_id=$1',[inbound])).reason,'no_lead')
 // Too long with this lead's details, and the daily limit, which keeps a fifth for people.
 await turn(inbound,false);const wide=await template('y'.repeat(1000)+'{{name}}',{name:'Sam'}),big=await save(graph(step(wide,byName)));await publish(big)
 const wordy=await add('W'.repeat(60));await refused(wordy,'too_long',/too long/)
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),1000,10)")
 const full=await add('Full'),spent=await used();assert.ok(spent.c+spent.r>=2)
 await db.query("update crm_fake.quota_windows set committed=8 where resource='outbound' and tenant_id=$1",[w]);await start()
 assert.deepEqual([(await last(full)).state,(await last(full)).reason],['handed_off','limit']);assert.deepEqual(await sent(full),[])
 assert.equal(await count("crm_fake.outbound_intents where state='sending'"),0)
 }finally{await db.close()}
})

test('closing the workspace cancels a waiting template and deletion leaves nothing',async()=>{
 const {db,call,w,one,count,template,step,graph,save,publish,add,sent,used,start}=await setup()
 try{
 const t=await template('Hello {{name}}.',{name:'Sam'}),flow=await save(graph(step(t,byName)));await publish(flow)
 const lead=await add('Nina');await start();assert.equal((await sent(lead))[0].state,'queued')
 await call(owner,'close_workspace($1,$2)',[w,'Demo Academy']);assert.equal((await sent(lead))[0].state,'cancelled');assert.deepEqual(await used(),{r:0,c:0})
 await simulatorRound(db);assert.equal(await count('crm_fake.receipts'),0);await assert.rejects(publish(flow),closed)
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
 assert.equal((await one<{v:string}>('select crm_fake.delete_closed() v')).v,w);assert.equal(await count('crm_fake.outbound_intents'),0)
 }finally{await db.close()}
})
test('pausing a workspace takes back a template that is waiting, and the automation cannot start again',async()=>{
 const {db,ids,w,one,template,step,graph,save,publish,turn,add,sent,used,start,call}=await setup()
 try{
 const flow=await save(graph(step(await template('Hello {{name}}.',{name:'Sam'}),byName)));await publish(flow)
 const lead=await add('Waiting');await start();assert.equal((await sent(lead))[0].state,'queued');assert.equal((await used()).r,1)
 await db.query('insert into crm_fake.operators(user_id) values($1)',[ids[people.operator]]);await db.query("update public.tenants set activation='approved' where id=$1",[w])
 const {review}=await one<{review:number}>('select review from public.tenants where id=$1',[w])
 await call(people.operator,'decide_workspace($1,$2,$3,$4)',[w,'restrict','Complaints',review])
 await dispatchReplies(db);assert.equal((await sent(lead))[0].state,'cancelled');assert.deepEqual(await used(),{r:0,c:0})
 await assert.rejects(turn(flow,true),{code:'RS001'})
 }finally{await db.close()}
})
test('one person gets a template once, even with two leads or after a merge',async()=>{
 const {db,call,w,one,count,template,step,graph,save,publish,add,sent,last,used,start}=await setup()
 try{
 const t=await template('Hello {{name}}.',{name:'Sam'}),phone='+919812312312'
 await publish(await save(graph({id:'w',type:'wait',minutes:60},step(t,byName))))
 const due=()=>db.exec("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'")
 const a=await add('Twin A',{phone}),b=await add('Twin B',{phone});await start();await due();await start()
 assert.equal((await sent(a)).length+(await sent(b)).length,1)
 assert.deepEqual([(await last(a)).reason,(await last(b)).reason].filter(Boolean),['same_phone'])
 const other='+919812312313',c=await add('Merge A',{phone:other}),d=await add('Merge B',{phone:other});await start()
 const v=async(id:string)=>(await one<{version:number}>('select version from public.leads where id=$1',[id])).version
 await call(owner,'merge_leads($1,$2,$3)',[w,c,JSON.stringify({[c]:await v(c),[d]:await v(d)})])
 await due();await start();assert.equal(await count('crm_fake.outbound_intents where phone=$1',[other]),1);assert.equal((await used()).r,2)
 }finally{await db.close()}
})
test('a message after a template uses a chat that started meanwhile, and switching off takes back what waits',async()=>{
 const {db,template,step,graph,save,publish,turn,add,sent,last,used,start,chat}=await setup()
 try{
 const flow=await save(graph({id:'w',type:'wait',minutes:60},step(await template('Hello {{name}}.',{name:'Sam'}),byName),{id:'m',type:'message',text:'More'}));await publish(flow)
 const lead=await add('Later');await start();const thread=await chat(lead);await db.exec("update crm_fake.runs set run_at=now()-interval '1 minute' where state='waiting'");await start()
 assert.equal((await last(lead)).state,'done')
 const both=await db.query<{body:string,state:string}>('select body,state from crm_fake.outbound_intents where thread_id=$1 order by created_at',[thread]);assert.deepEqual(both.rows.map(r=>r.body),['Hello Later.','More'])
 assert.equal((await used()).r,2);await turn(flow,false);await turn(flow,true);await dispatchReplies(db)
 assert.deepEqual(await used(),{r:0,c:0});assert.equal((await sent(lead))[0].state,'cancelled');assert.ok((await last(lead)).log.some(l=>/turned off/.test(l)))
 }finally{await db.close()}
})
