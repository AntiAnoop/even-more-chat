import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {chatLink,cleanNumber,fitsCode} from '../shared/chat-link.ts'
import {qrPicture} from '../shared/qr.ts'

const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'}
type Item={kind:string,id:string,text:string,new:boolean}
const using=async(work:(d:Awaited<ReturnType<typeof demoDatabase>>)=>Promise<unknown>)=>{const d=await demoDatabase();try{await work(d)}finally{await d.db.close()}}

test('a chat nobody answered warns the right people, and an answer ends the warning',()=>using(async({db,call,workspace:w,ids})=>{
 const waiting=async(who:string)=>(await call<{items:Item[]}>(who,'my_notices($1)',[w])).items.filter(i=>i.kind==='waiting'),names=async(who:string)=>(await waiting(who)).map(i=>i.text).sort()
 for(const who of [owner,manager,agent])assert.deepEqual(await waiting(who),[])
 for(const who of [manager,agent,analyst,stranger]){await assert.rejects(call(who,'save_alerts($1,0,15,false)',[w]),denied);await assert.rejects(call(who,'alert_settings($1)',[w]),denied)}
 for(const n of [0,20,-15])await assert.rejects(call(owner,'save_alerts($1,0,$2,false)',[w,n]),bad)
 // One chat of the agent waits 40 minutes; every other chat is made done.
 const chat=(await db.query<{id:string,name:string,lead:string}>("select t.id,l.name,l.id lead from crm_fake.threads t join public.leads l on l.tenant_id=t.tenant_id and l.id=t.lead_id where t.tenant_id=$1 and l.assigned=$2 and not t.opted_out and exists(select from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.thread_id=t.id and i.kind='text') order by l.name limit 1",[w,ids[agent]])).rows[0]
 assert.ok(chat);await db.query('update crm_fake.threads set done_at=clock_timestamp() where tenant_id=$1 and id<>$2',[w,chat.id]);await db.query('update crm_fake.threads set done_at=null where id=$1',[chat.id])
 await db.query("update crm_fake.outbound_intents set created_at=clock_timestamp()-interval '2 days' where thread_id=$1",[chat.id])
 await db.query("update crm_fake.inbound i set occurred_at=clock_timestamp()-interval '40 minutes',received_at=clock_timestamp()-interval '40 minutes' from crm_fake.messages m where m.tenant_id=i.tenant_id and m.inbound_id=i.id and m.thread_id=$1",[chat.id])
 await call(owner,'save_alerts($1,0,60,false)',[w]);assert.deepEqual(await names(owner),[]);await assert.rejects(call(owner,'save_alerts($1,0,30,false)',[w]),stale)
 await call(owner,'save_alerts($1,1,30,false)',[w]);for(const who of [owner,agent])assert.deepEqual(await names(who),[chat.name]);assert.equal((await waiting(owner))[0].id,chat.id)
 assert.deepEqual(await names(analyst),[])
 // Somebody else's chat is not the agent's business.
 const l=(await db.query<{version:number}>('select version from public.leads where id=$1',[chat.lead])).rows[0]
 await call(owner,'assign_lead($1,$2,$3,null)',[w,chat.lead,l.version]);assert.deepEqual(await names(agent),[]);assert.deepEqual(await names(owner),[chat.name])
 // The bot's answer does not count, a person's does.
 const bot=randomUUID();await db.query("select crm_fake.reserve($1,'outbound',$2,1)",[w,bot]);await db.query("insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body) values($1,$2,$3,'Hello')",[w,bot,chat.id]);assert.deepEqual(await names(owner),[chat.name])
 await call(owner,'demo_reply($1,$2,$3,$4)',[w,chat.id,randomUUID(),'We are here']);assert.deepEqual(await names(owner),[])
}))
test('the summary counts yesterday by the clock of the workspace, and the notice comes at nine',()=>using(async({db,call,workspace:w,ids})=>{
 type Day={day:string,leads:number,wrote:number,replies:number,money:number|null,visits:number|null}
 const day=(who=owner)=>call<Day>(who,'day_summary($1)',[w]),first=await day();for(const who of [agent,analyst,stranger])await assert.rejects(day(who),denied);assert.equal(first.money,null)
 const zone=(await db.query<{z:string}>('select time_zone z from public.tenants where id=$1',[w])).rows[0].z,at=(offset:number,time:string)=>db.query<{t:string}>("select ((crm_fake.today($1)+$2::int+$3::time) at time zone $4)::text t",[w,offset,time,zone]).then(r=>r.rows[0].t)
 assert.equal(first.day,(await db.query<{d:string}>('select (crm_fake.today($1)-1)::text d',[w])).rows[0].d)
 // The first and last minute of yesterday count; the minutes around it do not.
 const leads=(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 order by id limit 4',[w])).rows,times=[await at(-1,'00:00'),await at(-1,'23:59'),await at(-2,'23:59'),await at(0,'00:00')]
 await db.query("update public.leads set created_at=now()-interval '20 days' where tenant_id=$1",[w]);for(const [i,l] of leads.entries())await db.query('update public.leads set created_at=$2 where id=$1',[l.id,times[i]]);assert.equal((await day()).leads,2)
 const thread=(await db.query<{id:string}>('select id from crm_fake.threads where tenant_id=$1 and lead_id is not null limit 1',[w])).rows[0].id,before=(await day()).wrote
 await db.query('update crm_fake.inbound i set occurred_at=$2,received_at=$2 from crm_fake.messages m where m.tenant_id=i.tenant_id and m.inbound_id=i.id and m.thread_id=$1',[thread,await at(-1,'12:00')]);assert.ok((await day()).wrote>=Math.max(1,before))
 // Recorded money counts only while Payments is on, and never when taken back.
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])]);assert.equal((await day()).money,0)
 const due=randomUUID(),entry=randomUUID(),y=first.day;await call(owner,'add_dues($1,$2,null,$3)',[w,leads[0].id,JSON.stringify([{id:due,title:'Fee',amount:500000,due_on:'2099-01-05'}])]);await call(owner,'record_payment($1,$2,$3,$4,$5,$6,$7,$8)',[w,entry,due,500000,'cash',null,y,false]);assert.equal((await day()).money,500000);await call(owner,'undo_payment($1,$2)',[w,entry]);assert.equal((await day()).money,0)
 const notice=async(who:string)=>(await call<{items:Item[]}>(who,'my_notices($1)',[w])).items.filter(i=>i.kind==='summary'),nine=(await db.query<{ok:boolean}>("select (clock_timestamp() at time zone $1)::time>='09:00' ok",[zone])).rows[0].ok
 assert.deepEqual(await notice(owner),[]);await call(owner,'save_alerts($1,0,null,true)',[w]);for(const who of [owner,manager])assert.deepEqual((await notice(who)).map(i=>i.text),nine?[y]:[]);assert.deepEqual(await notice(agent),[])
 // Whatever the hour of this test, one of these two places is past nine and one is not.
 const [late,early]=(await db.query<{a:string,b:string}>("select (select 'Etc/GMT'||to_char(-g,'SG99') from generate_series(-12,12) g where extract(hour from now() at time zone 'UTC'+make_interval(hours=>g)) between 10 and 22 limit 1) a,(select 'Etc/GMT'||to_char(-g,'SG99') from generate_series(-12,12) g where extract(hour from now() at time zone 'UTC'+make_interval(hours=>g)) between 0 and 7 limit 1) b")).rows.flatMap(r=>[r.a,r.b]).map(z=>z.replace(/([+-])\s*0?(\d)/,'$1$2').replace(/\s/g,''))
 await db.query('update public.tenants set time_zone=$2 where id=$1',[w,late]);assert.equal((await notice(owner)).length,1);await db.query('update public.tenants set time_zone=$2 where id=$1',[w,early]);assert.equal((await notice(owner)).length,0);assert.ok(ids)
}))
test('chat links are kept per workspace and count who used their words',()=>using(async({db,call,workspace:w})=>{
 type Links={number:string|null,version:number,links:{id:string,name:string,words:string,people:number}[]}
 const list=(who=owner)=>call<Links>(who,'chat_links($1)',[w]),add=(who:string,id:string,name:string,words:string)=>call(who,'add_chat_link($1,$2,$3,$4)',[w,id,name,words]),a=randomUUID(),b=randomUUID()
 assert.deepEqual(await list(),{number:null,version:0,links:[]});for(const who of [agent,analyst,stranger]){await assert.rejects(list(who),denied);await assert.rejects(add(who,a,'Shop','Hello'),denied);await assert.rejects(call(who,'remove_chat_link($1,$2)',[w,a]),denied)}
 await assert.rejects(call(manager,'save_chat_number($1,0,$2)',[w,'919876543210']),denied);for(const n of ['+919876543210','0987','abc'])await assert.rejects(call(owner,'save_chat_number($1,0,$2)',[w,n]),bad)
 await call(owner,'save_chat_number($1,0,$2)',[w,'919876543210']);await assert.rejects(call(owner,'save_chat_number($1,0,$2)',[w,'919876543211']),stale);assert.deepEqual(await call(owner,'alert_settings($1)',[w]),{wait:null,summary:false,version:1})
 for(let i=0;i<2;i++)await add(owner,a,'Shop','Hello');await add(manager,b,'Poster','Hello from the poster');await assert.rejects(add(owner,a,'Other','Hello'),stale);await assert.rejects(add(owner,randomUUID(),'Third','HELLO'),{code:'23505'});await assert.rejects(add(owner,randomUUID(),' ','x'),bad)
 // Three people write; the longer words win, capitals do not matter, and one person counts once.
 const phone=(await db.query<{phone:string}>('select phone from crm_fake.numbers where tenant_id=$1 limit 1',[w])).rows[0].phone,start=(await list()).links.map(l=>l.people),say=(who:string,text:string)=>db.query("select crm_fake.ingest($1,$2,$3,'text',$4,now())",[phone,randomUUID(),who,text]),[p,q,r]=[randomUUID(),randomUUID(),randomUUID()]
 await say(p,'Hello from the poster!');await say(q,'hello from the poster');await say(q,'Hello from the poster');await say(r,'  hello, are you open?');await say(r,'What about hello from the poster');assert.deepEqual((await list()).links.map((l,i)=>l.people-start[i]),[1,2])
 for(let i=0;i<2;i++)await call(owner,'remove_chat_link($1,$2)',[w,b]);assert.equal((await list()).links.length,1)
 for(let i=1;i<30;i++)await add(owner,randomUUID(),'Place '+i,'Words number '+i+'.');await assert.rejects(add(owner,randomUUID(),'More','More words'),{code:'54000'})
 for(const t of ['owner_settings','chat_links'])assert.equal((await db.query<{ok:boolean}>("select has_table_privilege('authenticated',$1,'select') ok",['crm_fake.'+t])).rows[0].ok,false)
}))
test('numbers are read as people type them, and the link and its picture are right',()=>{
 for(const [typed,want] of [['98765 43210','919876543210'],['+91 98765-43210','919876543210'],['098765 43210','919876543210'],['+1 (415) 555-0100','14155550100'],['0091 9876543210','919876543210'],['12345',null],['hello',null],['+',null],['',null]] as const)assert.equal(cleanNumber(typed),want,typed)
 assert.equal(chatLink('919876543210','Hi & नमस्ते?'),'https://wa.me/919876543210?text=Hi%20%26%20%E0%A4%A8%E0%A4%AE%E0%A4%B8%E0%A5%8D%E0%A4%A4%E0%A5%87%3F')
 const base='https://wa.me/919876543210?text=';assert.ok(fitsCode(base+'a'.repeat(287-base.length)));assert.ok(!fitsCode(base+'a'.repeat(288-base.length)));assert.ok(qrPicture(base+'a'.repeat(287-base.length),'').length>100)
})
