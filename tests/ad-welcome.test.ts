import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people,showcase} from '../server/demo.ts'
import {runAutomations,simulatorRound,tidy} from '../server/automation.ts'
import {workflows} from '../shared/automation.ts'

const {owner,manager,agent,analyst}=people,denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'},closed={code:'55000'}
const question='may_we_send_offers',asks={question,answers:['Yes','Yes, please']}
type Welcome={id:string,state:string,enabled:boolean,version:number,name:string,template_name:string|null,other:string|null}
type Arrival={id:string,permission:string|null,lead:string|null,state:string,welcome:{run:string,reason?:string,message?:string,note?:string,automation?:string}|null}
type Overview={forms:{id:string,version:number,permission:typeof asks|null,welcome:Welcome}[],recent:Arrival[]}
async function setup(){
 const demo=await demoDatabase(),{db,ids,call,workspace:w}=demo,form=randomUUID()
 const one=async<T>(sql:string,args:unknown[]=[])=>(await db.query<{v:T}>(sql,args)).rows[0]?.v
 const save=(permission:unknown,version:number|null,{id=form,on=true,label='Admissions'}={})=>call(owner,'save_ad_form($1,$2,$3,$4,$5,$6,null,$7)',[w,id,label,ids[agent],on,version,permission===null?null:JSON.stringify(permission)])
 const view=()=>call<Overview>(owner,'ad_overview($1)',[w]),mine=async()=>(await view()).forms.find(f=>f.id===form)!
 const arrival=async(id:string)=>(await view()).recent.find(r=>r.id===id)!
 // minutes: how long ago the customer pressed send.
 const arrive=(id:string,number:string|null,said?:unknown,minutes=0,to=form)=>one<string>("select crm_fake.receive_ad_lead($1,$2,$3,'Asha Example',$4,clock_timestamp()-make_interval(mins=>$5),'{}',$6) v",[w,to,id,number,minutes,JSON.stringify(said===undefined?{}:{[question]:said})])
 const lead=(number:string)=>one<string>('select id v from public.leads where phone=$1 order by created_at,id limit 1',[number])
 const consent=async(number:string)=>call<string>(owner,'lead_consent($1,$2)',[w,await lead(number)])
 const events=async(number:string)=>(await db.query<{action:string,evidence:string,actor:string|null,source:string}>('select action,evidence,actor,source from public.consent_events where phone=$1 order by seq',[number])).rows
 const template=async(name='welcome_note',body='Hello {{name}}, thank you for asking.')=>{const id=randomUUID();await call(owner,"save_template($1,$2,null,$3,'en','marketing',$4,$5)",[w,id,name,body,JSON.stringify({name:'Mira'})]);await call(owner,'submit_template($1,$2,0)',[w,id]);await db.query('select crm_fake.review_templates()');return id}
 const start=(t:string,version:number|null,{request=randomUUID(),who=owner,to=form,vars={name:{from:'name'}} as object}={})=>call(who,'start_ad_welcome($1,$2,$3,$4,$5,$6)',[w,to,request,version,t,JSON.stringify(vars)])
 const flows=async()=>workflows.parse(await call(owner,'list_workflows($1)',[w]))
 const sent=async(number:string)=>(await db.query<{state:string,body:string}>('select state,body from crm_fake.outbound_intents where phone=$1 and template_id is not null',[number])).rows
 const stop=async(number:string)=>{const contact=randomUUID();await db.query("select crm_fake.ingest(phone,gen_random_uuid(),$1,'opt_out','STOP',now()) from crm_fake.numbers where tenant_id=$2",[contact,w]);for(;;){const {rows}=await db.query('select crm_fake.finish(workspace,job,token) from crm_fake.claim_next()');if(!rows.length)break}await db.query('update crm_fake.threads set lead_id=$1 where contact=$2',[await lead(number),contact])}
 const record=async(number:string,given:boolean,proof='Signed form')=>call(owner,'record_consent($1,$2,$3,$4,$5)',[w,await lead(number),randomUUID(),given,proof])
 return {...demo,w,form,one,save,view,mine,arrival,arrive,lead,consent,events,template,start,flows,sent,stop,record}
}

