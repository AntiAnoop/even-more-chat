import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'

const {owner,agent,analyst}=people,stranger=applicants.sunrise,bad={code:'22023'},denied={code:'42501'},stale={code:'P0001'}
type Bill={total:number,credit?:{limit:number,used:number|null,over:boolean},lines:{name:string,price:number}[]}
type Company={id:string,version:number,credit:number|null,used:number}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x;await db.query("update public.tenants set category='wholesale' where id=$1",[w]);await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['dealers','payments','products','orders'].map(key=>({key,shown:true})))])
 const product=async(name:string,price:number,tiers:unknown[]=[])=>{const id=randomUUID();await call(owner,"save_product($1,$2,null,$3,null,'',$4,null,null,null,true,null,false,'keep',$5)",[w,id,name,price,JSON.stringify({pack:'',minimum:null,tiers})]);return id}
 const {rows:[mira]}=await db.query<{id:string,thread:string}>("select l.id,t.id thread from public.leads l join crm_fake.threads t on t.lead_id=l.id where l.tenant_id=$1 and l.name='Mira Example'",[w]),other=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name<>'Mira Example' order by name limit 1",[w])).rows[0].id
 const dealer=randomUUID();await call(owner,"save_dealer($1,$2,null,'Example Traders','','')",[w,dealer]);await call(owner,"link_dealer($1,$2,$3,'buyer')",[w,mira.id,dealer])
 const bill=(items:unknown,who=owner,lead:string|null=mira.id,purchase:string|null=null)=>call<Bill>(who,'price_order($1,$2,$3,0,0,null,$4)',[w,purchase,JSON.stringify(items),lead]),order=async(items:unknown,agreed:number,id:string=randomUUID(),expected:number|null=null,lead=mira.id)=>{await call(owner,"save_order($1,$2,$3,$4,$5,0,0,'','',$6)",[w,lead,id,expected,JSON.stringify(items),agreed]);return id}
 const company=async(who=owner)=>(await call<Company[]>(who,"list_dealers($1,'',0)",[w])).find(d=>d.id===dealer)!,set=(who:string,product:string,price:number|null)=>call(who,'set_dealer_price($1,$2,$3,$4)',[w,dealer,product,price])
 return {...x,w,product,mira,other,dealer,bill,order,company,set}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
