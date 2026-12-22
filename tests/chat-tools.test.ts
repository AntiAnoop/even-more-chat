import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations,simulatorRound} from '../server/automation.ts'
import {dispatchReplies} from '../server/fake-provider.ts'

const {owner,manager,agent,analyst,operator}=people,denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'},closed={code:'55000'}
type Saved={id:string,name:string,body:string,version:number}
type Waiting={allowed:boolean,items:Record<string,unknown>[]}
type Assignment={assigned:string|null,version:number,can_clear:boolean,agents:{id:string,address:string}[]}
async function setup(){
 const demo=await demoDatabase(),{db,ids,call,workspace:w}=demo
 const one=async<T>(sql:string,args:unknown[]=[])=>(await db.query<T>(sql,args)).rows[0]
 const count=async(from:string,args:unknown[]=[])=>(await one<{n:number}>('select count(*)::int n from '+from,args)).n
 const find=(name:string)=>call<string>(owner,'(select thread_id from demo_inbox($1) where lead_name=$2)',[w,name])
 const lead=(name:string)=>call<string>(owner,'(select id from leads where name=$1)',[name])
 const version=async(id:string)=>(await one<{version:number}>('select version from public.leads where id=$1',[id])).version
 // A second agent in another team, and a second workspace of the same owner.
 const second=people.operator
 const join=async(who:string,role:string,team:string)=>{const code=await call(owner,'invite_agent($1,$2)',[w,who]);await call(who,'join_workspace($1)',[code]);await call(owner,'set_access($1,$2,$3,$4)',[w,ids[who],role,team])}
 const assign=async(id:string,to:string|null)=>call(owner,'assign_lead($1,$2,$3,$4)',[w,id,await version(id),to&&ids[to]])
 // Everything a template needs: a phone number and recorded permission.
 const ready=async(name:string,phone:string)=>{const id=await lead(name);await db.query('update public.leads set phone=$2 where id=$1',[id,phone]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,id,randomUUID()]);return id}
 const template=async(body='Hello {{name}}, see you at {{place}}.',kind='utility',space=w)=>{
   const id=randomUUID();await call(owner,'save_template($1,$2,null,$3,$4,$5,$6,$7)',[space,id,'visit_note','en',kind,body,JSON.stringify({name:'Sam',place:'Pune'})])
   await call(owner,'submit_template($1,$2,0)',[space,id]);await db.query('select crm_fake.review_templates()');return id
 }
 const map=JSON.stringify({name:{from:'name'},place:{from:'text',text:'our office'}})
 const look=(who:string,thread:string,t:string,mapping=map)=>call<{refused:string|null,text:string|null}>(who,'preview_chat_template($1,$2,$3,$4)',[w,thread,t,mapping])
 const send=(who:string,thread:string,t:string,seen:string,request=randomUUID(),mapping=map,space=w)=>call(who,'send_chat_template($1,$2,$3,$4,$5,$6)',[space,thread,request,t,mapping,seen])
 const state=async(id:string)=>(await one<{state:string}>('select state from crm_fake.outbound_intents where id=$1',[id])).state
 const used=()=>one<{r:number,c:number}>("select coalesce(sum(reserved),0)::int r,coalesce(sum(committed),0)::int c from crm_fake.quota_windows where resource='outbound' and tenant_id=$1",[w])
 return {...demo,w,one,count,find,lead,version,second,join,assign,ready,template,map,look,send,state,used}
}

