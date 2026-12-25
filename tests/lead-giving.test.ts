import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const {owner,manager,agent}=people,bad={code:'22023'},denied={code:'42501'},stale={code:'P0001'}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w,ids}=d,second=randomUUID()
 await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'second@demo.test',now())",[second]);await db.query("select set_config('app.uid',$1,false)",[ids[owner]])
 await db.query("insert into public.memberships(tenant_id,user_id,role,team,active) select $1,$2,'agent',team,true from public.memberships where tenant_id=$1 and user_id=$3",[w,second,ids[agent]]);await db.query("select set_config('app.uid','',false)")
 const field=async(label:string)=>{const id=randomUUID();await db.query("insert into public.lead_fields(tenant_id,id,label,kind,position) values($1,$2,$3,'text',90)",[w,id,label]);return id},course=await field('Course wanted'),city=await field('Home city')
 const save=(rules:unknown,o:{who?:string,expected?:number|null,active?:boolean,rest?:string|null}={})=>call(o.who??owner,'save_lead_giving($1,$2,$3,$4,$5)',[w,o.expected??null,o.active??true,o.rest===undefined?'nobody':o.rest,JSON.stringify(rules)])
 const add=async(details:object={},assigned:string|null=null)=>{const id=randomUUID();await call(owner,'capture_lead($1,$2,$3,null,null,$4)',[w,id,'New person',assigned]);await db.query('update public.leads set details=$1 where id=$2',[JSON.stringify(details),id]);return id}
 const give=async(hours=0)=>(await db.query<{n:number}>("select crm_fake.give_leads(now()+make_interval(hours=>$1)) n",[hours])).rows[0].n,of=async(id:string)=>(await db.query<{assigned:string|null}>('select assigned from public.leads where id=$1',[id])).rows[0].assigned
 return {...d,w,first:ids[agent],second,course,city,save,add,give,of}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a lead goes to the people of the first rule that fits, whole words only',()=>using(async({db,save,add,give,of,course,city,first,second,ids,w})=>{
 const before=await add({[course]:'BBA'});await save([{field:course,words:['BA','B.Com'],people:[second]},{field:city,words:['new delhi','दिल्ली'],people:[first]},{field:course,words:['bba'],people:[first]}])
 const bba=await add({[course]:'BBA, 2027'}),com=await add({[course]:'I want b com!'}),delhi=await add({[city]:'New  Delhi'}),hindi=await add({[city]:'दिल्ली'}),both=await add({[course]:'ba',[city]:'New Delhi'}),none=await add({[course]:'MBA'}),empty=await add()
 await runAutomations(db);assert.deepEqual(await Promise.all([bba,com,delhi,hindi,both,none,empty,before].map(of)),[first,second,first,first,second,null,null,null])
 assert.equal(await give(5),0)
 // The missing detail arrives later, for example from the welcome menu.
 await db.query('update public.leads set details=$1 where id=$2',[JSON.stringify({[course]:'B.Com'}),empty]);assert.equal(await give(),1);assert.equal(await of(empty),second)
 assert.deepEqual((await db.query("select actor,to_member from public.access_history where tenant_id=$1 and subject=$2",[w,empty])).rows,[{actor:ids[owner],to_member:second}]);assert.equal((await db.query("select 1 from public.lead_activity where lead_id=$1 and body='Given by a rule: Course wanted'",[empty])).rows.length,1)
}))
test('several people share evenly, and somebody who left gets nothing',()=>using(async({save,add,give,of,call,w,course,first,second,db})=>{
 await db.query("update public.leads set assigned=null where false");await save([{field:course,words:['bba'],people:[first,second]}]);const start=async(id:string)=>Number((await db.query<{n:string}>("select count(*) n from public.leads l join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage and p.outcome='open' where l.assigned=$1",[id])).rows[0].n)
 for(let n=0;n<8;n++)await add({[course]:'BBA'});assert.equal(await give(),8);assert.ok(Math.abs(await start(first)-await start(second))<=1)
 await call(owner,'remove_agent($1,$2,false)',[w,second]);const next=await add({[course]:'BBA'});await give();assert.equal(await of(next),first)
}))
test('people decide after the first time, and an hour passes before anybody gets the rest',()=>using(async({save,add,give,of,call,w,course,first,db})=>{
 await save([{field:course,words:['bba'],people:[first]}],{rest:'least'});const a=await add({[course]:'BBA'}),rest=await add();assert.equal(await give(),1);assert.equal(await of(rest),null)
 const {version}=(await db.query<{version:number}>('select version from public.leads where id=$1',[a])).rows[0];await call(owner,'assign_lead($1,$2,$3,null)',[w,a,version]);assert.equal(await give(),0);assert.equal(await of(a),null)
 assert.equal(await give(2),1);assert.ok(await of(rest));const closed=await add({[course]:'BBA'});await db.query("update public.leads set stage='Closed' where id=$1",[closed]);assert.equal(await give(2),0)
 // Turned off and on again: only leads from then on.
 await save([],{expected:0,active:false});const between=await add({[course]:'BBA'});assert.equal(await give(2),0);await save([{field:course,words:['bba'],people:[first]}],{expected:1});assert.equal(await give(2),0);assert.equal(await of(between),null)
}))
test('only the owner sets it up, with real fields and agents',()=>using(async({save,course,first,ids,call,w,db})=>{
 const rule={field:course,words:['bba'],people:[first]};for(const who of [manager,agent]){await assert.rejects(save([rule],{who}),denied);await assert.rejects(call(who,'lead_giving($1)',[w]),denied)}
 for(const r of [{},{...rule,field:randomUUID()},{...rule,words:[]},{...rule,words:['..']},{...rule,words:[7]},{...rule,words:['x'.repeat(61)]},{...rule,people:[]},{...rule,more:1},'x',null])await assert.rejects(save([r]),bad,JSON.stringify(r))
 for(const people of [[ids[manager]],[randomUUID()],['x']])await assert.rejects(save([{...rule,people}]),stale);await assert.rejects(save({}),bad);await assert.rejects(save([],{rest:null}),bad);await assert.rejects(save(Array(31).fill(rule)),bad)
 await save([rule]);await assert.rejects(save([rule]),stale);await save([],{expected:0});assert.deepEqual(await call(owner,'lead_giving($1)',[w]),{active:true,rest:'nobody',rules:[],version:1})
 await call(owner,"close_workspace($1,'Demo Academy')",[w]);await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await db.query('select crm_fake.delete_closed()');assert.equal((await db.query('select 1 from crm_fake.lead_giving')).rows.length,0)
}))
