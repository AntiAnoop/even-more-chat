import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},today=dayIn('Asia/Kolkata')
type Quote={id:string,number:number,version:number,n:number,state:string,total:number,late:boolean,can_ask:boolean,reason:string|null,older:{n:number,total:number}[],dues:{id:string,amount:number}[]}
const lines=[{name:'Hotel, 3 nights',quantity:3,price:400000},{name:'Taxi',quantity:1,price:250000}]
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['quotes','payments'].map(key=>({key,shown})))]);await show(true)
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0]
 const rows=(by=owner)=>call<Quote[]>(by,'lead_quotes($1,$2)',[w,lead]),row=async(id:string)=>(await rows()).find(q=>q.id===id)!
 const save=async(id:string=randomUUID(),expected:number|null=null,over:{lines?:unknown,off?:number,total?:number,days?:unknown,until?:string|null,note?:string}={},by=owner)=>{await call(by,'save_quote($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[w,id,expected,lead,'Goa trip',JSON.stringify(over.lines??lines),over.off??50000,over.note??'Breakfast included',JSON.stringify(over.days??['Arrive and rest','Beach']),over.until===undefined?addDays(today,7):over.until,over.total??1400000]);return id}
 const decide=(id:string,expected:number,to:string,why:string|null=null,by=owner)=>call(by,'decide_quote($1,$2,$3,$4,$5)',[w,id,expected,to,why]),send=(id:string,expected:number,request=randomUUID(),by=owner)=>call<string>(by,'send_quote($1,$2,$3,$4,$5)',[w,thread,request,id,expected])
 return {...d,w,lead,thread,rows,row,save,decide,send,show}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a quote counts its own total and refuses what does not fit',()=>using(async({save,row,rows,show})=>{
 const id=await save();await save(id);assert.equal((await rows()).length,1);assert.deepEqual([(await row(id)).total,(await row(id)).state,(await row(id)).number],[1400000,'draft',1]);assert.equal((await row(await save())).number,2)
 for(const over of [{total:1},{off:-1},{off:2000000,total:-550000},{lines:[]},{lines:[{name:'',quantity:1,price:1}]},{lines:[{name:'x',quantity:0,price:1}]},{lines:[{name:'x',quantity:1.5,price:1}]},{lines:Array(16).fill(lines[0])},{days:[1]},{days:Array(15).fill('x')},{note:'x'.repeat(301)}])await assert.rejects(save(randomUUID(),null,over),bad)
 for(const who of [analyst,applicants.sunrise])await assert.rejects(save(randomUUID(),null,{},who),denied);assert.equal((await row(await save(randomUUID(),null,{until:addDays(today,-1)}))).late,true);await show(false);await assert.rejects(save(),{code:'SC001'})
}))
test('what was sent stays, and a change is a new version',()=>using(async({db,call,w,save,row,send,decide})=>{
 const id=await save(),request=randomUUID();assert.equal(await send(id,0,request),'queued');assert.equal(await send(id,0,request),'queued');await assert.rejects(send(id,0),stale);assert.equal((await row(id)).state,'sent')
 const [{body}]=(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows;assert.match(body,/^Quote #1\nGoa trip\n\nHotel, 3 nights x 3: ₹12,000\nTaxi: ₹2,500\nDiscount: -₹500\nTotal: ₹14,000\n\nDay 1: Arrive and rest\nDay 2: Beach\n\nBreakfast included\nValid until /)
 await save(id,1,{off:100000,total:1350000});let q=await row(id);assert.deepEqual([q.n,q.state,q.total,q.older.map(o=>o.total)],[2,'draft',1350000,[1400000]]);await assert.rejects(call(owner,'remove_quote($1,$2,2)',[w,id]),bad);await assert.rejects(decide(id,2,'accepted'),bad)
 const again=randomUUID();await send(id,2,again);assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[again])).rows[0].body,/^Quote #1 \(version 2\)\n/);await assert.rejects(db.query('update crm_fake.quote_versions set total=1 where quote_id=$1',[id]))
 const draft=await save();await call(owner,'remove_quote($1,$2,0)',[w,draft]);assert.equal(await row(draft),undefined)
 // The longest quote still fits in one message.
 const long=await save(randomUUID(),null,{lines:Array(15).fill({name:'n'.repeat(60),quantity:9999,price:1000000}),off:1,total:149984999999,days:Array(14).fill('d'.repeat(120)),note:'m'.repeat(300)});assert.equal(await send(long,0),'queued')
}))
test('an accepted quote is paid in parts that add up to its total',()=>using(async({call,w,save,row,decide})=>{
 const id=await save();await decide(id,0,'sent');await decide(id,1,'accepted');assert.equal((await row(id)).can_ask,false);await call(owner,"save_pay_setup($1,null,'Tours','tours@practice',true)",[w]);assert.equal((await row(id)).can_ask,true);await assert.rejects(save(id,2),stale)
 const parts=(a:number,b:number)=>[{id:randomUUID(),title:'Advance',amount:a,due_on:today},{id:randomUUID(),title:'Balance',amount:b,due_on:addDays(today,20)}],ask=(p:unknown,by=owner,expected=2)=>call(by,'quote_dues($1,$2,$3,$4)',[w,id,expected,JSON.stringify(p)]),good=parts(400000,1000000)
 await assert.rejects(ask(parts(400000,900000)),bad);assert.deepEqual((await row(id)).dues,[]);for(const who of [analyst,applicants.sunrise])await assert.rejects(ask(good,who),denied);await ask(good);await ask(good);assert.deepEqual((await row(id)).dues.map(d=>d.amount),[400000,1000000]);await assert.rejects(ask(parts(400000,1000000)),stale);await assert.rejects(decide(id,2,'sent'),{code:'PY003'})
}))
test('a refused quote keeps its reason, and the report counts',()=>using(async({call,w,save,row,decide})=>{
 const a=await save(),b=await save(),c=await save();for(const id of [a,b,c])await decide(id,0,'sent');await decide(a,1,'accepted');await assert.rejects(decide(b,1,'accepted','x'),bad);await decide(b,1,'refused','Too costly');assert.equal((await row(b)).reason,'Too costly');await save()
 const report=(by=owner,days=30)=>call<Record<string,unknown>>(by,'quote_report($1,$2)',[w,days]);assert.deepEqual(await report(),{sent:3,accepted:1,refused:1,won:1400000,waiting:1400000,makers:[{name:'owner@demo.test',sent:3,accepted:1}],reasons:[{name:'Too costly',n:1}]});assert.deepEqual((await report(agent)).makers,[]);await assert.rejects(report(owner,8),bad);await assert.rejects(report(applicants.sunrise),denied)
 const list=await call<{counts:unknown}>(owner,"list_quotes($1,'open',0)",[w]);assert.deepEqual(list.counts,{open:2,accepted:1,refused:1});await assert.rejects(call(owner,"list_quotes($1,'x',0)",[w]),bad);await decide(b,2,'sent');assert.equal((await row(b)).reason,null)
}))