test('saved replies are shared, written by owners and managers, and a retry counts once',async()=>{
 const {db,call,w,count}=await setup()
 try{
 const id=randomUUID(),list=(who:string,space=w)=>call<Saved[]>(who,'list_saved_replies($1)',[space])
 const save=(who:string,reply:string|null,expected:number|null,name:string|null,body:string|null,space=w)=>call(who,'save_saved_reply($1,$2,$3,$4,$5)',[space,reply,expected,name,body])
 const remove=(who:string,reply:string,expected:number|null,space=w)=>call(who,'remove_saved_reply($1,$2,$3)',[space,reply,expected])
 await save(owner,id,null,' Fees ','Hello {{name}}, zebra fees.');await save(owner,id,null,'Fees','Hello {{name}}, zebra fees.')
 for(const who of [owner,manager,agent])assert.deepEqual(await list(who),[{id,name:'Fees',body:'Hello {{name}}, zebra fees.',version:0}])
 await assert.rejects(list(analyst),denied);await assert.rejects(call(agent,'(select count(*) from saved_replies)'),denied)
 for(const who of [agent,analyst]){await assert.rejects(save(who,randomUUID(),null,'x','x'),denied);await assert.rejects(save(who,id,0,'x','x'),denied);await assert.rejects(remove(who,id,0),denied)}
 for(const [name,body] of [['','x'],[' ','x'],['x'.repeat(41),'x'],['a\nb','x'],[null,'x'],['x',''],['x',' \n '],['x','x'.repeat(1001)],['x',null],['x','Hi {{course}}'],['x','{{name']])await assert.rejects(save(owner,randomUUID(),null,name,body),invalid,String(name)+body)
 await assert.rejects(save(owner,null,null,'x','x'),invalid)
 await save(manager,randomUUID(),null,'x'.repeat(40),'x'.repeat(1000))
 // Names are unique whatever the capitals. The same name in new capitals is still the same reply.
 await assert.rejects(save(owner,randomUUID(),null,'FEES','Other'),{code:'23505'})
 await save(manager,id,0,'FEES','New');await save(manager,id,0,'FEES','New');assert.equal((await list(agent)).find(r=>r.id===id)!.version,1)
 await assert.rejects(save(owner,id,0,'Fees','Late'),stale);await assert.rejects(save(owner,id,null,'Fees','Late'),stale);await assert.rejects(save(owner,randomUUID(),3,'Gone','Late'),stale);await assert.rejects(remove(owner,id,0),stale);await assert.rejects(remove(owner,id,null),stale)
 // Another workspace neither sees nor changes them, and can use the same name.
 const other=await call(owner,"create_workspace('Second School')");assert.deepEqual(await list(owner,other),[]);await save(owner,randomUUID(),null,'Fees','x',other)
 await assert.rejects(list(agent,other),denied);await assert.rejects(save(owner,id,1,'x','x',other),stale);await remove(owner,id,1,other);assert.equal((await list(owner)).length,2);await assert.rejects(remove(manager,id,1,other),denied)
 await remove(manager,id,1);await remove(manager,id,1);assert.equal((await list(owner)).length,1)
 assert.deepEqual((await db.query<{event:string}>("select event from public.access_history where tenant_id=$1 and event like 'saved reply%' order by occurred_at",[w])).rows.map(r=>r.event),['added','added','changed','removed'].map(e=>'saved reply '+e))
 assert.equal(await count("public.access_history h where to_jsonb(h)::text like '%zebra%'"),0)
 // At most 100, and none in a closed workspace.
 for(let i=1;i<100;i++)await save(owner,randomUUID(),null,'Reply '+i,'x')
 await assert.rejects(save(owner,randomUUID(),null,'One more','x'),{code:'54000'})
 const last=(await list(owner))[0];await call(owner,"close_workspace($1,'Demo Academy')",[w])
 await assert.rejects(save(owner,last.id,last.version,'Changed','x'),closed);await remove(owner,last.id,last.version);await assert.rejects(save(owner,randomUUID(),null,'New','x'),closed);await assert.rejects(list(agent),denied)
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await db.query('select crm_fake.delete_closed()')
 assert.equal(await count('public.saved_replies where tenant_id=$1',[w]),0);assert.equal(await count('public.saved_replies'),1)
 }finally{await db.close()}
})

