import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

type Note={id:string,body:string,author:string,at:string,can_remove:boolean}
type Page={items:{id:string,at:string}[],notes:Note[],more:boolean,reply:string}
const {owner,manager,agent,analyst}=people,denied={code:'42501'},invalid={code:'22023'}
async function setup(){
 const demo=await demoDatabase(),{db,call,workspace:w}=demo
 const find=(name:string)=>call<string>(owner,'(select thread_id from demo_inbox($1) where lead_name=$2)',[w,name])
 const lead=(name:string)=>call<string>(owner,'(select id from leads where name=$1)',[name])
 const add=(who:string,thread:string,body:string|null,request:string|null=randomUUID(),space=w)=>call(who,'add_conversation_note($1,$2,$3,$4)',[space,thread,request,body])
 const remove=(who:string,thread:string,id:string,space=w)=>call(who,'remove_conversation_note($1,$2,$3)',[space,thread,id])
 const view=(who:string,thread:string,from?:Page)=>from?call<Page>(who,'demo_thread($1,$2,$3,$4)',[w,thread,from.items[0].at,from.items[0].id]):call<Page>(who,'demo_thread($1,$2)',[w,thread])
 const count=async(from:string,args:unknown[]=[])=>(await db.query<{n:number}>('select count(*)::int n from '+from,args)).rows[0].n
 return {...demo,w,find,lead,add,remove,view,count}
}
test('the right people add and remove notes, and a retry adds one',async()=>{
 const {db,ids,call,w,find,lead,add,remove,view,count}=await setup()
 try{
 const mira=await find('Mira Example'),arjun=await find('Arjun Example'),first=randomUUID(),second=randomUUID()
 await add(agent,mira,'  secret-one  ',first);await add(agent,mira,'secret-one',first)
 const mine=(await view(agent,mira)).notes;assert.equal(mine.length,1)
 assert.deepEqual([mine[0].id,mine[0].body,mine[0].author,mine[0].can_remove],[first,'secret-one','You',true])
 await add(manager,mira,'x'.repeat(2000),second)
 const seen=(await view(agent,mira)).notes;assert.deepEqual(seen.map(n=>[n.author,n.can_remove]),[['You',true],['Manager',false]])
 assert.ok((await view(manager,mira)).notes.every(n=>n.can_remove));assert.equal((await view(agent,arjun)).notes.length,0)
 // The same request cannot carry another text, conversation or author.
 await assert.rejects(add(agent,mira,'other',first),invalid);await assert.rejects(add(agent,arjun,'secret-one',first),invalid);await assert.rejects(add(owner,mira,'secret-one',first),invalid)
 for(const body of ['',' ',null,'x'.repeat(2001)])await assert.rejects(add(agent,mira,body),invalid)
 await assert.rejects(add(agent,mira,'x',null),invalid)
 // Roles, unknown ids, another workspace and the tables themselves.
 await assert.rejects(add(analyst,mira,'x'),denied);await assert.rejects(remove(analyst,mira,first),denied);await assert.rejects(remove(agent,mira,second),denied)
 await assert.rejects(remove(owner,arjun,first),denied);await assert.rejects(remove(owner,mira,randomUUID()),denied)
 const other=await call<string>(owner,"create_workspace('Second School')")
 await assert.rejects(add(owner,mira,'x',randomUUID(),other),denied);await assert.rejects(remove(owner,mira,first,other),denied)
 await assert.rejects(call(agent,'(select count(*) from crm_fake.thread_notes)'),denied)
 // Removing erases the text. Repeating it, or a late retry of the note, changes nothing.
 await remove(agent,mira,first);await remove(manager,mira,first);await add(agent,mira,'secret-one',first)
 assert.deepEqual((await view(owner,mira)).notes.map(n=>n.id),[second]);assert.equal(await count("crm_fake.thread_notes n where to_jsonb(n)::text like '%secret%'"),0)
 await remove(manager,mira,second);assert.equal(await count('crm_fake.thread_notes where body is not null'),0)
 const history=(await db.query<{event:string}>("select event from public.access_history where event like 'conversation note%' order by occurred_at")).rows.map(r=>r.event)
 assert.deepEqual(history,['added','added','removed','removed'].map(e=>'conversation note '+e));assert.equal(await count("public.access_history h where to_jsonb(h)::text like '%secret%'"),0)
 // An unconfirmed email address has no access.
 const confirmed=(value:string)=>db.query(`update auth.users set email_confirmed_at=${value} where id=$1`,[ids[owner]])
 await add(owner,mira,'mine',randomUUID());const held=(await view(owner,mira)).notes[0].id
 await confirmed('null');await assert.rejects(add(owner,mira,'x'),denied);await assert.rejects(remove(owner,mira,held),denied);await confirmed('now()')
 // Someone who loses the lead loses its notes, their own included. A manager of another team never had them.
 const last=randomUUID();await add(agent,mira,'last',last)
 await call(owner,'set_access($1,$2,$3,$4)',[w,ids[manager],'manager','south'])
 await assert.rejects(add(manager,mira,'x'),denied);await assert.rejects(remove(manager,mira,last),denied);await assert.rejects(view(manager,mira),denied)
 const id=await lead('Mira Example'),version=(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version
 await call(owner,'assign_lead($1,$2,$3,null)',[w,id,version])
 await assert.rejects(add(agent,mira,'x'),denied);await assert.rejects(remove(agent,mira,last),denied);await remove(owner,mira,last)
 }finally{await db.close()}
})
test('every page returns the notes of its own time span',async()=>{
 const {db,ids,w,find,add,view}=await setup()
 try{
 const mira=await find('Mira Example'),all:string[]=[]
 const note=async(id:string,at:string)=>{await db.query('insert into crm_fake.thread_notes(tenant_id,id,thread_id,author,at,body) values($1,$2,$3,$4,$5,$6)',[w,id,mira,ids[agent],at,'Note']);all.push(id)}
 const walk=async()=>{
   const pages=[await view(agent,mira)];while(pages[0].more)pages.unshift(await view(agent,mira,pages[0]))
   const got=pages.flatMap(p=>p.notes.map(n=>n.id));assert.equal(new Set(got).size,got.length);assert.deepEqual([...got].sort(),[...all].sort())
   const times=pages.flatMap(p=>p.notes.map(n=>Date.parse(n.at)));assert.deepEqual(times,[...times].sort((a,b)=>a-b))
   return pages
 }
 // 120 older messages. Many share one time, and page edges fall inside such a group.
 await db.query(`with added as (insert into crm_fake.inbound(tenant_id,phone,external_id,contact,kind,body,occurred_at)
   select h.tenant_id,h.phone,gen_random_uuid(),h.contact,'text','Old '||n,date_trunc('second',now())+interval '0.123456 seconds'-make_interval(hours=>1+n/40) from crm_fake.threads h,generate_series(1,120) n where h.id=$1 returning tenant_id,id)
   insert into crm_fake.messages(tenant_id,thread_id,inbound_id) select tenant_id,$1,id from added`,[mira])
 assert.equal((await walk()).length,3)
 // Notes at, one microsecond before and one after every message time, plus before the first and after the last.
 const {rows}=await db.query<{at:string}>('select distinct (i.occurred_at+make_interval(secs=>d*0.000001))::text at from crm_fake.messages m join crm_fake.inbound i on i.id=m.inbound_id,generate_series(-1,1) d where m.thread_id=$1',[mira])
 for(const {at} of rows)await note(randomUUID(),at)
 await note(randomUUID(),'2020-01-01T00:00:00Z');const now=randomUUID();await add(agent,mira,'Now',now);all.push(now)
 let pages=await walk();assert.ok(pages.every(p=>p.notes.length))
 // Far more notes than a page of messages, all between two pages.
 const edge=pages[2].items[0].at
 for(let i=0;i<130;i++)await note(randomUUID(),new Date(Date.parse(edge)-1000-i).toISOString())
 pages=await walk();assert.deepEqual(pages.map(p=>p.items.length),[21,50,50])
 for(const p of pages)assert.ok(p.items.every(i=>!all.includes(i.id)))
 // With no messages at all, everything is on the only page.
 await db.query('delete from crm_fake.automation_events');await db.query('delete from crm_fake.messages where thread_id=$1',[mira])
 pages=await walk();assert.deepEqual([pages.length,pages[0].items.length,pages[0].notes.length],[1,0,all.length])
 }finally{await db.close()}
})
test('a note is not a reply',async()=>{
 const {db,call,w,find,add,view,count}=await setup()
 try{
 const sana=await find('Sana Example'),flow=randomUUID()
 const row=()=>call<Record<string,unknown>>(owner,'(select to_jsonb(i) from demo_inbox($1) i where thread_id=$2)',[w,sana])
 const report=async()=>call(owner,'workspace_report($1,7)',[w])
 const say=async(body:string)=>{
   await db.query("select crm_fake.ingest(h.phone,gen_random_uuid(),h.contact,'text',$2,now()) from crm_fake.threads h where h.id=$1",[sana,body])
   await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');await runAutomations(db)
 }
 // A bot is waiting for an answer in this conversation, which is marked done.
 const graph={trigger:{type:'inbound',keyword:''},steps:[{id:'ask',type:'ask',text:'BBA or MBA?',options:[{label:'BBA',go:'end'},{label:'MBA',go:'fees'}]},{id:'fees',type:'message',text:'Fees start at 1 lakh.'}]}
 await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,flow,'Flow',JSON.stringify(graph)]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await say('Hello');assert.equal(await count("crm_fake.runs where state='asking'"),1)
 const table=async(name:string)=>(await db.query(`select to_jsonb(x)::text t from ${name} x order by 1`)).rows
 await call(owner,'finish_conversation($1,$2,$3,true)',[w,sana,(await row()).last_inbound])
 const watched=['crm_fake.threads','crm_fake.runs','crm_fake.outbound_intents','crm_fake.reservations','crm_fake.quota_windows','crm_fake.automation_events','crm_fake.webhook_deliveries','public.lead_activity']
 const state=async()=>[await row(),await report(),...await Promise.all(watched.map(table))]
 const before=await state();for(const who of [agent,manager,owner])await add(who,sana,'Team only')
 assert.deepEqual(await state(),before);assert.equal((await row()).done,true);assert.ok(!JSON.stringify(await row()).includes('Team only'))
 // Notes stay possible when replies are not.
 for(const [name,reply] of [['Kabir Example','opted_out'],['Riya Example','window_closed']]){
   const thread=await find(name);await add(agent,thread,'Called them');const page=await view(agent,thread);assert.deepEqual([page.reply,page.notes.length],[reply,1])
 }
 // The bot carries on with the customer's answer.
 await say('MBA');assert.equal(await count("crm_fake.outbound_intents where thread_id=$1 and body='Fees start at 1 lakh.'",[sana]),1)
 }finally{await db.close()}
})
test('notes follow the lead through clean-up, export, merging, erasure and closing',async()=>{
 const {db,call,w,find,lead,add,remove,view,count}=await setup()
 const text=(who:string,sql:string,args:unknown[])=>call(who,sql,args).then(v=>JSON.stringify(v))
 try{
 const mira=await find('Mira Example'),arjun=await find('Arjun Example'),one=await lead('Mira Example'),copy=randomUUID(),kept=randomUUID(),gone=randomUUID()
 await add(agent,mira,'zebra-kept',kept);await add(agent,mira,'zebra-gone',gone);await remove(agent,mira,gone);await add(agent,arjun,'lion')
 await db.exec("update crm_fake.thread_notes set at=now()-interval '400 days'");await db.query('select crm_fake.clean_up(500)')
 assert.equal((await view(agent,mira)).notes[0].body,'zebra-kept')
 assert.equal((await call<{conversation_notes:object[]}>(owner,'export_lead($1,$2)',[w,one])).conversation_notes.length,1)
 const file=await text(owner,'export_lead($1,$2)',[w,one]);assert.ok(file.includes('zebra-kept'));assert.ok(!/zebra-gone|lion/.test(file))
 const all=await text(owner,'export_workspace($1,null)',[w]);assert.ok(all.includes('zebra-kept')&&all.includes('lion'))
 // Merged into another record, the conversation brings its notes along.
 const number='+919811112222';await db.query('update public.leads set phone=$2 where id=$1',[one,number]);await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,copy,'Mira Copy',number])
 const {rows}=await db.query<{id:string,version:number}>('select id,version from public.leads where phone=$1',[number])
 await call(owner,'merge_leads($1,$2,$3)',[w,copy,JSON.stringify(Object.fromEntries(rows.map(r=>[r.id,r.version])))])
 assert.ok((await text(owner,'export_lead($1,$2)',[w,copy])).includes('zebra-kept'));assert.equal((await view(owner,mira)).notes.length,1)
 const version=(await db.query<{version:number}>('select version from public.leads where id=$1',[copy])).rows[0].version
 await call(owner,'erase_lead($1,$2,$3)',[w,copy,version])
 assert.equal(await count("crm_fake.thread_notes n where to_jsonb(n)::text like '%zebra%'"),0);assert.equal((await view(owner,mira)).notes.length,0);assert.equal((await view(agent,arjun)).notes.length,1)
 // A closed workspace takes no new notes. The owner can still remove one.
 await call(owner,'close_workspace($1,$2)',[w,'Demo Academy'])
 await assert.rejects(add(owner,arjun,'x'),{code:'55000'});await assert.rejects(add(agent,arjun,'x'),denied)
 await remove(owner,arjun,(await view(owner,arjun)).notes[0].id)
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
 assert.equal((await db.query<{v:string}>('select crm_fake.delete_closed() v')).rows[0].v,w);assert.equal(await count('crm_fake.thread_notes'),0)
 }finally{await db.close()}
})
test('notes need a real person and real words',async()=>{
 const {db,call,workspace:w}=await demoDatabase(),{owner}=people
 try{
 const thread=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w])
 const add=(note:string)=>call(owner,'add_conversation_note($1,$2,$3,$4)',[w,thread,randomUUID(),note])
 await assert.rejects(add('\n\n'),{code:'22023'})
 const lead=(await db.query<{id:string,version:number}>("select id,version from public.leads where name='Mira Example'")).rows[0]
 await call(owner,'erase_lead($1,$2,$3)',[w,lead.id,lead.version]);await assert.rejects(add('Back again'),{code:'22023'})
 }finally{await db.close()}
})
