import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {applicationList} from '../shared/application.ts'
import {inMonths,leadDues} from '../shared/due.ts'
import {addDays} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,show=async(payments:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'courses',shown:true},{key:'applications',shown:true},{key:'payments',shown:payments}])]);await show(true);await call(owner,"save_pay_setup($1,null,'Demo Academy','demo@practice',true)",[w])
 const lead=async(name:string)=>(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0].id,mira=await lead('Mira Example'),arjun=await lead('Arjun Example'),course=randomUUID(),a=randomUUID()
 await call(owner,"save_course($1,$2,null,'BBA',18000000,'{\"application_fee\":100000}')",[w,course]);const apply=(id:string,who:string,student='Dev')=>call(owner,'save_application($1,$2,null,$3,$4,null,$5,null,null)',[w,id,who,course,student]);await apply(a,mira)
 const today=(await db.query<{d:string}>('select crm_fake.today($1)::text d',[w])).rows[0].d,plan=(...rows:[string,number,number][])=>rows.map(([title,amount,ahead])=>({id:randomUUID(),title,amount,due_on:addDays(today,ahead)}))
 const add=(rows:unknown,o:{who?:string,application?:string}={})=>call(o.who??owner,'add_fees($1,$2,$3)',[w,o.application??a,JSON.stringify(rows)]),fees=async()=>applicationList.parse(await call(owner,"list_applications($1,null,'',0)",[w])).applications.find(x=>x.id===a)!.fees!,dues=async(who=mira)=>leadDues.parse(await call(owner,'lead_dues($1,$2)',[w,who]))
 const pay=(due:string,amount:number)=>call(owner,"record_payment($1,$2,$3,$4,'cash',null,$5,false)",[w,randomUUID(),due,amount,today]),move=(n:number,to:string)=>call(owner,'move_application($1,$2,$3,$4)',[w,a,n,to])
 return {...d,w,mira,arjun,a,today,plan,add,fees,dues,pay,move,show,apply}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('fees become payments of the lead, and the application knows what came',()=>using(async({plan,add,fees,dues,pay,call,w,today})=>{
 assert.deepEqual(await fees(),{asked:0,paid:0,left:0,late:false,apply:100000,course:18000000});const rows=plan(['Application fee',100000,0],['Course fee 1 of 2',9000000,-2],['Course fee 2 of 2',9000000,30])
 await add(rows,{who:agent});await add(rows,{who:agent});const all=await dues();assert.equal(all.length,3);assert.ok(all.every(d=>d.for==='Dev · BBA'));await pay(rows[0].id,100000);await pay(rows[1].id,4000000)
 assert.deepEqual(await fees(),{asked:18100000,paid:4100000,left:14000000,late:true,apply:100000,course:18000000})
 // A refund that was sent is not counted as paid any more. A cancelled fee is not asked any more.
 const back=randomUUID();await call(owner,'add_refund($1,$2,$3,$4,$5)',[w,back,rows[0].id,100000,today]);await pay(back,100000);assert.equal((await fees()).paid,4000000);await call(owner,'cancel_due($1,$2,0)',[w,rows[2].id]);assert.equal((await fees()).asked,9100000)
}))
test('wrong plans, people and applications are refused',()=>using(async({plan,add,arjun,apply,move,show,dues})=>{
 const row=plan(['Fee',50000,1]);await assert.rejects(add(row,{who:analyst}),denied);await assert.rejects(add(row,{who:applicants.sunrise}),denied);await assert.rejects(add(row,{application:randomUUID()}),stale);for(const p of [[],{},null,[{id:'x'}],plan(['',5000,1]),plan(['Fee',5,1])])await assert.rejects(add(p),bad,JSON.stringify(p))
 // The same payments cannot belong to two applications.
 await add(row);const b=randomUUID();await apply(b,arjun);await assert.rejects(add(row,{application:b}),stale);const c=randomUUID();await apply(c,(await dues())[0].lead_id,'Kabir');await assert.rejects(add(row,{application:c}),stale)
 await show(false);await assert.rejects(add(plan(['Fee',50000,1])),{code:'SC001'});await show(true);await move(0,'withdrawn');await assert.rejects(add(plan(['Fee',50000,1])),stale)
}))
test('nobody is reminded to pay for an application that is over',()=>using(async({plan,add,move,db,w,today})=>{
 const rows=plan(['Fee',50000,2]);await add(rows);await db.query('update crm_fake.dues set dated_on=dated_on-10');const remind=async()=>(await db.query<{n:number}>("select crm_fake.payment_reminders(($1::date+time '11:00') at time zone t.time_zone) n from public.tenants t where t.id=$2",[today,w])).rows[0].n
 await move(0,'refused');assert.equal(await remind(),0);await move(1,'applied');assert.equal(await remind(),1);const over=async()=>(await db.query<{o:boolean}>('select crm_fake.payment_over($1,id) o from crm_fake.payment_events',[w])).rows[0].o;assert.equal(await over(),false);await move(2,'withdrawn');assert.equal(await over(),true)

}))
test('the same day of the month, or the last one',()=>{assert.deepEqual([0,1,2,12].map(n=>inMonths('2027-01-31',n)),['2027-01-31','2027-02-28','2027-03-31','2028-01-31']);assert.equal(inMonths('2027-11-15',2),'2028-01-15')})