test('a person sends an approved template once, whether the reply window is open or closed',async()=>{
 const {db,call,w,one,count,find,ready,template,map,look,send,state,used,version}=await setup()
 try{
 const t=await template(),riya=await find('Riya Example'),mira=await find('Mira Example'),lead=await ready('Riya Example','+919800011111');await ready('Mira Example','+919800011112')
 await call(owner,"save_template($1,$2,null,'draft_one','en','utility','Hello','{}')",[w,randomUUID()])
 const shown=await call<Record<string,unknown>[]>(agent,'chat_templates($1,$2)',[w,riya])
 assert.deepEqual(shown.map(x=>[x.id,x.variables,'state' in x,'samples' in x]),[[t,['name','place'],false,false]]);await assert.rejects(call(agent,'list_templates($1)',[w]),denied)
 // The preview is exactly what is sent, and preparing it sends nothing.
 const text='Hello Riya Example, see you at our office.';assert.deepEqual(await look(agent,riya,t),{refused:null,text});assert.equal(await count('crm_fake.outbound_intents'),0)
 const id=randomUUID();assert.equal(await send(agent,riya,t,text,id),'queued');assert.equal(await send(agent,riya,t,text,id),'queued');assert.equal(await count('crm_fake.outbound_intents'),1);assert.deepEqual(await used(),{r:1,c:0})
 // The same request cannot carry something else.
 assert.equal(await send(owner,riya,t,text,id),'conflict');assert.equal(await send(agent,mira,t,text,id),'conflict');assert.equal(await send(agent,riya,t,'Other',id),'conflict')
 await assert.rejects(send(agent,riya,t,'Not what was shown'),stale)
 await assert.rejects(call(owner,'erase_lead($1,$2,$3)',[w,lead,await version(lead)]),{code:'55006'})
 await simulatorRound(db);await simulatorRound(db);assert.equal(await state(id),'sent');assert.deepEqual(await used(),{r:0,c:1});assert.equal(await count('crm_fake.receipts'),1);assert.equal(await send(agent,riya,t,text,id),'sent')
 const page=await call<{reply:string,items:{body:string,bot:boolean,state:string}[]}>(agent,'demo_thread($1,$2)',[w,riya]);assert.equal(page.reply,'window_closed');assert.deepEqual([page.items.at(-1)!.body,page.items.at(-1)!.bot],[text,false])
 assert.equal(await count("public.lead_activity where lead_id=$1 and body='Template accepted by simulator: visit_note' and actor is not null",[lead]),1)
 assert.equal(await send(manager,mira,t,'Hello Mira Example, see you at our office.'),'queued')
 // Header and footer travel with it.
 const framed=await template('Fees are due.');await db.query("update public.templates set header_text='Admissions',footer='Reply STOP to opt out' where id=$1",[framed]);assert.equal((await look(owner,mira,framed,'{}')).text,'Admissions\n\nFees are due.\n\nReply STOP to opt out')
 // Roles, another workspace, other chats and bad input.
 const other=await call(owner,"create_workspace('Second School')"),foreign=await template('Hello','utility',other)
 for(const who of [analyst,operator]){await assert.rejects(call(who,'chat_templates($1,$2)',[w,riya]),denied);await assert.rejects(look(who,riya,t),denied);await assert.rejects(send(who,riya,t,text),denied)}
 await assert.rejects(send(owner,riya,t,text,randomUUID(),map,other),denied);assert.equal(await send(owner,riya,foreign,'Hello'),'template_unavailable')
 for(const bad of ['{}','[]','{"name":{"from":"name"}}','{"name":{"from":"name"},"place":{"from":"text","text":" "}}','{"name":{"from":"name"},"place":{"from":"phone"}}'])await assert.rejects(look(agent,riya,t,bad),invalid,bad)
 await assert.rejects(call(agent,'send_chat_template($1,$2,null,$3,$4,$5)',[w,riya,t,map,text]),invalid)
 // Not confirmed: held, never repeated, and settled by a person. Text and number go when the lead is erased.
 const held=await ready('Arjun Example','+919800019999'),arjun=await find('Arjun Example'),lost=randomUUID();await send(agent,arjun,t,'Hello Arjun Example, see you at our office.',lost)
 for(let i=0;i<3;i++)await dispatchReplies(db);assert.equal(await state(lost),'unknown');assert.equal((await used()).r,1)
 assert.ok(JSON.stringify(await call(owner,'export_lead($1,$2)',[w,held])).includes('see you at our office'))
 await call(owner,'settle_reply($1,$2,$3,true)',[w,arjun,lost]);assert.equal(await state(lost),'sent')
 await call(owner,'erase_lead($1,$2,$3)',[w,held,await version(held)]);assert.equal(await count("crm_fake.outbound_intents o where to_jsonb(o)::text ~ 'Arjun|919800019999' or lead_id=$1",[held]),0)
 // Merging moves it with the lead.
 const twin=randomUUID();await call(owner,"capture_lead($1,$2,'Riya Two','+919800011111',null,null)",[w,twin]);await call(owner,'merge_leads($1,$2,$3)',[w,twin,JSON.stringify({[twin]:await version(twin),[lead]:await version(lead)})])
 assert.equal((await one<{lead_id:string}>('select lead_id from crm_fake.outbound_intents where id=$1',[id])).lead_id,twin)
 }finally{await db.close()}
})

