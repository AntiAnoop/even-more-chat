import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

const {owner}=people
type Row={id:string,version:number,state:string,paid:number,amount:number,entries:{id:string,undone:boolean}[]}
export const dot='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
export async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])])
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>('select id,lead_id from crm_fake.threads where tenant_id=$1 and lead_id is not null and not opted_out order by id limit 1',[w])).rows[0]
 await call(owner,"save_pay_setup($1,null,'Green Park Homes','greenpark@practice',true)",[w])
 const add=(who:string,id:string,amount=5000000,due='2027-01-05',title='Booking amount')=>call(who,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify([{id,title,amount,due_on:due}])])
 const pay=(who:string,due:string,amount:number,ref:string|null,o:{entry?:string,method?:string,extra?:boolean,day?:string}={})=>call(who,'record_payment($1,$2,$3,$4,$5,$6,$7,$8)',[w,o.entry??randomUUID(),due,amount,o.method??'upi',ref,o.day??'2026-01-05',o.extra??false])
 const rows=(who=owner)=>call<Row[]>(who,'lead_dues($1,$2)',[w,lead]),row=async(id:string)=>(await rows()).find(r=>r.id===id)!
 return {...d,w,lead,thread,add,pay,rows,row}
}
test('a due is asked for, claimed, part paid, paid, taken back and refunded',async()=>{
 const {call,w,thread,add,pay,row,db}=await setup(),a=randomUUID(),b=randomUUID()
 await add(owner,a);await add(owner,a);await add(owner,b)
 const ask=await call<{id:string,code:string,amount:number}>(owner,'ask_payment($1,$2)',[w,a]);assert.equal(ask.amount,5000000);assert.equal((await call<{id:string}>(owner,'ask_payment($1,$2)',[w,a])).id,ask.id)
 const request=randomUUID();for(let i=0;i<2;i++)assert.equal(await call(owner,'send_due($1,$2,$3,$4,$5)',[w,thread,request,ask.id,dot]),'queued')
 assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,new RegExp('₹50,000[^]*'+ask.code+'[^]*Practice only'))
 await call(owner,'claim_payment($1,$2,true)',[w,a]);assert.equal((await call<{dues:unknown[]}>(owner,"list_dues($1,'claimed','',0)",[w])).dues.length,1)
 const entry=randomUUID();await pay(owner,a,2000000,'4123 4567 8901',{entry});await pay(owner,a,2000000,'412345678901',{entry});assert.deepEqual([(await row(a)).state,(await row(a)).paid],['part',2000000])
 await assert.rejects(pay(owner,b,2000000,'412345678901'),{code:'PY001'});assert.equal((await row(b)).paid,0)
 await assert.rejects(pay(owner,a,4000000,'REF2'),{code:'PY002'});await pay(owner,a,4000000,'REF2',{extra:true});assert.equal((await row(a)).state,'paid')
 const back=randomUUID();await assert.rejects(call(owner,"add_refund($1,$2,$3,6000100,'2027-02-01')",[w,back,a]),{code:'PY002'});await call(owner,"add_refund($1,$2,$3,1000000,'2027-02-01')",[w,back,a])
 await assert.rejects(call(owner,'undo_payment($1,$2)',[w,(await row(a)).entries[1].id]).then(()=>call(owner,'undo_payment($1,$2)',[w,entry])),{code:'PY003'})
 await pay(owner,back,1000000,'OUT1');await assert.rejects(pay(owner,back,100,'OUT2',{extra:true}),{code:'PY002'})
 await assert.rejects(call(owner,'cancel_due($1,$2,0)',[w,a]),{code:'PY003'});await call(owner,'cancel_due($1,$2,0)',[w,b]);assert.equal((await row(b)).state,'cancelled')
 await call(owner,'section_use($1)',[w]);await call(owner,"list_dues($1,'refunds','book',0)",[w])
})
