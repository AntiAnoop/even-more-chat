import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {offerList} from '../shared/offer.ts'
import {quote} from '../shared/shop.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},day=(n:number)=>addDays(dayIn('Asia/Kolkata'),n)
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d;await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'offers',shown:true}])])
 const bag=randomUUID(),lead=async(name:string)=>(await db.query<{id:string}>('select id from public.leads where tenant_id=$1 and name=$2',[w,name])).rows[0].id,mira=await lead('Mira Example'),arjun=await lead('Arjun Example')
 await call(owner,"save_product($1,$2,null,'Bag',null,'',100000,null,null,null,true,null,false)",[w,bag])
 const save=async(coupon:object|null,o:{id?:string,expected?:number|null,from?:string,to?:string,who?:string}={})=>{const id=o.id??randomUUID();await call(o.who??owner,"save_offer($1,$2,$3,'Sale','',$4,$5,null,$6)",[w,id,o.expected??null,o.from??day(0),o.to??day(3),coupon&&JSON.stringify({once:true,...coupon})]);return id}
 const price=async(code:string,n=1,who=mira,purchase:string|null=null)=>quote.parse(await call(owner,'price_order($1,$2,$3,0,0,$4,$5)',[w,purchase,JSON.stringify([{product:bag,quantity:n}]),code,who]))
 const buy=async(code:string|null,agreed:number,o:{who?:string,id?:string,expected?:number|null,n?:number,discount?:number}={})=>{const id=o.id??randomUUID();await call(owner,"save_order($1,$2,$3,$4,$5,0,$6,'','',$7,$8)",[w,o.who??mira,id,o.expected??null,JSON.stringify([{product:bag,quantity:o.n??1}]),o.discount??0,agreed,code]);return id}
 const list=async()=>offerList.parse(await call(owner,'list_offers($1)',[w])).offers,order=async(id:string)=>call<{discount:number,total:number,coupon:string|null,version:number}>(owner,'get_order($1,$2)',[w,id])
 return {...d,w,bag,mira,arjun,save,price,buy,list,order}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a code takes off what it says, with a highest and a smallest order',()=>using(async({save,price,buy,order,list})=>{
 await save({code:'ten10',percent:10,most:15000,minimum:150000});await save({code:'FLAT',amount:500000});assert.deepEqual([(await price('TEN10')).coupon_problem,(await price('TEN10')).minimum],['minimum',150000]);const two=await price(' ten10 ',2);assert.deepEqual([two.discount,two.total,two.coupon_problem],[15000,185000,null])
 assert.equal((await price('FLAT')).total,0);assert.equal((await price('NOPE')).coupon_problem,'unknown');const id=await buy('ten10',185000,{n:2,discount:999});const o=await order(id);assert.deepEqual([o.discount,o.total,o.coupon],[15000,185000,'TEN10']);await assert.rejects(buy('ten10',100000),stale)
 const c=(await list()).find(x=>x.coupon?.code==='TEN10')!.coupon!;assert.deepEqual([c.used,c.given],[1,15000])
}))
test('once for each customer, and only as often as allowed; cancelling gives it back',()=>using(async({save,price,buy,arjun,mira,call,w,order})=>{
 await save({code:'ONE',amount:10000,uses:1});const id=randomUUID();await buy('ONE',90000,{id});await buy('ONE',90000,{id});assert.equal((await price('ONE')).coupon_problem,'used_up');assert.equal((await price('ONE',1,arjun)).coupon_problem,'used_up');await assert.rejects(buy('ONE',90000,{who:arjun}),stale)
 // Changing the order that has it is fine.
 assert.equal((await price('ONE',3,mira,id)).total,290000);await buy('ONE',290000,{id,expected:0,n:3});assert.equal((await order(id)).discount,10000)
 await call(owner,"move_order($1,$2,$3,'cancelled',true)",[w,id,(await order(id)).version]);assert.equal((await price('ONE')).coupon_problem,null);await save({code:'EACH',amount:10000});await buy('EACH',90000);assert.equal((await price('EACH')).coupon_problem,'had_it');assert.equal((await price('EACH',1,arjun)).coupon_problem,null)
}))
test('a code follows the days of its offer, and an order keeps it when the offer goes',()=>using(async({db,save,price,buy,call,w,order})=>{
 await save({code:'LATER',percent:5},{from:day(1)});assert.equal((await price('LATER')).coupon_problem,'soon');const offer=await save({code:'NOW',percent:5}),id=await buy('NOW',95000);await call(owner,'stop_offer($1,$2,0)',[w,offer]);assert.equal((await price('NOW')).coupon_problem,'over');await buy('NOW',190000,{id,expected:0,n:2})
 await call(owner,'stop_offer($1,$2,1)',[w,offer]);assert.equal((await order(id)).coupon,'NOW');assert.equal((await db.query('select 1 from public.orders where offer_id is not null')).rows.length,0)
}))
test('an offer with a code says it in the chat',()=>using(async({db,save,call,w,mira})=>{
 const id=await save({code:'CHAT',percent:10,most:50000,minimum:99900}),thread=(await db.query<{id:string}>('select id from crm_fake.threads where lead_id=$1',[mira])).rows[0].id,request=randomUUID();await call(owner,'send_offer($1,$2,$3,$4)',[w,thread,request,id])
 assert.match((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,/^Sale\nCode CHAT: 10% off, up to ₹500, on orders of ₹999 or more\nLast date: /);assert.deepEqual(await call(agent,'live_coupons($1)',[w]),['CHAT'])
}))
test('wrong codes and wrong people are refused',()=>using(async({save,call,w,bag,mira})=>{
 for(const c of [{code:'AB',percent:5},{code:'A B C',percent:5},{code:'कूपन',percent:5},{code:'BOTH',percent:5,amount:500},{code:'NONE'},{code:'BIG',percent:101},{code:'ZERO',percent:0},{code:'TEXT',percent:'5'},{code:'HALF',percent:5.5},{code:'MOST',amount:500,most:500},{code:'USES',percent:5,uses:0},{code:'HUGE',percent:9999999999},{code:'ONCE',percent:5,once:null}])await assert.rejects(save(c),(e:{code:string})=>['22023','23514'].includes(e.code),JSON.stringify(c))
 await save({code:'SAME',percent:5});await assert.rejects(save({code:'same',percent:6}),{code:'23505'});for(const who of [agent,analyst,applicants.sunrise])await assert.rejects(save({code:'WHO',percent:5},{who}),denied)
 for(const who of [analyst,applicants.sunrise]){await assert.rejects(call(who,'live_coupons($1)',[w]),denied);await assert.rejects(call(who,"price_order($1,null,$2,0,0,'SAME',$3)",[w,JSON.stringify([{product:bag,quantity:1}]),mira]),denied)}
 await assert.rejects(call(owner,"price_order($1,null,$2,0,0,'SAME',$3)",[w,JSON.stringify([{product:bag,quantity:1}]),randomUUID()]),denied);await assert.rejects(call(owner,"save_offer($1,$2,null,'x','',$3,$3,null,'[]')",[w,randomUUID(),day(0)]),bad)
}))