test('every rule is checked when a template is prepared, queued and sent',async()=>{
 const {db,ids,call,w,one,count,find,lead,ready,assign,template,look,send,state,used,version}=await setup()
 try{
 const t=await template(),riya=await find('Riya Example'),id=await lead('Riya Example'),text='Hello Riya Example, see you at our office.'
 const refused=async(why:string,thread=riya,seen=text)=>{assert.equal((await look(agent,thread,t)).refused,why);const n=await count('crm_fake.outbound_intents');assert.equal(await send(agent,thread,t,seen),why);assert.equal(await count('crm_fake.outbound_intents'),n)}
 await refused('no_phone');await db.query("update public.leads set phone='+919800011111' where id=$1",[id])
 // As in automations and campaigns, unknown permission is not a yes, for a utility template too.
 await refused('no_consent');const consent=(given:boolean)=>call(owner,'record_consent($1,$2,$3,$4,$5)',[w,id,randomUUID(),given,'By phone'])
 await consent(true);assert.equal((await look(agent,riya,t)).refused,null);await consent(false);await refused('no_consent');await consent(true)
 const kabir=await ready('Mira Example','+919800011112').then(()=>find('Kabir Example'));await db.query("update public.leads set phone='+919800011113' where name='Kabir Example'");await refused('opted_out',kabir)
 await db.query("update public.templates set state='rejected' where id=$1",[t]);await refused('template_unavailable');await db.query("update public.templates set state='approved' where id=$1",[t])
 await db.exec('update crm_fake.numbers set enabled=false');await refused('number_off');await db.exec('update crm_fake.numbers set enabled=true')
 const field=randomUUID();await db.query("insert into public.lead_fields(tenant_id,id,label,kind,position) values($1,$2,'Course','text',50)",[w,field])
 assert.equal((await look(agent,riya,t,JSON.stringify({name:{from:'name'},place:{from:'field',field}}))).refused,'missing_data')
 const long=await template('y'.repeat(1016)+'{{name}}');assert.equal((await look(agent,riya,long,'{"name":{"from":"name"}}')).refused,'too_long')
 await db.query("update public.tenants set activation='restricted' where id=$1",[w]);await refused('paused');await db.query("update public.tenants set activation='demo' where id=$1",[w])
 // Queued, then something changed before it left. The unit comes back and the lead says why.
 const late=async(change:()=>Promise<unknown>,why:RegExp|null,undo:()=>Promise<unknown>)=>{
   const request=randomUUID();assert.equal(await send(agent,riya,t,text,request),'queued');await change();await dispatchReplies(db);assert.equal(await state(request),'cancelled',String(why));assert.equal((await used()).r,0)
   if(why)assert.match((await one<{body:string}>("select body from public.lead_activity where lead_id=$1 and kind='campaign' order by at desc limit 1",[id])).body,why);await undo()
 }
 const set=(sql:string,args:unknown[]=[])=>()=>db.query(sql,args)
 await late(()=>consent(false),/no marketing permission/,()=>consent(true))
 await late(set("update public.leads set phone='+919800011119' where id=$1",[id]),/phone number changed/,set("update public.leads set phone='+919800011111' where id=$1",[id]))
 await late(set("update public.templates set state='rejected' where id=$1",[t]),/no longer approved/,set("update public.templates set state='approved' where id=$1",[t]))
 await late(set("update public.templates set footer='New' where id=$1",[t]),/template changed/,set('update public.templates set footer=null where id=$1',[t]))
 await late(set('update crm_fake.numbers set enabled=false'),/no WhatsApp number/,set('update crm_fake.numbers set enabled=true'))
 await late(set("update public.tenants set activation='restricted' where id=$1",[w]),/paused/,set("update public.tenants set activation='demo' where id=$1",[w]))
 await late(()=>assign(id,null),/lost access/,()=>assign(id,agent))
 // The daily limit is the one replies use.
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),1000,1)");const only=randomUUID();assert.equal(await send(agent,riya,t,text,only),'queued');assert.equal(await send(agent,riya,t,text),'tenant_limit')
 // A STOP that has arrived but is not processed yet.
 await db.query("select crm_fake.ingest(phone,gen_random_uuid(),contact,'opt_out','STOP',now()) from crm_fake.threads where id=$1",[riya]);await refused('opted_out')
 await dispatchReplies(db);assert.equal(await state(only),'cancelled');assert.equal(await count("crm_fake.outbound_intents where state in ('sending','sent')"),0)
 // Closing takes back what waits and refuses the rest.
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),1000,100)");const mira=await find('Mira Example'),hello='Hello Mira Example, see you at our office.',waiting=randomUUID();await send(owner,mira,t,hello,waiting)
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);assert.equal(await state(waiting),'cancelled');await assert.rejects(send(owner,mira,t,hello),closed);await assert.rejects(send(agent,mira,t,hello),denied)
 assert.ok(await version(id)>0);assert.ok(ids[agent])
 }finally{await db.close()}
})

