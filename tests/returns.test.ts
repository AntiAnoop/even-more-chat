import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'
import {openReturns,order as shape} from '../shared/shop.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},most={code:'PY002'},today=dayIn('Asia/Kolkata'),soon=addDays(today,5)
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,one=async<T>(sql:string,args:unknown[]=[])=>(await db.query<T>(sql,args)).rows[0]
 const bag=randomUUID(),cap=randomUUID();for(const [id,name,price,stock] of [[bag,'Bag',100000,10],[cap,'Cap',50000,3]] as const)await call(owner,"save_product($1,$2,null,$3,null,'',$4,null,$5,null,true,null,false)",[w,id,name,price,stock])
 const lead=(await one<{id:string}>("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).id,get=async(id:string)=>shape.parse(await call(owner,'get_order($1,$2)',[w,id]))
 const sold=async(n:number,paid='cod',discount=0)=>{const id=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,0,$5,'','',$6)",[w,lead,id,JSON.stringify([{product:bag,quantity:n}]),discount,n*100000-discount]);if(paid!=='unpaid')await call(owner,'mark_order_paid($1,$2,0,$3)',[w,id,paid]);for(const to of ['confirmed','delivered'])await call(owner,'move_order($1,$2,$3,$4,true)',[w,id,(await get(id)).version,to]);return id}
 const ask=async(id:string,quantity:number,{kind='refund',swap,who=owner,back=randomUUID()}:{kind?:string,swap?:string,who?:string,back?:string}={})=>{const o=await get(id);await call(who,"ask_return($1,$2,$3,$4,$5,'size','Too small',$6)",[w,id,o.version,back,kind,JSON.stringify([{line:o.lines[0].id,quantity,...swap?{swap}:{}}])]);return back}
 const move=async(id:string,back:string,to:string,{who=owner,pickup=null,amount=null,by=null,restock=null,method=null,reference=null}:Record<string,any>={})=>call<string[]>(who,'move_return($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[w,back,(await get(id)).returns.find(r=>r.id===back)!.version,to,pickup,amount,by,restock,method,reference])
 const stock=async(id=bag)=>(await one<{stock:number}>('select stock from public.products where id=$1',[id])).stock
 return {...d,w,one,bag,cap,lead,get,sold,ask,move,stock}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a return is approved, received and refunded, and goods go back into stock once',()=>using(async({sold,ask,move,get,stock})=>{
 const id=await sold(2,'cod',20000);assert.equal(await stock(),8);const back=await ask(id,1);let r=(await get(id)).returns[0];assert.deepEqual([r.state,r.suggest,r.most],['asked',90000,180000]);assert.deepEqual([(await get(id)).lines[0].back,(await get(id)).can_return],[1,true])
 await assert.rejects(ask(id,2),stale);await assert.rejects(move(id,back,'approved',{amount:180001,by:soon}),most);await assert.rejects(move(id,back,'approved',{amount:90000}),bad);await move(id,back,'approved',{pickup:soon,amount:90000,by:soon});await move(id,back,'picked');await move(id,back,'received',{restock:true});assert.equal(await stock(),9);await assert.rejects(move(id,back,'received',{restock:true}),bad)
 await assert.rejects(move(id,back,'done',{method:'upi'}),bad);await move(id,back,'done',{method:'upi',reference:'utr 1234'});r=(await get(id)).returns[0];assert.deepEqual([r.state,r.reference,(await get(id)).state],['done','UTR1234','delivered'])
 // The other one comes back damaged: the stock stays, and the whole order counts as returned.
 const last=await ask(id,1);assert.equal((await get(id)).can_return,false);await move(id,last,'approved',{amount:90000,by:soon});await move(id,last,'received',{restock:false});assert.deepEqual([await stock(),(await get(id)).state],[9,'returned'])
}))
test('an order paid in Payments is refunded there, which finishes the return',()=>using(async({call,w,one,get,sold,ask,move})=>{
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'payments',shown:true}])]);await call(owner,"save_pay_setup($1,null,'Shop','shop@practice',true)",[w])
 const id=await sold(1,'unpaid'),due=randomUUID();await call(owner,"order_due($1,$2,$3,$4,'Order')",[w,id,(await get(id)).version,due]);const back=await ask(id,1);assert.equal((await get(id)).returns[0].most,0);await call(owner,"record_payment($1,$2,$3,100000,'cash',null,$4,false)",[w,randomUUID(),due,today])
 await move(id,back,'approved',{amount:100000,by:soon});await move(id,back,'received',{restock:true});assert.equal((await get(id)).returns[0].by_hand,false);await assert.rejects(move(id,back,'done',{method:'cash'}),bad)
 const refund=(await one<{id:string,due:string}>("select id,due_on::text due from crm_fake.dues where of_due=$1",[due])),entry=randomUUID();assert.equal(refund.due,soon);await call(owner,"record_payment($1,$2,$3,100000,'upi','BACK1234',$4,false)",[w,entry,refund.id,today]);assert.equal((await get(id)).returns[0].state,'done');await call(owner,'undo_payment($1,$2)',[w,entry]);assert.equal((await get(id)).returns[0].state,'received')
}))
test('an exchange sends another product, and only when there is enough of it',()=>using(async({db,sold,ask,move,get,stock,cap})=>{
 const id=await sold(2);await assert.rejects(ask(id,1,{kind:'exchange'}),bad);const back=await ask(id,2,{kind:'exchange',swap:cap});await move(id,back,'approved');await move(id,back,'received',{restock:true});assert.equal(await stock(),10);await db.query('update public.products set stock=1 where id=$1',[cap])
 assert.deepEqual(await move(id,back,'done'),['Cap']);assert.equal((await get(id)).returns[0].state,'received');await db.query('update public.products set stock=3 where id=$1',[cap]);await move(id,back,'done');assert.deepEqual([await stock(cap),(await get(id)).state,(await get(id)).returns[0].state],[1,'delivered','done'])
}))
test('customers hear each step, and never old news',()=>using(async({db,call,w,lead,one,sold,ask,move})=>{
 await db.query("update public.leads set phone='+919811330001' where id=$1 and phone is null",[lead]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,lead,randomUUID()])
 const flow=async(status:string,body:string,parts:string[])=>{const t=randomUUID(),id=randomUUID();await call(owner,"save_template($1,$2,null,'shop_note','en','utility',$3,$4)",[w,t,body,JSON.stringify(Object.fromEntries(parts.map(p=>[p,'x'])))]);await call(owner,'submit_template($1,$2,0)',[w,t]);await db.query('select crm_fake.review_templates()')
  await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,status,JSON.stringify({trigger:{type:'order',status},steps:[{id:'t',type:'template',template:t,mapping:Object.fromEntries(parts.map(p=>[p,{from:'order',part:p}]))}]})]);await call(owner,'publish_workflow($1,$2,0)',[w,id]);return id}
 const id=await sold(1),late=await flow('return_approved','{{items}} {{state}}',['items','state']);await flow('return_received','{{refund}} by {{refund_by}}',['refund','refund_by']);await flow('return_refunded','{{state}}: {{refund}}',['state','refund']);await flow('returned','{{state}}',['state'])
 const back=await ask(id,1);await move(id,back,'approved',{amount:100000,by:soon});await move(id,back,'received',{restock:true});await runAutomations(db);await move(id,back,'done',{method:'cash'});await runAutomations(db)
 const sent=(await db.query<{body:string}>('select body from crm_fake.outbound_intents where run_id is not null order by created_at,id')).rows.map(r=>r.body);assert.equal(sent.length,2);assert.match(sent[0],/^₹1,000 by \d+ \w+ \d{4}$/);assert.equal(sent[1],'refunded: ₹1,000');assert.equal((await one<{reason:string}>('select reason from crm_fake.runs where workflow_id=$1',[late])).reason,'return_changed')
}))
test('only the right people decide, and a wrong order or line is refused',()=>using(async({db,call,w,ids,lead,sold,ask,move,get})=>{
 const id=await sold(3);for(const who of [analyst,applicants.sunrise])await assert.rejects(ask(id,1,{who}),denied);await db.query('update public.leads set assigned=$2 where id=$1',[lead,ids[agent]]);const back=await ask(id,1,{who:agent});await ask(id,1,{who:agent,back}).catch(()=>{});assert.equal((await get(id)).returns.length,1)
 await assert.rejects(move(id,back,'approved',{who:agent,amount:100,by:soon}),denied);await assert.rejects(move(id,back,'received',{restock:true}),bad);await assert.rejects(move(id,back,'refused',{who:applicants.sunrise}),denied);assert.equal(openReturns.parse(await call(owner,'list_returns($1,0)',[w])).length,1);await assert.rejects(call(applicants.sunrise,'list_returns($1,0)',[w]),denied)
 await move(id,back,'closed',{who:agent});assert.equal(openReturns.parse(await call(owner,'list_returns($1,0)',[w])).length,0);assert.equal((await get(id)).lines[0].back,0)
 const other=await sold(1),o=await get(other);await assert.rejects(call(owner,"ask_return($1,$2,$3,$4,'refund','size','',$5)",[w,id,(await get(id)).version,randomUUID(),JSON.stringify([{line:o.lines[0].id,quantity:1}])]),stale)
}))
