import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {dayIn} from '../shared/visit.ts'
import {order as shape} from '../shared/shop.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},money={code:'PY003'}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,sections=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'payments',shown}])]);await sections(true);await call(owner,"save_pay_setup($1,null,'Shop','shop@practice',true)",[w])
 const bag=randomUUID();await call(owner,"save_product($1,$2,null,'Bag',null,'',100000,null,10,null,true,null,false)",[w,bag]);const lead=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id
 const get=async(id:string)=>shape.parse(await call(owner,'get_order($1,$2)',[w,id])),save=async(id:string,n:number,expected:number|null)=>call(owner,"save_order($1,$2,$3,$4,$5,0,0,'','',$6)",[w,lead,id,expected,JSON.stringify([{product:bag,quantity:n}]),n*100000]),buy=async(n=2)=>{const id=randomUUID();await save(id,n,null);return id}
 const ask=async(id:string,who=owner,due=randomUUID())=>call<string>(who,"order_due($1,$2,$3,$4,'Order')",[w,id,(await get(id)).version,due]),pay=async(due:string,amount:number,entry=randomUUID())=>{await call(owner,"record_payment($1,$2,$3,$4,'cash',null,$5,false)",[w,entry,due,amount,dayIn('Asia/Kolkata')]);return entry}
 const note=async(id:string,paid:string)=>call(owner,'mark_order_paid($1,$2,$3,$4)',[w,id,(await get(id)).version,paid]),move=async(id:string,to:string)=>call(owner,'move_order($1,$2,$3,$4,true)',[w,id,(await get(id)).version,to])
 return {...d,w,lead,sections,get,save,buy,ask,pay,note,move}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('an order is asked once with its exact total, and recorded money makes it paid',()=>using(async({buy,ask,get,pay,call,w,db})=>{
 const id=await buy();assert.equal((await get(id)).can_ask,true);const due=await ask(id);assert.equal(await ask(id),due);let o=await get(id);assert.deepEqual([o.due?.amount,o.due?.order,o.paid],[200000,id,'unpaid']);await pay(due,50000);assert.deepEqual([(await get(id)).paid,(await get(id)).due?.state],['unpaid','part'])
 const last=await pay(due,150000);o=await get(id);assert.deepEqual([o.paid,o.can_ask],['paid',false]);await call(owner,'undo_payment($1,$2)',[w,last]);assert.equal((await get(id)).paid,'unpaid');assert.equal((await db.query('select 1 from crm_fake.dues where order_id=$1',[id])).rows.length,1)
}))
test('new items change what is asked, never below what came',()=>using(async({buy,ask,get,pay,save,call,w})=>{
 const id=await buy(),due=await ask(id);await save(id,3,(await get(id)).version);assert.equal((await get(id)).due?.amount,300000);await pay(due,200000);await assert.rejects(save(id,1,(await get(id)).version),money);await save(id,2,(await get(id)).version);assert.deepEqual([(await get(id)).due?.amount,(await get(id)).paid],[200000,'paid'])
 const d=(await get(id)).due!;await assert.rejects(call(owner,"change_due($1,$2,$3,'Order',500,$4)",[w,due,d.version,dayIn('Asia/Kolkata')]),bad)
}))
test('cash on delivery and cancelling end the request, and money that came stays',()=>using(async({buy,ask,get,pay,note,move,db})=>{
 const id=await buy(),due=await ask(id);await assert.rejects(note(id,'paid'),bad);await note(id,'cod');assert.deepEqual([(await get(id)).due,(await get(id)).paid],[null,'cod']);const again=await ask(id);assert.notEqual(again,due);assert.equal((await get(id)).paid,'unpaid')
 await pay(again,50000);await assert.rejects(note(id,'cod'),money);await move(id,'cancelled');assert.equal((await get(id)).due?.paid,50000);await assert.rejects(ask(await (async()=>{const x=await buy();await move(x,'cancelled');return x})()),stale)
 const third=await buy();await ask(third);await move(third,'cancelled');assert.equal((await get(third)).due,null);void db
}))
test('no reminder leaves for an order that changed or was cancelled',()=>using(async({buy,ask,save,get,move,pay,call,w,db})=>{
 const flow=randomUUID();await call(owner,"save_workflow($1,$2,null,'Late',$3)",[w,flow,JSON.stringify({trigger:{type:'payment',status:'overdue'},steps:[{id:'w',type:'wait',minutes:60},{id:'k',type:'tag',tag:'late'}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 const late=async()=>{const id=await buy(),due=await ask(id);await db.query('update crm_fake.dues set due_on=due_on-2 where id=$1',[due]);await db.query('update crm_fake.dues set dated_on=dated_on-10 where id=$1',[due]);return {id,due}},remind=async()=>{const n=(await db.query<{n:number}>("select crm_fake.payment_reminders((crm_fake.today(t.id)+time '11:00') at time zone t.time_zone) n from public.tenants t where t.id=$1",[w])).rows[0].n;await runAutomations(db);return n},states=async()=>(await db.query<{state:string}>('select state from crm_fake.runs where workflow_id=$1 order by id',[flow])).rows.map(r=>r.state)
 const a=await late();assert.equal(await remind(),1);assert.deepEqual(await states(),['waiting']);await save(a.id,3,(await get(a.id)).version);assert.deepEqual(await states(),['stopped'])
 const b=await late();await pay(b.due,1000);await move(b.id,'cancelled');assert.equal(await remind(),0)
}))
test('wrong people and hidden or unset payments are refused',()=>using(async({buy,ask,sections,call,w,get})=>{
 const id=await buy();for(const who of [analyst,applicants.sunrise])await assert.rejects(ask(id,who),denied);await assert.rejects(call(owner,"order_due($1,$2,9,$3,'Order')",[w,id,randomUUID()]),stale);await assert.rejects(call(owner,"order_due($1,$2,0,$3,' ')",[w,id,randomUUID()]),bad)
 await sections(false);assert.equal((await get(id)).can_ask,false);await assert.rejects(ask(id),{code:'SC001'});await sections(true);await call(owner,"save_pay_setup($1,0,'Shop','shop@practice',false)",[w]);await assert.rejects(ask(id),stale);void agent
}))