test('a template sent by a person stops the bot in that chat',async()=>{
 const {db,call,w,one,count,find,ready,template,send}=await setup()
 try{
 const t=await template(),mira=await find('Mira Example');await ready('Mira Example','+919800011112');const flow=randomUUID()
 await call(owner,"save_workflow($1,$2,null,'Flow',$3)",[w,flow,JSON.stringify({trigger:{type:'inbound'},steps:[{id:'w',type:'wait',minutes:60},{id:'a',type:'message',text:'Bot'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await db.query("select crm_fake.ingest(phone,gen_random_uuid(),contact,'text','Hi',now()) from crm_fake.threads where id=$1",[mira]);await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');await runAutomations(db)
 assert.equal(await count("crm_fake.runs where state='waiting'"),1);await send(agent,mira,t,'Hello Mira Example, see you at our office.')
 assert.deepEqual(await one('select state,reason from crm_fake.runs'),{state:'stopped',reason:'human_replied'})
 }finally{await db.close()}
})

test('owners and managers give a chat to an agent they may choose',async()=>{
 const {db,ids,call,w,find,lead,second,join}=await setup()
 try{
 await join(second,'agent','south');const mira=await find('Mira Example'),id=await lead('Mira Example')
 const read=(who:string,thread=mira,space=w)=>call<Assignment>(who,'chat_assignment($1,$2)',[space,thread]),give=(who:string,to:string|null,expected:number,thread=mira,space=w)=>call(who,'assign_chat($1,$2,$3,$4)',[space,thread,expected,to&&ids[to]])
 const seen=await read(owner);assert.deepEqual([seen.assigned,seen.can_clear,seen.agents.map(a=>a.address).sort()],[ids[agent],true,[agent,second].sort()])
 // A manager sees and chooses only agents of the same team, and cannot leave a chat with nobody.
 const mine=await read(manager);assert.deepEqual([mine.can_clear,mine.agents.map(a=>a.address)],[false,[agent]])
 await assert.rejects(give(manager,second,seen.version),denied);await assert.rejects(give(manager,null,seen.version),denied)
 for(const who of [agent,analyst]){await assert.rejects(read(who),denied);await assert.rejects(give(who,agent,seen.version),denied)}
 for(const to of [manager,analyst,owner])await assert.rejects(give(owner,to,seen.version),denied)
 const other=await call(owner,"create_workspace('Second School')");await assert.rejects(give(owner,agent,seen.version,mira,other),denied);await assert.rejects(read(owner,mira,other),denied)
 await call(owner,'set_access($1,$2,$3,$4)',[w,ids[second],'agent','north']);await give(manager,second,seen.version)
 await assert.rejects(give(manager,agent,seen.version),stale);await assert.rejects(call(agent,'demo_thread($1,$2)',[w,mira]),denied);await call(second,'demo_thread($1,$2)',[w,mira])
 const history=(await db.query<{actor:string,to_member:string}>("select actor,to_member from public.access_history where subject=$1 and event='lead assigned'",[id])).rows;assert.deepEqual(history,[{actor:ids[manager],to_member:ids[second]}])
 // A lead that left the team is out of the manager's reach.
 await call(owner,'set_access($1,$2,$3,$4)',[w,ids[second],'agent','south']);await assert.rejects(give(manager,agent,(await read(owner)).version),denied)
 await give(owner,null,(await read(owner)).version);assert.equal((await read(owner)).assigned,null)
 }finally{await db.close()}
})

test('agents see and pick up chats nobody has only when the owner allows it, and one agent wins',async()=>{
 const {db,ids,call,w,count,find,lead,second,join,assign}=await setup()
 try{
 await join(second,'agent','south');const mira=await find('Mira Example'),arjun=await find('Arjun Example'),id=await lead('Mira Example');await assign(id,null)
 const waiting=(who:string,space=w)=>call<Waiting>(who,'unassigned_chats($1)',[space]),pick=(who:string,thread=mira,space=w)=>call(who,'pick_up_chat($1,$2)',[space,thread]),allow=(who:string,on:boolean|null,space=w)=>call(who,'set_pick_up($1,$2)',[space,on])
 assert.deepEqual(await waiting(agent),{allowed:false,items:[]});await assert.rejects(pick(agent),denied)
 for(const who of [manager,agent,analyst])await assert.rejects(allow(who,true),denied);await assert.rejects(allow(owner,null),invalid)
 await allow(owner,true);await allow(owner,true);assert.equal(await count("public.access_history where event='agents can pick up chats'"),1);assert.deepEqual(await waiting(owner),{allowed:true,items:[]})
 for(const who of [manager,analyst]){await assert.rejects(waiting(who),denied);await assert.rejects(pick(who),denied)}
 // A name and a time, and nothing else until it is picked up.
 const list=await waiting(agent);assert.equal(list.items.length,1);assert.deepEqual(Object.keys(list.items[0]).sort(),['at','id','name']);assert.deepEqual([list.items[0].id,list.items[0].name],[mira,'Mira Example'])
 await assert.rejects(call(agent,'demo_thread($1,$2)',[w,mira]),denied);await assert.rejects(call(agent,'mark_seen($1,$2)',[w,mira]),denied);await assert.rejects(call(agent,'chat_templates($1,$2)',[w,mira]),denied);assert.equal(await call(agent,'(select count(*)::int from leads where id=$1)',[id]),0)
 assert.equal(await pick(second),'yours');assert.equal(await pick(agent),'taken');assert.equal(await pick(second),'yours')
 assert.equal((await db.query<{assigned:string}>('select assigned from public.leads where id=$1',[id])).rows[0].assigned,ids[second]);assert.deepEqual((await waiting(agent)).items,[])
 await call(second,'demo_thread($1,$2)',[w,mira]);await assert.rejects(call(agent,'demo_thread($1,$2)',[w,mira]),denied);assert.equal(await count("public.access_history where subject=$1 and event='lead assigned' and actor=$2",[id,ids[second]]),1)
 // A chat of another agent is never listed or handed over. Nor is one without a lead, or in another workspace.
 assert.equal(await pick(second,arjun),'taken');await call(agent,'demo_thread($1,$2)',[w,arjun])
 const other=await call(owner,"create_workspace('Second School')");await allow(owner,true,other);await assert.rejects(pick(agent,mira,other),denied);await assert.rejects(waiting(agent,other),denied);await assert.rejects(pick(agent,randomUUID()),denied)
 await assign(id,null);await db.query('update crm_fake.threads set lead_id=null where id=$1',[mira]);assert.deepEqual((await waiting(agent)).items,[]);await assert.rejects(pick(agent),denied);await db.query('update crm_fake.threads set lead_id=$2 where id=$1',[mira,id])
 // Off again, and closed.
 await allow(owner,false);assert.deepEqual(await waiting(agent),{allowed:false,items:[]});await assert.rejects(pick(agent),denied);await allow(owner,true)
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await assert.rejects(pick(agent),denied);await assert.rejects(waiting(agent),denied);await assert.rejects(allow(owner,false),closed)
 }finally{await db.close()}
})