test('a company pays its own price, or less when the usual price is lower',()=>using(async({db,call,w,product,mira,other,dealer,bill,order,set})=>{
 const p=await product('Steel bottle',10000,[{from:50,price:7000}]),each=async(quantity:number,lead:string|null=mira.id)=>(await bill([{product:p,quantity}],owner,lead)).lines[0].price
 for(const who of [agent,analyst,stranger])await assert.rejects(set(who,p,8000),denied);await assert.rejects(set(owner,p,-1),bad);await assert.rejects(set(owner,randomUUID(),8000),stale)
 await set(owner,p,9000);await set(owner,p,8000);assert.deepEqual([await each(1),await each(50),await each(1,other),await each(1,null)],[8000,7000,10000,10000]);await assert.rejects(order([{product:p,quantity:2}],20000),stale);const id=await order([{product:p,quantity:2}],16000)
 assert.deepEqual(await call(owner,'dealer_prices($1,$2)',[w,dealer]),[{product:p,name:'Steel bottle',usual:10000,price:8000}]);for(const who of [analyst,stranger])await assert.rejects(call(who,'dealer_prices($1,$2)',[w,dealer]),denied)
 const send=async(r=randomUUID())=>{for(let i=0;i<2;i++)assert.equal(await call(owner,'send_prices($1,$2,$3)',[w,r,mira.id]),'queued');return (await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[r])).rows[0].body};assert.match(await send(),/^Your price list\n\n• Steel bottle: ₹80\n\n/)
 // What was agreed stays when the company gets another price later.
 await set(owner,p,null);const line=(await call<{version:number,lines:{id:string}[]}>(owner,'get_order($1,$2)',[w,id])).lines[0].id;assert.equal((await bill([{line,quantity:2}],owner,mira.id,id)).total,16000);assert.equal(await each(1),10000);await assert.rejects(send(),stale)
}))
test('the credit limit warns with everything still to pay, and hides what an agent may not see',()=>using(async({db,call,w,product,mira,other,dealer,bill,order,company})=>{
 const p=await product('Copper wire',100000),credit=async(who:string,limit:number|null,version?:number)=>call(who,'set_credit($1,$2,$3,$4)',[w,dealer,version??(await company()).version,limit]);assert.equal((await bill([{product:p,quantity:1}])).credit,undefined)
 for(const who of [agent,analyst,stranger])await assert.rejects(credit(who,1),denied);await assert.rejects(credit(owner,-1),bad);await credit(owner,300000);await assert.rejects(credit(owner,1,0),stale)
 const id=await order([{product:p,quantity:2}],200000);assert.deepEqual((await bill([{product:p,quantity:1}])).credit,{limit:300000,used:200000,over:false});assert.equal((await bill([{product:p,quantity:2}])).credit!.over,true)
 const line=(await call<{lines:{id:string}[]}>(owner,'get_order($1,$2)',[w,id])).lines[0].id;assert.deepEqual((await bill([{line,quantity:3}],owner,mira.id,id)).credit,{limit:300000,used:0,over:false})
 // An order over the limit is still taken: the limit warns, people decide.
 const second=await order([{product:p,quantity:2}],200000);assert.equal((await company()).used,400000);await db.query("update public.orders set paid='paid' where id=$1",[second]);assert.equal((await company()).used,200000)
 await call(owner,"link_dealer($1,$2,$3,'owner')",[w,other,dealer]);await order([{product:p,quantity:1}],100000,randomUUID(),null,other);assert.equal((await bill([{product:p,quantity:1}])).credit!.used,300000);await call(owner,'assign_lead($1,$2,$3,null)',[w,other,(await db.query<{version:number}>('select version from public.leads where id=$1',[other])).rows[0].version])
 const seen=(await bill([{product:p,quantity:1}],agent)).credit!;assert.deepEqual([seen.used,seen.over],[null,true])
}))
test('extras add their price, are written on the line and are kept as agreed',()=>using(async({call,w,product,mira,bill,order,db})=>{
 const dosa=await product('Masala dosa',9000),save=(who:string,version:number|null,list:unknown)=>call(who,'save_extras($1,$2,$3,$4)',[w,dosa,version,JSON.stringify(list)]),cheese={name:'Cheese',price:3000},mild={name:'Less spicy',price:0}
 for(const who of [agent,analyst,stranger])await assert.rejects(save(who,null,[cheese]),denied);for(const wrong of [{},[{name:''}],[cheese,{name:'cheese',price:1}],[{name:'x',price:-1}],Array(13).fill(cheese)])await assert.rejects(save(owner,null,wrong),bad)
 for(let i=0;i<2;i++)await save(owner,null,[cheese,mild]);await assert.rejects(save(owner,7,[cheese]),stale)
 const items=[{product:dosa,quantity:2,extras:['Cheese','Less spicy']},{product:dosa,quantity:1}],sum=await bill(items);assert.deepEqual(sum.lines.map(l=>[l.name,l.price]),[['Masala dosa (Cheese, Less spicy)',12000],['Masala dosa',9000]]);assert.equal(sum.total,33000)
 await assert.rejects(bill([{product:dosa,quantity:1,extras:['Gold']}]),stale);await assert.rejects(bill([{product:dosa,quantity:1,extras:'Cheese'}]),bad);await assert.rejects(bill([{product:dosa,quantity:1,extras:['Cheese','Cheese']}]),stale)
 const id=await order(items,33000);await order(items,33000,id);await assert.rejects(order([{product:dosa,quantity:2},{product:dosa,quantity:1}],27000,id),{code:'23505'});assert.equal((await db.query<{n:number}>('select count(*)::int n from public.order_lines where order_id=$1',[id])).rows[0].n,2)
 await save(owner,0,[{name:'Cheese',price:5000}]);const o=await call<{version:number,lines:{id:string,price:number}[]}>(owner,'get_order($1,$2)',[w,id]);await order(o.lines.map(l=>({line:l.id,quantity:3})),63000,id,o.version);const again=await call<{lines:{name:string,price:number}[]}>(owner,'get_order($1,$2)',[w,id]);assert.deepEqual(again.lines.map(l=>l.price),[12000,9000]);assert.deepEqual((await db.query<{n:number}>("select jsonb_array_length(extras) n from public.order_lines where order_id=$1 order by place",[id])).rows.map(r=>r.n),[2,0])
 assert.match((await db.query<{body:string}>('select body from crm_fake.product_knowledge($1) where id=$2',[w,dosa])).rows[0].body,/Extras: Cheese ₹50\./);await save(owner,1,[]);assert.equal((await db.query('select from crm_fake.product_extras')).rows.length,0);void mira
}))
