import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,operatorDemo,people,applicants} from '../server/demo.ts'
import {simulatorRound,tidy} from '../server/automation.ts'

type Meter={resource:string,used:number,held:number,left:number,limit:number|null,shared:boolean,highest:boolean,request:{state:string,why:string,answer:string|null,granted:number|null}|null}
type Usage={zone:string,resets:string,campaigns:number,meters:Meter[],counts:{name:string,used:number|null,limit:number|null}[]}
type Home={waiting:number|null,overdue:number,due:number,fresh:number,setup:Record<string,boolean>|null,sending:Meter|null}
type Queue={limits:{id:string,workspace:string,name:string,why:string,resource:string,limit:number,highest:number}[],health:{waiting:number,failed:number,oldest_seconds:number|null,queued:number,held:number,unconfirmed:number,shared:{resource:string,limit:number,used:number,held:number}[],workspaces:Record<string,number>}}
const {owner,manager,agent,analyst,operator}=people,denied={code:'42501'},stale={code:'P0001'},invalid={code:'22023'},closed={code:'55000'}
async function setup(){
 const demo=await demoDatabase(),{db,call,workspace:w}=demo,waiting=await operatorDemo(demo)
 const home=(who=owner,id=w)=>call<Home>(who,'home_overview($1)',[id]),usage=(who=owner,id=w)=>call<Usage>(who,'usage_overview($1)',[id])
 const meter=async(kind='outbound',who=owner,id=w)=>(await usage(who,id)).meters.find(m=>m.resource===kind)!
 const ask=async(kind:string|null='outbound',why:string|null='Admissions week',who=owner,id=randomUUID(),space=w)=>{await call(who,'ask_limit($1,$2,$3,$4)',[space,id,kind,why]);return id}
 const decide=(id:string,units:number|null,reason:string|null=null,who=operator,space=w)=>call(who,'decide_limit($1,$2,$3,$4)',[space,id,units,reason])
 const reserve=async(space=w,kind='outbound',n=1,id=randomUUID())=>(await db.query<{v:string}>('select crm_fake.reserve($1,$2,$3,$4) v',[space,kind,id,n])).rows[0].v
 const campaigns=async(space=w)=>Number((await db.query<{v:number}>('select crm_fake.campaign_units($1) v',[space])).rows[0].v)
 const count=async(sql:string,args:unknown[]=[])=>(await db.query<{n:number}>('select count(*)::int n from '+sql,args)).rows[0].n
 const queue=()=>call<Queue>(operator,'operator_queue()'),events=async()=>(await db.query<{event:string}>("select event from public.access_history where tenant_id=$1 and event like '%limit%' order by occurred_at",[w])).rows.map(r=>r.event)
 return {...demo,waiting,home,usage,meter,ask,decide,reserve,campaigns,count,queue,events}
}
test('a chat without a lead waits too, for people who see every chat, and an erased one never does',async()=>{
 const {db,call,home,workspace:w}=await setup()
 try{
 const report=async(who=owner)=>(await call<{unanswered:number}>(who,'workspace_report($1,7)',[w])).unanswered
 const one=async(sql:string)=>(await db.query<{id:string}>(sql,[w])).rows[0].id
 await db.query("update crm_fake.threads set lead_id=null where tenant_id=$1 and lead_id=(select id from public.leads where tenant_id=$1 and name='Arjun Example')",[w])
 assert.equal((await home()).waiting,4);assert.equal(await report(),4)
 for(const who of [manager,agent]){assert.equal((await home(who)).waiting,3);assert.equal(await report(who),3)}
 // Narrowed to one person, the report is about leads only.
 const by=await call<{unanswered:number}>(owner,'lead_report($1,7,$2,null)',[w,await one("select assigned id from public.leads where tenant_id=$1 and name='Mira Example'")]);assert.equal(by.unanswered,3)
 const lead=(await db.query<{id:string,version:number}>("select id,version from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0]
 await call(owner,'erase_lead($1,$2,$3)',[w,lead.id,lead.version])
 assert.equal((await home()).waiting,3);assert.equal(await report(),3)
 }finally{await db.close()}
})
test('Home counts only leads the caller can see, in the workspace time zone',async()=>{
 const {db,ids,call,home,workspace:w,waiting}=await setup()
 const task=(lead:string,at:string)=>db.query(`insert into public.tasks(tenant_id,id,lead_id,title,due_at,created_by) select tenant_id,gen_random_uuid(),id,'Call',${at},$2 from public.leads where tenant_id=$3 and name=$1`,[lead,ids[owner],w])
 try{
 // Pick a zone where neither edge of the day is close, so the test does not depend on the clock.
 const zone=(await db.query<{z:string}>("select z from unnest(array['Asia/Kolkata','America/New_York','Pacific/Auckland']) z where extract(hour from now() at time zone z) between 3 and 20 limit 1")).rows[0].z
 await call(owner,'save_workspace_settings($1,$2,90)',[w,zone])
 await call(owner,'capture_lead($1,$2,$3,null,null,null)',[w,randomUUID(),'Hidden Example'])
 await task('Mira Example',"now()-interval '1 hour'");await task('Arjun Example',"now()+interval '1 minute'");await task('Sana Example',"now()+interval '26 hours'");await task('Hidden Example',"now()-interval '1 day'")
 const day=(h:Home)=>[h.waiting,h.overdue,h.due,h.fresh]
 assert.deepEqual(day(await home()),[4,2,1,6]);for(const who of [manager,agent])assert.deepEqual(day(await home(who)),[4,1,1,5]);assert.deepEqual(day(await home(analyst)),[null,1,1,5])
 assert.equal((await home()).waiting,(await call<{unanswered:number}>(owner,'workspace_report($1,7)',[w])).unanswered)
 for(const who of [manager,agent,analyst]){const h=await home(who);assert.equal(h.setup,null);assert.equal(h.sending,null)}
 // The day starts at midnight where the shop is, not in UTC.
 const edge=(n:string)=>db.query(`update public.leads set created_at=((now() at time zone $1)::date::timestamp at time zone $1)+$2::interval where name='Mira Example'`,[zone,n])
 await edge('-1 second');assert.equal((await home()).fresh,5);await edge('0');assert.equal((await home()).fresh,6)
 // A reply by a person, a finished chat and an opt-out no longer wait.
 const mira=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w])
 await call(agent,'demo_reply($1,$2,$3,$4)',[w,mira,randomUUID(),'Yes']);assert.equal((await home()).waiting,3)
 // An agent without leads sees nothing.
 for(const {id,version} of (await db.query<{id:string,version:number}>('select id,version from public.leads where tenant_id=$1 and assigned is not null',[w])).rows)await call(owner,'assign_lead($1,$2,$3,null)',[w,id,version]);assert.deepEqual(day(await home(agent)),[0,0,0,0])
 for(const [who,space] of [[owner,waiting[0]],[applicants.sunrise,w],[operator,w],[owner,randomUUID()]] as const)await assert.rejects(home(who,space),denied)
 await call(owner,'remove_agent($1,$2,false)',[w,ids[agent]]);await assert.rejects(home(agent),denied)
 }finally{await db.close()}
})
test('the setup list reads real state',async()=>{
 const {db,call,home,waiting:[w]}=await setup(),who=applicants.sunrise
 const done=async()=>Object.entries((await home(who,w)).setup!).filter(s=>s[1]).map(s=>s[0]).sort()
 try{
 assert.deepEqual(await done(),['lead'])
 await call(who,"invite_agent($1,'new@demo.test')",[w]);assert.deepEqual(await done(),['lead','team'])
 await call(who,'remove_agent($1,(select member_id from team_roster($1) where pending),true)',[w]);assert.deepEqual(await done(),['lead']);await call(who,"invite_agent($1,'new@demo.test')",[w])
 await call(who,'save_fields($1,0,$2)',[w,JSON.stringify([{label:'Course',kind:'text'}])]);assert.deepEqual(await done(),['fields','lead','team'])
 const id=randomUUID();await call(who,"save_template($1,$2,null,'offer','en','marketing','Hello','{}')",[w,id]);await call(who,'submit_template($1,$2,0)',[w,id]);assert.ok(!(await done()).includes('template'))
 await db.query('select crm_fake.review_templates()');assert.ok((await done()).includes('template'))
 const flow=randomUUID();await call(who,"save_workflow($1,$2,null,'Flow',$3)",[w,flow,JSON.stringify({trigger:{type:'created'},steps:[{id:'a',type:'tag',tag:'new'}]})]);assert.ok(!(await done()).includes('automation'))
 await call(who,'publish_workflow($1,$2,0)',[w,flow]);assert.ok((await done()).includes('automation'))
 await call(operator,'decide_workspace($1,$2,null,1)',[w,'approve']);assert.equal((await done()).length,6)
 }finally{await db.close()}
})
test('usage shows what reserve will really allow, and limits that really exist',async()=>{
 const {db,call,usage,meter,reserve,campaigns,workspace:w,waiting:[other],home}=await setup()
 try{
 for(const who of [manager,agent,analyst,operator,applicants.sunrise])await assert.rejects(usage(who),denied)
 const first=await usage();assert.equal(first.resets,'5:30 am');assert.equal(first.zone,'Asia/Kolkata')
 assert.deepEqual(first.meters.map(m=>[m.resource,m.used,m.held,m.left,m.limit]),[['outbound',0,0,50,50],['automation',0,0,100,100]])
 const id=randomUUID();await reserve(w,'outbound',3,id);await db.query("select crm_fake.resolve_capacity($1,'outbound',$2,'settled')",[w,id])
 // Units held since an earlier day still count. Units used on an earlier day do not.
 await reserve(w,'outbound',2);await db.exec("insert into crm_fake.quota_windows(resource,tenant_id,period,policy_at,committed,reserved) select 'outbound',t,current_date-3,max(p.effective_at),9,4 from crm_fake.capacity_policy p,(values(null::uuid),((select id from public.tenants where name='Demo Academy'))) v(t) where p.resource='outbound' group by t")
 const m=await meter();assert.deepEqual([m.used,m.held,m.left],[3,6,41]);assert.equal(Number((await usage()).campaigns),await campaigns());assert.equal(await campaigns(),31);assert.deepEqual((await home()).sending!.left,41)
 assert.equal(await reserve(w,'outbound',42),'tenant_limit')
 // Another workspace using the shared limit leaves less for this one.
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),60,50)");await reserve(other,'outbound',45)
 const tight=await meter();assert.deepEqual([tight.left,tight.shared],[6,true]);assert.equal(await reserve(w,'outbound',7),'global_limit');assert.equal(await reserve(w,'outbound',6),'reserved');assert.equal((await meter()).left,0)
 // Every number shown is the one enforced.
 const limit=async(name:string)=>(await usage()).counts.find(c=>c.name===name)!
 for(const [name,add] of [['keys',()=>call(owner,"create_api_key($1,'Form','{leads:write}',30)",[w])],['webhooks',()=>call(owner,"create_webhook($1,'https://hooks.example.com','{lead.created}')",[w])]] as const){
   const most=(await limit(name)).limit!;for(let i=0;i<most;i++)await add()
   assert.equal((await limit(name)).used,most);await assert.rejects(add(),invalid)
 }
 const rows=(n:number)=>JSON.stringify(Array.from({length:n},(_,i)=>({label:'Field '+i,kind:'text'}))),fields=(await limit('fields')).limit!
 await assert.rejects(call(owner,'save_fields($1,0,$2)',[w,rows(fields+1)]),invalid);await call(owner,'save_fields($1,0,$2)',[w,rows(fields)]);assert.equal((await limit('fields')).used,fields)
 assert.deepEqual([(await limit('leads')).used,(await limit('leads')).limit,(await limit('stages')).used],[5,null,4])
 // Without a policy nothing can be used, and the page says so.
 await db.exec('truncate crm_fake.quota_windows,crm_fake.capacity_policy cascade');const none=await meter();assert.deepEqual([none.limit,none.left,none.highest],[null,0,true])
 }finally{await db.close()}
})
test('asking for a higher limit: owner only, one open request, taken once',async()=>{
 const {db,ids,as,ask,meter,decide,count,events,queue,workspace:w,waiting:[other]}=await setup()
 try{
 for(const who of [manager,agent,analyst,operator,applicants.sunrise])await assert.rejects(ask('outbound','More',who),denied)
 for(const [kind,why] of [['outbound',''],['outbound','  '],['outbound',null],['outbound','x'.repeat(301)],['outbound','a\nb'],['leads','More'],[null,'More']] as const)await assert.rejects(ask(kind,why),invalid)
 const id=await ask('outbound',' Admissions week ');await ask('outbound','Admissions week',owner,id);assert.equal(await count('crm_fake.limit_requests'),1);assert.deepEqual(await events(),['higher daily message limit requested'])
 await assert.rejects(ask('outbound','Something else',owner,id),stale);await assert.rejects(ask(),stale)
 // Another meter is separate, and so is another workspace.
 await ask('automation','More bots');await ask('outbound','Exams',applicants.sunrise,randomUUID(),other)
 assert.deepEqual((await queue()).limits.map(l=>[l.name,l.resource,l.why,l.limit,l.highest]),[['Demo Academy','outbound','Admissions week',50,100],['Demo Academy','automation','More bots',100,200],['Sunrise Tuition','outbound','Exams',50,100]])
 assert.equal((await meter()).request!.state,'open')
 await decide(id,null,'Not this week');assert.deepEqual([(await meter()).request!.state,(await meter()).request!.answer,(await meter()).limit],['declined','Not this week',50])
 // After an answer the owner can ask again. At the highest limit there is nothing to ask for.
 const again=await ask();await decide(again,100);assert.equal((await meter()).highest,true);await assert.rejects(ask(),invalid)
 for(const who of [owner,operator])for(const sql of ['select 1 from crm_fake.limit_requests','select 1 from crm_fake.workspace_limits',`insert into crm_fake.workspace_limits(tenant_id,resource,units) values('${w}','outbound',99)`,"select crm_fake.meter(null,'outbound')"])await assert.rejects(as(ids[who],tx=>tx.query(sql)),denied)
 }finally{await db.close()}
})
test('the operator decides once, within the shared limit, and it is recorded',async()=>{
 const {db,ids,ask,meter,decide,events,campaigns,reserve,queue,count,workspace:w,waiting:[other]}=await setup()
 try{
 const id=await ask()
 for(const who of [owner,manager,agent,analyst])await assert.rejects(decide(id,80,null,who),denied)
 await assert.rejects(decide(randomUUID(),80),denied);await assert.rejects(decide(id,80,null,operator,other),denied)
 for(const [units,reason] of [[null,null],[80,'Both'],[50,null],[0,null],[-1,null],[101,null],[null,'x'.repeat(301)],[null,'a\nb']] as const)await assert.rejects(decide(id,units,reason),invalid)
 assert.equal((await meter()).limit,50)
 await decide(id,80);await decide(id,80);await assert.rejects(decide(id,90),stale);await assert.rejects(decide(id,null,'No'),stale)
 const second=randomUUID();await db.query("insert into auth.users values($1,'second@demo.test',now())",[second]);await db.query('insert into crm_fake.operators(user_id) values($1)',[second]);ids['second@demo.test']=second
 await assert.rejects(decide(id,80,null,'second@demo.test'),stale)
 assert.deepEqual(await events(),['higher daily message limit requested','daily message limit raised to 80 by operator']);assert.equal((await queue()).limits.length,0)
 // Every reader agrees: replies, campaigns and the page. Only this workspace and this meter changed.
 assert.deepEqual([(await meter()).limit,(await meter()).left,await campaigns(),await campaigns(other)],[80,80,64,40]);assert.equal((await meter('automation')).limit,100)
 assert.equal(await reserve(w,'outbound',81),'tenant_limit');const all=await Promise.all(Array.from({length:90},()=>reserve()))
 assert.equal(all.filter(x=>x==='reserved').length,80);assert.equal(all.filter(x=>x==='tenant_limit').length,10)
 // The limit shared by everyone still wins, also when it is lowered later.
 assert.equal(await reserve(other,'outbound',21),'global_limit');assert.equal(await reserve(other,'outbound',20),'reserved');assert.equal(await reserve(other),'global_limit')
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),60,30)");assert.equal((await meter()).limit,60);await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),0,0)");assert.equal((await meter()).limit,0)
 // A standard limit above the raised one applies to everyone.
 await db.exec("insert into crm_fake.capacity_policy values('outbound',clock_timestamp(),500,200)");assert.equal((await meter()).limit,200)
 assert.equal(await count('crm_fake.workspace_limits'),1)
 }finally{await db.close()}
})
test('the operator can bring a raised limit down, never below the standard one',async()=>{
 const {db,ask,meter,decide,events,queue,reserve,workspace:w,call}=await setup()
 const lower=(units:number|null,was:number|null,who=operator,kind='outbound',space=w)=>call(who,'lower_limit($1,$2,$3,$4)',[space,kind,units,was])
 const raised=async()=>(await call<{raised:{workspace:string,resource:string,limit:number,standard:number}[]}>(operator,'operator_queue()')).raised.map(r=>[r.workspace,r.resource,r.limit,r.standard])
 try{
 assert.deepEqual(await raised(),[]);await decide(await ask(),80);assert.deepEqual(await raised(),[[w,'outbound',80,50]])
 for(const who of [owner,manager,agent,analyst])await assert.rejects(lower(60,80,who),denied)
 await assert.rejects(lower(60,80,operator,'outbound',randomUUID()),denied)
 for(const [units,was,kind] of [[49,80,'outbound'],[80,80,'outbound'],[90,80,'outbound'],[null,80,'outbound'],[60,null,'outbound'],[60,80,'other'],[-1,80,'outbound']] as const)await assert.rejects(lower(units,was,operator,kind),invalid)
 await assert.rejects(lower(60,70),stale);assert.equal((await meter()).limit,80)
 assert.equal(await reserve(w,'outbound',65),'reserved')
 await lower(60,80);await lower(60,80);assert.deepEqual([(await meter()).limit,(await meter()).left],[60,0]);assert.equal(await reserve(),'tenant_limit')
 await lower(50,60);assert.deepEqual(await raised(),[]);assert.equal((await meter()).limit,50)
 assert.deepEqual((await events()).slice(-2),['daily message limit lowered to 60 by operator','daily message limit lowered to 50 by operator'])
 // The owner can ask again, and the raise counts.
 await decide(await ask(),70);assert.equal((await meter()).limit,70);assert.equal((await queue()).limits.length,0)
 }finally{await db.close()}
})
test('a raised automation limit is used when automations start',async()=>{
 const {db,call,ask,decide,count,meter,workspace:w}=await setup()
 try{
 const flow=randomUUID();await call(owner,"save_workflow($1,$2,null,'Flow',$3)",[w,flow,JSON.stringify({trigger:{type:'created'},steps:[{id:'a',type:'tag',tag:'new'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 await db.exec("insert into crm_fake.capacity_policy values('automation',clock_timestamp(),10,1)")
 const add=async(n:number)=>{for(let i=0;i<n;i++)await call(owner,'capture_lead($1,$2,$3,null,null,null)',[w,randomUUID(),'Lead '+i]);await simulatorRound(db as never)}
 await add(2);assert.equal(await count("crm_fake.runs where reason is distinct from 'limit'"),1)
 await decide(await ask('automation'),3);await add(4);assert.equal(await count("crm_fake.runs where reason is distinct from 'limit'"),3);assert.equal((await meter('automation')).left,0)
 }finally{await db.close()}
})
test('closed and paused workspaces, and deletion',async()=>{
 const {db,call,ask,decide,queue,home,usage,count,meter,workspace:w}=await setup()
 try{
 const id=await ask();await decide(await ask('automation'),150)
 await call(owner,'request_activation($1)',[w]);await call(operator,'decide_workspace($1,$2,null,1)',[w,'approve']);await call(operator,"decide_workspace($1,'restrict','Complaints',2)",[w])
 // A higher limit does not end a pause.
 await decide(id,70);const mira=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w]);assert.equal(await call(owner,'demo_reply($1,$2,$3,$4)',[w,mira,randomUUID(),'Hi']),'blocked')
 const late=await ask('automation');await call(owner,"close_workspace($1,'Demo Academy')",[w])
 assert.equal((await queue()).limits.length,0);assert.equal((await queue()).health.workspaces.closed,1);await assert.rejects(decide(late,160),closed);await assert.rejects(ask(),closed);assert.equal((await meter('automation')).limit,150)
 await home();await usage();await assert.rejects(home(agent),denied)
 await call(owner,'reopen_workspace($1)',[w]);assert.equal((await queue()).limits.length,1);assert.equal((await meter()).limit,70)
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
 assert.equal((await tidy(db as never)).deleted,w);assert.equal(await count('crm_fake.workspace_limits'),0);assert.equal(await count('crm_fake.limit_requests'),0)
 }finally{await db.close()}
})
test('system health is counts only',async()=>{
 const {db,ids,call,queue,ask,workspace:w}=await setup()
 try{
 const mira=await call<string>(owner,"(select thread_id from demo_inbox($1) where lead_name='Mira Example')",[w]),say=(text:string)=>call(agent,'demo_reply($1,$2,$3,$4)',[w,mira,randomUUID(),text])
 assert.deepEqual((({shared:_,workspaces:__,...rest})=>rest)((await queue()).health),{waiting:0,failed:0,oldest_seconds:null,queued:0,held:0,unconfirmed:0})
 await say('/timeout');await simulatorRound(db as never);await say('Secret words')
 for(let i=0;i<3;i++)await db.query("select crm_fake.ingest(phone,gen_random_uuid(),contact,'text','Hidden question',now()) from crm_fake.threads where id=$1",[mira])
 await db.exec("update crm_fake.jobs set queued_at=now()-interval '10 minutes' where finished_at is null;update crm_fake.jobs set failed_at=now(),failure='lease_expired' where (tenant_id,inbound_id)=(select tenant_id,inbound_id from crm_fake.jobs where finished_at is null limit 1)")
 await ask()
 const q=await queue(),h=q.health;assert.deepEqual([h.waiting,h.failed,h.queued,h.held,h.unconfirmed],[2,1,1,2,1]);assert.ok(h.oldest_seconds!>=600&&h.oldest_seconds!<700)
 assert.deepEqual(h.shared,[{resource:'outbound',limit:100,used:0,held:2},{resource:'automation',limit:200,used:0,held:0}]);assert.deepEqual(h.workspaces,{demo:1,requested:2})
 const text=JSON.stringify(q);for(const secret of ['Mira','Secret','Hidden','@demo.test','+91',...Object.values(ids)])assert.ok(!text.includes(secret),secret)
 }finally{await db.close()}
})