test('the question about permission is checked, kept for older apps and can be taken away',async()=>{
 const {db,call,w,form,save,mine}=await setup()
 try{
 for(const bad of [[],'x',{question},{question:' ',answers:['Yes']},{question:'x'.repeat(201),answers:['Yes']},{question:'a\nb',answers:['Yes']},{question,answers:[]},{question,answers:['a','b','c','d','e','f']},{question,answers:['Yes',' yes ']},{question,answers:[' ']},{question,answers:[5]},{question,answers:['x'.repeat(61)]},{question:5,answers:['Yes']}])await assert.rejects(save(bad,null),invalid,JSON.stringify(bad))
 await save({question:` ${question} `,answers:[' Yes','Yes, please ']},null);await save(asks,null);assert.deepEqual((await mine()).permission,asks)
 // Apps from before this change send six or seven values. The question stays.
 await call(owner,"save_ad_form($1,$2,'Six',null,true,0)",[w,form]);await call(owner,"save_ad_form($1,$2,'Seven',null,true,1,'{}')",[w,form]);assert.deepEqual((await mine()).permission,asks)
 await assert.rejects(save(asks,0),stale)
 await save({},2);assert.equal((await mine()).permission,null)
 for(const who of [manager,agent,analyst])await assert.rejects(call(who,"save_ad_form($1,$2,'X',null,true,3,null,$3)",[w,form,JSON.stringify(asks)]),denied)
 }finally{await db.close()}
})
test('only a listed answer is a yes, with evidence and nobody\'s name on it',async()=>{
 const {db,call,w,save,arrive,consent,events,arrival,lead}=await setup()
 try{
 await save(asks,null)
 const cases:[unknown,string][]=[['yes','given'],['  YES, Please ','given'],['No','declined'],['yes!','declined'],['Yess','declined'],[undefined,'unanswered'],[null,'unanswered'],['  ','unanswered'],[true,'unclear'],[['Yes'],'unclear'],['Yes '.repeat(60),'unclear']]
 for(const [i,[said,verdict]] of cases.entries()){
   const number='+91981111000'+String(i).padStart(2,'0');assert.equal(await arrive('c'+i,number,said),'created')
   assert.equal((await arrival('c'+i)).permission,verdict,JSON.stringify(said));assert.equal(await consent(number),verdict==='given'?'granted':'unknown');assert.equal((await events(number)).length,verdict==='given'?1:0)
 }
 const first='+9198111100000',[proof]=await events(first)
 assert.deepEqual([proof.action,proof.actor,proof.source],['granted',null,'ad_form'])
 assert.equal(proof.evidence,'Ad form “Admissions”: “may_we_send_offers” Answer: “yes”. Submission c0')
 // A yes to another question is not a yes to this one.
 await db.query("select crm_fake.receive_ad_lead($1,(select id from crm_fake.ad_forms),'other','Asha','+919811119999',now(),'{}','{\"may_we_call\":\"Yes\"}')",[w]);assert.equal(await consent('+919811119999'),'unknown')
 // Everyone who may open the lead sees where it came from, and the export has it.
 const id=await lead(first);const seen=await call<{activity:{body:string,mine:boolean|null}[]}>(agent,'lead_detail($1,$2)',[w,id])
 assert.ok(seen.activity.some(a=>a.body.startsWith('Marketing consent recorded: Ad form')&&a.mine===null));assert.match(JSON.stringify(await call(owner,'export_lead($1,$2)',[w,id])),/Submission c0/)
 // The longest of everything still fits, and the answer is never cut.
 const long={question:'q'.repeat(200),answers:['A'.repeat(60)]},big=randomUUID();await save(long,null,{id:big,label:'F'.repeat(80)})
 await db.query("select crm_fake.receive_ad_lead($1,$2,$3,'Asha','+919811118888',now(),'{}',$4)",[w,big,'s'.repeat(100),JSON.stringify({[long.question]:long.answers[0]})]);const [e]=await events('+919811118888');assert.ok(e.evidence.length<=300&&e.evidence.includes('A'.repeat(60)),String(e.evidence.length))
 // Rows cannot pretend: a person's decision has a person, a form's has none.
 for(const [actor,source] of [[null,'person'],[randomUUID(),'ad_form']])await assert.rejects(db.query("insert into public.consent_events(tenant_id,id,lead_id,phone,action,evidence,actor,source) values($1,gen_random_uuid(),$2,'+919811118888','granted','xxx',$3,$4)",[w,id,actor,source]),{code:'23514'})
 }finally{await db.close()}
})
test('the latest answer counts, whatever order they arrive in, and STOP stays',async()=>{
 const {db,save,arrive,consent,events,arrival,record,stop,call,w}=await setup(),a='+919811120001',b='+919811120002',c='+919811120003',d='+919811120004'
 try{
 await save(asks,null)
 assert.equal(await arrive('a1',a,'Yes',60),'created');assert.equal(await arrive('a1',a,'Yes',60),'exists');assert.equal((await events(a)).length,1)
 // An older no is late and changes nothing. A newer one withdraws. An older yes cannot undo that.
 await arrive('a0',a,'No',90);assert.equal((await arrival('a0')).permission,'older');assert.equal(await consent(a),'granted')
 await arrive('a3',a,'No',30);assert.equal((await arrival('a3')).permission,'withdrawn');assert.equal(await consent(a),'withdrawn')
 await arrive('a2',a,'Yes',45);assert.equal((await arrival('a2')).permission,'older');assert.equal(await consent(a),'withdrawn')
 // Silence and an unclear answer never withdraw.
 await arrive('a4',a,'Yes',20);await arrive('a5',a,undefined,10);await arrive('a6',a,['No'],9);assert.equal(await consent(a),'granted')
 // No permission stood when they said no, so nothing was recorded. A yes from before still does not count, not even for a record added later.
 await arrive('b2',b,'No',10);assert.equal((await events(b)).length,0);await arrive('b1',b,'Yes',20);assert.equal(await consent(b),'unknown');assert.equal((await arrival('b1')).permission,'older')
 await db.query("update public.leads set phone='+919811129999' where phone=$1",[b]);await arrive('b0',b,'Yes',25);assert.equal(await consent(b),'unknown')
 // The same moment: no wins.
 const same=(id:string,said:string)=>db.query("select crm_fake.receive_ad_lead($1,(select id from crm_fake.ad_forms),$2,'Asha','+919811120009','2026-01-01',$3,$4)",[w,id,'{}',JSON.stringify({[question]:said})])
 await same('s1','No');await same('s2','Yes');assert.equal(await consent('+919811120009'),'unknown')
 // A person decided later than the form was filled in: their decision stays. A later answer of the customer counts again.
 await arrive('c1',c,undefined,100);await record(c,false,'Asked by phone to stop offers');await arrive('c2',c,'Yes',5);assert.equal(await consent(c),'withdrawn')
 await record(c,true);await arrive('c3',c,'No',5);assert.equal(await consent(c),'granted')
 await arrive('c4',c,'No');assert.equal(await consent(c),'withdrawn');await record(c,true);assert.equal(await consent(c),'granted')
 // A date in the future cannot win for ever.
 await db.query("select crm_fake.receive_ad_lead($1,(select id from crm_fake.ad_forms),'far','Asha',$2,'2099-01-01','{}',$3)",[w,c,JSON.stringify({[question]:'Yes'})]);await arrive('c5',c,'No');assert.equal(await consent(c),'withdrawn')
 await arrive('d1',d,'Yes',5);await stop(d);assert.equal(await consent(d),'stopped');await arrive('d2',d,'Yes');assert.deepEqual([await consent(d),(await arrival('d2')).permission,(await events(d)).length],['stopped','stopped',1])
 // Still there after the lead is erased and the person comes back.
 const id=(await db.query<{id:string,version:number}>('select id,version from public.leads where phone=$1',[d])).rows[0];await call(owner,'erase_lead($1,$2,$3)',[w,id.id,id.version]);await arrive('d3',d,'Yes');assert.equal(await consent(d),'stopped')
 }finally{await db.close()}
})
test('yes gets one welcome; everything else gets none, and the page says why',async()=>{
 const {db,save,mine,template,start,arrive,arrival,sent,stop,record,one}=await setup(),n=(i:number)=>'+9198111300'+String(i).padStart(2,'0')
 try{
 await save(asks,null)
 await arrive('early',n(0),'Yes');const t=await template();await start(t,0);assert.equal((await mine()).welcome.state,'on')
 await simulatorRound(db);assert.deepEqual((await arrival('early')).welcome,{run:'none'});assert.equal((await sent(n(0))).length,0)
 await arrive('yes',n(1),'Yes');assert.equal((await arrival('yes')).welcome?.run,'ready')
 await arrive('yes',n(1),'Yes');await arrive('no',n(2),'No');await arrive('blank',n(3),'');await arrive('unclear',n(4),['Yes','No']);await arrive('silent',n(5))
 await arrive('stop0',n(6));await stop(n(6));await arrive('stop',n(6),'Yes')
 await simulatorRound(db);await simulatorRound(db);await simulatorRound(db)
 assert.deepEqual(await sent(n(1)),[{state:'sent',body:'Hello Asha Example, thank you for asking.'}]);const good=(await arrival('yes')).welcome!;assert.deepEqual([good.run,good.message,good.automation],['done','sent',null])
 for(const [id,i] of [['no',2],['blank',3],['unclear',4],['silent',5]] as const){assert.equal((await sent(n(i))).length,0);assert.equal((await arrival(id)).welcome?.reason,'no_consent',id)}
 assert.equal((await sent(n(6))).length,0);assert.equal((await arrival('stop')).welcome?.reason,'opted_out')
 // Somebody who was a lead already is welcomed too, and the same person not twice in one day.
 await db.query("insert into public.leads(tenant_id,id,name,phone) select id,gen_random_uuid(),'Old Example',$1 from public.tenants limit 1",[n(7)])
 assert.equal(await arrive('known',n(7),'Yes'),'matched');await simulatorRound(db);assert.equal((await sent(n(7))).length,1)
 await arrive('again',n(1),'Yes');await simulatorRound(db);assert.equal((await sent(n(1))).length,1);assert.equal((await arrival('again')).welcome?.reason,'same_phone')
 // A form that is off takes nobody, so it starts nothing.
 const events=()=>one<number>("select count(*)::int v from crm_fake.automation_events where kind='form'"),before=await events()
 await save(null,1,{on:false});assert.equal(await arrive('off',n(8),'Yes'),'refused');const off=await arrival('off');assert.deepEqual([off.permission,off.welcome],[null,null]);assert.equal(await events(),before)
 // Permission recorded by a person is enough.
 await save(null,2);assert.equal(await arrive('nobody',null,'Yes'),'created');assert.equal((await arrival('nobody')).permission,'no_phone');await arrive('p0',n(9));await simulatorRound(db);assert.equal((await arrival('nobody')).welcome?.reason,'no_phone');await record(n(9),true);await arrive('p1',n(9));await simulatorRound(db);assert.equal((await sent(n(9))).length,1)
 }finally{await db.close()}
})
test('turning a welcome on is one step, repeatable, and an ordinary automation afterwards',async()=>{
 const {db,call,w,form,save,mine,template,start,flows,one}=await setup()
 try{
 await save(asks,null);const t=await template(),second=await template('second_note'),draft=randomUUID(),request=randomUUID()
 await call(owner,"save_template($1,$2,null,'later','en','utility','Hello','{}')",[w,draft])
 const count=()=>one<number>('select count(*)::int v from public.workflows')
 for(const who of [manager,agent,analyst])await assert.rejects(start(t,0,{who}),denied)
 // Nothing half made is left behind.
 for(const bad of [()=>start(draft,0),()=>start(randomUUID(),0),()=>start(t,0,{vars:{}}),()=>start(t,0,{vars:{name:{from:'text',text:' '}}}),()=>start(t,0,{vars:[]})])await assert.rejects(bad(),invalid)
 await assert.rejects(start(t,5),stale);await assert.rejects(start(t,0,{to:randomUUID()}),stale);assert.equal(await count(),0);assert.equal((await mine()).welcome.state,'none')
 await start(t,0,{request});await start(t,0,{request});assert.equal(await count(),1);await assert.rejects(start(second,0,{request}),stale)
 const [made]=await flows();assert.deepEqual([made.name,made.enabled,made.mine,made.changed,made.published],['Welcome: Admissions',true,true,false,1])
 assert.deepEqual(made.draft,{trigger:{type:'form',form},steps:[{id:'s1',type:'template',template:t,mapping:{name:{from:'name'}}}]})
 // Another template goes into the same automation, as a new version.
 await start(second,1);assert.equal(await count(),1);let now=await mine();assert.deepEqual([now.welcome.state,now.welcome.template_name,(await flows())[0].published],['on','second_note',2])
 // Off, on, and changed by hand.
 await call(owner,'switch_workflow($1,$2,$3,false)',[w,now.welcome.id,now.welcome.version]);now=await mine();assert.deepEqual([now.welcome.state,now.welcome.enabled],['off',false])
 await call(owner,'switch_workflow($1,$2,$3,true)',[w,now.welcome.id,now.welcome.version]);now=await mine();assert.equal(now.welcome.state,'on')
 await db.query("update public.templates set state='rejected' where id=$1",[second]);assert.equal((await mine()).welcome.state,'unapproved');await db.query("update public.templates set state='approved' where id=$1",[second])
 await db.query("update public.templates set footer='Thank you' where id=$1",[second]);assert.equal((await mine()).welcome.state,'outdated');await start(second,2);assert.equal((await mine()).welcome.state,'on')
 now=await mine();const longer={...(await flows())[0].draft,steps:[...(await flows())[0].draft.steps,{id:'s2',type:'tag',tag:'welcomed'}]}
 await call(owner,'save_workflow($1,$2,$3,$4,$5)',[w,now.welcome.id,now.welcome.version,'My own welcome',JSON.stringify(longer)]);assert.equal((await mine()).welcome.state,'changed')
 // What somebody built further is kept and turned off, never overwritten.
 await start(t,3);const all=await flows();assert.equal(all.length,2);const old=all.find(f=>f.name==='My own welcome')!;assert.deepEqual([old.enabled,old.draft.steps.length],[false,2]);assert.equal((await mine()).welcome.state,'on')
 // Forms for the people who write automations: names only.
 assert.deepEqual(await call(manager,'ad_form_names($1)',[w]),[{id:form,name:'Admissions'}]);for(const who of [agent,analyst])await assert.rejects(call(who,'ad_form_names($1)',[w]),denied)
 const flow=randomUUID();await call(manager,"save_workflow($1,$2,null,'Mine',$3)",[w,flow,JSON.stringify({trigger:{type:'form',form},steps:[{id:'a',type:'tag',tag:'x'}]})]);await call(manager,'publish_workflow($1,$2,0)',[w,flow])
 // Paused by the operator, or closed: it cannot be turned on.
 await db.query("update public.tenants set activation='restricted' where id=$1",[w]);await assert.rejects(start(second,4),{code:'RS001'});await db.query("update public.tenants set activation='demo' where id=$1",[w]);assert.equal((await mine()).welcome.state,'on')
 }finally{await db.close()}
})
test('what goes wrong between arriving and sending is held back and explained',async()=>{
 const {db,call,w,save,mine,template,start,arrive,arrival,sent,one}=await setup(),n=(i:number)=>'+9198111400'+String(i).padStart(2,'0')
 try{
 await save(asks,null);const t=await template();await start(t,0)
 // The template is withdrawn before the automation runs, and after it queued the message.
 await arrive('t1',n(1),'Yes');await db.query("update public.templates set state='rejected' where id=$1",[t]);await simulatorRound(db);assert.equal((await sent(n(1))).length,0);assert.equal((await arrival('t1')).welcome?.reason,'template_unavailable')
 await db.query("update public.templates set state='approved' where id=$1",[t]);await arrive('t2',n(2),'Yes');await runAutomations(db);assert.equal((await sent(n(2)))[0].state,'queued')
 await db.query("update public.templates set state='rejected' where id=$1",[t]);await simulatorRound(db);assert.equal((await sent(n(2)))[0].state,'cancelled');const late=(await arrival('t2')).welcome!;assert.deepEqual([late.message,late.note],['cancelled','Template not sent: the template is no longer approved'])
 await db.query("update public.templates set state='approved' where id=$1",[t])
 // Permission withdrawn while the message waits.
 await arrive('w1',n(3),'Yes',5);await runAutomations(db);await arrive('w2',n(3),'No');await simulatorRound(db);assert.equal((await sent(n(3)))[0].state,'cancelled');assert.equal((await arrival('w1')).welcome?.note,'Template not sent: no marketing permission is recorded')
 // Turned off while one waits.
 await arrive('o1',n(4),'Yes');await runAutomations(db);const {welcome}=await mine();await call(owner,'switch_workflow($1,$2,$3,false)',[w,welcome.id,welcome.version]);await simulatorRound(db);assert.equal((await sent(n(4)))[0].state,'cancelled')
 await call(owner,'switch_workflow($1,$2,$3,true)',[w,welcome.id,welcome.version+1])
 // The provider refuses it. Not confirmed is held, never repeated.
 await arrive('r1','+919811140000','Yes');await arrive('u1','+919811149999','Yes');await simulatorRound(db);await simulatorRound(db);assert.deepEqual([(await arrival('r1')).welcome?.message,(await arrival('u1')).welcome?.message],['cancelled','unknown']);assert.equal((await sent('+919811149999')).length,1)
 // An older automation for the same form goes first, so the page names it.
 const flow=randomUUID();await call(owner,"save_workflow($1,$2,null,'Any form',$3)",[w,flow,JSON.stringify({trigger:{type:'form'},steps:[{id:'a',type:'tag',tag:'seen'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,flow]);assert.equal((await mine()).welcome.other,null)
 await db.query("update public.workflows set created_at=created_at-interval '1 day' where id=$1",[flow]);assert.equal((await mine()).welcome.other,'Any form')
 await arrive('x1',n(5),'Yes');await simulatorRound(db);assert.equal((await arrival('x1')).welcome?.automation,'Any form');assert.equal((await sent(n(5))).length,0);await call(owner,'switch_workflow($1,$2,1,false)',[w,flow])
 // The daily limit for messages. The person still arrives, with permission, and a follow-up is added.
 await db.query("update crm_fake.capacity_policy set tenant_units=1 where resource='outbound'")
 assert.equal(await arrive('l1',n(6),'Yes'),'created');await simulatorRound(db);const limit=(await arrival('l1'));assert.deepEqual([limit.permission,limit.welcome?.run,limit.welcome?.reason],['given','handed_off','limit']);assert.equal(await one<number>("select count(*)::int v from public.tasks where title='Reply to this customer'"),1)
 }finally{await db.close()}
})
test('merging, erasing, closing and pausing',async()=>{
 const {db,call,w,form,save,template,start,arrive,arrival,consent,lead,events,sent}=await setup(),a='+919811150001',b='+919811150002'
 const holding=async(text:string)=>{
   const {rows}=await db.query<{t:string}>("select format('%I.%I',n.nspname,c.relname) t from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','crm_fake')"),found:string[]=[]
   for(const {t} of rows)if((await db.query(`select from ${t} x where strpos(to_jsonb(x)::text,$1)>0 limit 1`,[text])).rows.length)found.push(t)
   return found.sort()
 }
 try{
 await save(asks,null);const t=await template();await start(t,0)
 // Merging keeps permission, its evidence, the refusal and the welcome with the person.
 await arrive('m1',a,'Yes',30);await simulatorRound(db);const copy=randomUUID();await call(owner,"capture_lead($1,$2,'Asha Copy',$3,null,null)",[w,copy,a]);const old=await lead(a)
 const versions=Object.fromEntries((await db.query<{id:string,version:number}>('select id,version from public.leads where phone=$1',[a])).rows.map(l=>[l.id,l.version]))
 await call(owner,'merge_leads($1,$2,$3)',[w,copy,JSON.stringify(versions)]);assert.equal(await consent(a),'granted');assert.equal((await arrival('m1')).welcome?.message,'sent');assert.match(JSON.stringify(await call(owner,'export_lead($1,$2)',[w,copy])),/Submission m1/);assert.notEqual(old,copy)
 // Erasing leaves nothing of the person, in any table.
 await arrive('m2',a,'zebra no thanks',10);assert.equal(await consent(a),'withdrawn');const print=(await db.query<{v:string}>('select crm_fake.number_digest($1,$2)::text v',[w,a])).rows[0].v
 assert.deepEqual(await holding(print),['crm_fake.ad_leads']);assert.equal((await holding('zebra')).length,2)
 await simulatorRound(db);const version=(await db.query<{version:number}>('select version from public.leads where id=$1',[copy])).rows[0].version;await call(owner,'erase_lead($1,$2,$3)',[w,copy,version])
 for(const part of ['zebra',a,'Asha Copy',print])assert.deepEqual(await holding(part),[],part);assert.deepEqual((await arrival('m1')).welcome,null);assert.equal(await arrive('m1',a,'Yes'),'exists')
 // Paused: people still arrive and their answer is kept, but nothing starts.
 const {rows:[was]}=await db.query<{activation:string}>('select activation from public.tenants where id=$1',[w])
 // Without retaining erased phone fingerprints the workspace cannot prove this delayed
 // submission belongs to a different person. No welcome until a fresh submission.
 assert.equal(await arrive('q0',b,'Yes',5),'refused')
 assert.equal((await arrival('q0')).permission,'older')
 await runAutomations(db)
 assert.equal(await lead(b),undefined)
 assert.equal((await sent(b)).length,0)
 assert.equal(await arrive('q0-fresh',b,'Yes'),'created')
 await runAutomations(db);assert.equal((await sent(b))[0].state,'queued')
 await db.query("update public.tenants set activation='restricted' where id=$1",[w]);await simulatorRound(db);assert.equal((await sent(b))[0].state,'cancelled')
 assert.equal(await arrive('q1','+919811150003','Yes'),'created');await simulatorRound(db);assert.equal(await consent('+919811150003'),'granted');assert.equal((await sent('+919811150003')).length,0)
 await db.query('update public.tenants set activation=$2 where id=$1',[w,was.activation])
 // Closed: refused as a whole, so no permission without its submission. Deleting a closed workspace leaves nothing.
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await assert.rejects(arrive('z1','+919811150004','Yes'),closed);assert.equal((await events('+919811150004')).length,0)
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await tidy(db);for(const x of [form,'ad_form'])assert.deepEqual(await holding(x),[])
 }finally{await db.close()}
})
test('practice leads can say yes, say no or stay silent',async()=>{
 const {db,call,w,form,save,view}=await setup(),send=(said:string|null)=>call(owner,'practice_ad_lead($1,$2,$3,$4)',[w,form,randomUUID(),said])
 try{
 await save(asks,null);await assert.rejects(send('maybe'),invalid)
 for(const [said,verdict] of [['yes','given'],['no','declined'],['nothing','unanswered'],[null,'unanswered']] as const){await send(said);assert.equal((await view()).recent[0].permission,verdict,String(said))}
 await call(owner,'practice_ad_lead($1,$2,$3)',[w,form,randomUUID()]);await save({},0);await send('yes');assert.equal((await view()).recent[0].permission,null)
 }finally{await db.close()}
})
test('the demo shows one yes with a welcome and one no without',async()=>{
 const demo=await demoDatabase(),{db,call,workspace:w}=demo
 try{
 await showcase(demo);await simulatorRound(db);const {forms:[form],recent}=await call<Overview>(owner,'ad_overview($1)',[w])
 assert.equal(form.welcome.state,'on');assert.deepEqual(recent.map(r=>[r.lead,r.permission,r.welcome?.message??r.welcome?.reason]).sort(),[['Nisha Example','given','sent'],['Varun Example','declined','no_consent']])
 }finally{await db.close()}
})
test('K-041 a delayed ad cannot recreate an erased person or restore consent',async()=>{
 const {db,save,arrive,lead,call,w,consent}=await setup(),phone='+919811120077'
 try{
   await save(asks,null)
   assert.equal(await arrive('initial',phone,'Yes',90),'created')
   assert.equal(await arrive('existing','+919811120078','Yes',90),'created')
   const id=await lead(phone)
   const {rows}=await db.query<{version:number}>('select version from public.leads where tenant_id=$1 and id=$2',[w,id])
   await call(owner,'erase_lead($1,$2,$3)',[w,id,rows[0].version])
   assert.equal(await lead(phone),undefined)
   assert.equal(await arrive('late',phone,'Yes',60),'refused')
   assert.equal(await arrive('late',phone,'Yes',60),'exists')
   assert.equal(await arrive('known-late','+919811120078','Yes',60),'matched')
   assert.equal(await arrive('unknown-late','+919811120079','Yes',60),'refused')
   assert.equal(await lead(phone),undefined)
   const sameTime=await db.query<{state:string}>("select crm_fake.receive_ad_lead($1,(select id from crm_fake.ad_forms where tenant_id=$1 limit 1),'at_cutoff','Example',$2,e.at,'{}','{}') state from crm_fake.erased_leads e where tenant_id=$1 and lead_id=$3",[w,phone,id])
   assert.equal(sameTime.rows[0].state,'refused')
   assert.equal(await arrive('fresh',phone,'Yes'),'created')
   assert.equal(await consent(phone),'granted')
   const copy=randomUUID()
   await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,copy,'Duplicate',phone])
   const v=(await db.query<{version:number}>('select version from public.leads where tenant_id=$1 and id=$2',[w,copy])).rows[0].version
   await call(owner,'erase_lead($1,$2,$3)',[w,copy,v])
   assert.equal(await arrive('older-yes',phone,'Yes',45),'refused')
   assert.equal(await consent(phone),'granted')
   assert.equal(await arrive('new-no',phone,'No'),'matched')
   assert.equal(await consent(phone),'withdrawn')
   const other=await call<string>(owner,'create_workspace($1)',['Other practice workspace'])
   const otherForm=randomUUID()
   await call(owner,"save_ad_form($1,$2,'Other',null,true,null,null)",[other,otherForm])
   const otherResult=await db.query<{state:string}>("select crm_fake.receive_ad_lead($1,$2,'late','Example',$3,now()-interval '1 day','{}','{}') state",[other,otherForm,phone])
   assert.equal(otherResult.rows[0].state,'created')
 }finally{await db.close()}
})
