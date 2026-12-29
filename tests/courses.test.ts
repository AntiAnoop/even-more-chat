import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {closed,courseList} from '../shared/course.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,manager,agent,analyst}=people,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'},day=(n:number)=>addDays(dayIn('Asia/Kolkata'),n)
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'courses',shown}])]);await show(true)
 const thread=(await db.query<{id:string}>("select t.id from crm_fake.threads t join public.leads l on l.id=t.lead_id where l.name='Mira Example' and t.tenant_id=$1",[w])).rows[0].id
 const save=(who:string,id:string,o:{expected?:number|null,title?:string|null,fee?:number|null,facts?:unknown}={})=>call(who,'save_course($1,$2,$3,$4,$5,$6)',[w,id,o.expected??null,o.title===undefined?'BBA':o.title,o.fee===undefined?18000050:o.fee,JSON.stringify(o.facts??{mode:'both',length:'3 years',who:'12th pass',application_fee:50000})])
 const batch=(who:string,course:string,id:string,facts:unknown={},expected:number|null=null,title='Batch '+id.slice(0,4))=>call(who,'save_batch($1,$2,$3,$4,$5,$6)',[w,course,id,expected,title,JSON.stringify(facts)])
 const list=async(who=owner)=>courseList.parse(await call(who,'list_courses($1)',[w])),send=(who:string,course:string,request=randomUUID())=>call<string>(who,'send_course($1,$2,$3,$4)',[w,thread,request,course])
 return {...d,w,thread,save,batch,list,send,show}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a course is sent once for each request, with only the batches one can still join',()=>using(async({db,save,batch,send,list,show})=>{
 const c=randomUUID(),request=randomUUID();await save(manager,c);await save(manager,c)
 for(const [title,facts] of [['Next',{starts_on:day(9),timing:'7 am',last_on:day(3)}],['Late',{starts_on:day(9),last_on:day(-1)}],['Begun',{starts_on:day(-1)}],['Any time',{}]] as const)await batch(manager,c,randomUUID(),facts,null,title)
 const {today,courses:[one]}=await list(agent);assert.deepEqual(one.batches.filter(b=>!closed(b,today)).map(b=>b.name).sort(),['Any time','Next'])
 for(let i=0;i<2;i++)assert.equal(await send(agent,c,request),'queued')
 const sent=(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows;assert.equal(sent.length,1)
 assert.match(sent[0].body,/^BBA\n3 years, in class or online\nFee: ₹1,80,000\.50\nApplication fee: ₹500\nWho can join: 12th pass\nBatch: Next, starts \d+ \w+ \d{4}, 7 am, apply by \d+ \w+ \d{4}\nBatch: Any time$/)
 await show(false);await assert.rejects(send(agent,c),stale);await assert.rejects(save(owner,randomUUID(),{title:'Hidden'}),{code:'SC001'})
}))
test('only owners and managers change courses, and only the version they saw',()=>using(async({db,call,w,save,batch,list,send})=>{
 const c=randomUUID(),b=randomUUID();await save(owner,c);await batch(owner,c,b,{seats:40})
 for(const who of [agent,analyst]){await assert.rejects(save(who,randomUUID(),{title:'No'}),denied);await assert.rejects(batch(who,c,randomUUID()),denied);await assert.rejects(call(who,'remove_item($1,$2,0)',[w,c]),denied)}
 await assert.rejects(list(analyst),denied);await assert.rejects(send(analyst,c),denied);assert.equal((await list(agent)).courses.length,1)
 await save(owner,c,{expected:0,fee:null});await assert.rejects(save(manager,c,{expected:0}),stale);await assert.rejects(save(owner,b,{expected:0}),stale);await assert.rejects(batch(owner,b,c,{},1),stale)
 await call(manager,'remove_item($1,$2,1)',[w,c]);assert.equal((await list()).courses.length,0);assert.equal((await db.query("select 1 from public.access_history where event='course removed'")).rows.length,1)
}))
test('wrong values are refused',()=>using(async({save,batch})=>{
 const c=randomUUID();await save(owner,c)
 for(const o of [{title:' '},{title:null},{title:'x'.repeat(81)},{fee:-1},{facts:[]},{facts:{mode:'moon'}},{facts:{length:'x'.repeat(41)}},{facts:{length:7}},{facts:{link:'http://plain.example.com'}},{facts:{link:'javascript:alert(1)'}},{facts:{application_fee:-5}},{facts:{application_fee:1.5}},{facts:{application_fee:'5'}},{facts:{who:'a\nb'}}])await assert.rejects(save(owner,randomUUID(),o as object),bad,JSON.stringify(o))
 for(const f of [[],{starts_on:'tomorrow'},{starts_on:'2027-02-31'},{last_on:'1999-01-01'},{seats:0},{seats:1.5},{seats:'40'},{seats:100000},{timing:'x'.repeat(81)}])await assert.rejects(batch(owner,c,randomUUID(),f),bad,JSON.stringify(f))
 await assert.rejects(save(owner,randomUUID(),{title:'bba'}),{code:'23505'})
}))
