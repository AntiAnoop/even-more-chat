import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},today=dayIn('Asia/Kolkata')
type Order={version:number,state:string,total:number,moves:string[],can_ask:boolean,lines:{id:string,product_id:string|null,price:number,quantity:number,sent:number}[],parts:{id:string,undone:boolean,goods:string}[]}
type Dealer={id:string,version:number,name:string,hidden:number,sold:number,owes:number,people:{lead:string,part:string}[]}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x;await db.query("update public.tenants set category='wholesale' where id=$1",[w])
 await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['dealers','quotes','payments','products','orders'].map(key=>({key,shown:true})))])
 const leads=(await db.query<{id:string,name:string,assigned:string}>('select id,name,assigned from public.leads where tenant_id=$1 order by name',[w])).rows,lead=leads.find(l=>l.name==='Mira Example')!.id
 const product=async(name:string,trade:unknown,price=10000,id:string=randomUUID(),expected:number|null=null,stock:number|null=null)=>{await call(owner,"save_product($1,$2,$3,$4,null,'',$5,null,$6,null,true,null,false,'keep',$7)",[w,id,expected,name,price,stock,trade===undefined?null:JSON.stringify(trade)]);return id}
 const price=(items:unknown,purchase:string|null=null)=>call<{total:number,lines:{price:number}[]}>(owner,'price_order($1,$2,$3,0,0)',[w,purchase,JSON.stringify(items)])
 const order=async(items:unknown,total:number,id:string=randomUUID(),expected:number|null=null)=>{await call(owner,"save_order($1,$2,$3,$4,$5,0,0,'','',$6)",[w,lead,id,expected,JSON.stringify(items),total]);return id}
 const get=(id:string)=>call<Order>(owner,'get_order($1,$2)',[w,id]),move=async(id:string,state:string)=>call(owner,'move_order($1,$2,$3,$4,false)',[w,id,(await get(id)).version,state])
 const part=async(order:string,goods:unknown,id:string=randomUUID(),by=owner,expected?:number)=>{await call(by,'send_part($1,$2,$3,$4,$5,$6,$7,$8)',[w,order,expected??(await get(order)).version,id,JSON.stringify(goods),'Example Transport','LR-1',today]);return id}
 return {...x,w,lead,leads,product,price,order,get,move,part}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
const tiers=[{from:50,price:9000},{from:200,price:8000}]
test('the price goes by quantity, and what was agreed stays until the number changes',()=>using(async({product,price,order,get,call,w,db})=>{
 const p=await product('Steel bottle',{pack:'Box of 24',minimum:24,tiers});await product('Steel bottle',{pack:'Box of 24',minimum:24,tiers},10000,p)
 for(const [quantity,each] of [[1,10000],[49,10000],[50,9000],[199,9000],[200,8000],[99999,8000]])assert.equal((await price([{product:p,quantity}])).lines[0].price,each,String(quantity))
 await assert.rejects(price([{product:p,quantity:100000}]),bad)
 const id=await order([{product:p,quantity:60}],540000),line=(await get(id)).lines[0].id;await product('Steel bottle',{pack:'',minimum:null,tiers:[{from:50,price:7000}]},10000,p,0)
 assert.equal((await price([{line,quantity:60}],id)).lines[0].price,9000);assert.equal((await price([{line,quantity:70}],id)).lines[0].price,7000);assert.equal((await price([{line,quantity:2}],id)).lines[0].price,10000)
 // An older app sends nothing about packs: they stay.
 await call(owner,"save_product($1,$2,1,'Steel bottle',null,'',10000,null,null,null,true,null,false)",[w,p]);assert.deepEqual((await db.query<{tiers:object}>('select tiers from public.products where id=$1',[p])).rows[0].tiers,[{from:50,price:7000}])
 for(const wrong of [{minimum:0},{minimum:'x'},{tiers:[{from:1,price:5}]},{tiers:[{from:5,price:10000}]},{tiers:[{from:9,price:5},{from:8,price:4}]},{tiers:[{from:9,price:5},{from:10,price:5}]},{tiers:Array.from({length:6},(_,i)=>({from:i+2,price:100-i}))},{pack:'x'.repeat(41)},[]])await assert.rejects(product('Odd',wrong),bad,JSON.stringify(wrong))
}))
test('an order leaves in parts, never more than was ordered, and the last part ships it',()=>using(async({product,order,get,move,part,call,w,db})=>{
 const a=await product('Rods',undefined,100,randomUUID(),null,500),b=await product('Nuts',undefined,100),id=await order([{product:a,quantity:100},{product:b,quantity:5}],10500);let o=await get(id);const [x,y]=o.lines
 await assert.rejects(part(id,[{line:x.id,quantity:1}]),stale);await move(id,'confirmed')
 const first=randomUUID(),v=(await get(id)).version;await part(id,[{line:x.id,quantity:40}],first,owner,v);await part(id,[{line:x.id,quantity:40}],first,owner,v);o=await get(id)
 assert.deepEqual([o.state,o.lines.map(l=>l.sent),o.moves,o.parts.length],['confirmed',[40,0],['packed'],1])
 for(const goods of [[{line:x.id,quantity:61}],[{line:randomUUID(),quantity:1}]])await assert.rejects(part(id,goods),stale);for(const goods of [[],[{line:x.id,quantity:0}],[{line:x.id,quantity:1},{line:x.id,quantity:1}],null])await assert.rejects(part(id,goods),bad)
 await assert.rejects(move(id,'cancelled'),bad);await assert.rejects(move(id,'delivered'),bad);await assert.rejects(part(id,[{line:x.id,quantity:1}],randomUUID(),analyst),denied);await assert.rejects(part(id,[{line:x.id,quantity:1}],randomUUID(),applicants.sunrise),denied)
 const wrong=await part(id,[{line:y.id,quantity:5}]);await call(owner,'undo_part($1,$2,$3,$4)',[w,id,(await get(id)).version,wrong]);assert.deepEqual((await get(id)).lines.map(l=>l.sent),[40,0])
 await part(id,[{line:x.id,quantity:60},{line:y.id,quantity:5}]);o=await get(id);assert.deepEqual([o.state,o.lines.map(l=>l.sent),o.moves],['shipped',[100,5],['delivered','returned']]);await assert.rejects(call(owner,'undo_part($1,$2,$3,$4)',[w,id,o.version,first]),stale)
 assert.equal((await db.query("select 1 from public.order_events where order_id=$1 and kind='state' and detail='shipped'",[id])).rows.length,1);assert.equal((await db.query<{stock:number}>('select stock from public.products where id=$1',[a])).rows[0].stock,400)
}))
test('an accepted quote becomes one order at the quoted price',()=>using(async({product,get,call,w,lead,price})=>{
 const p=await product('Cotton roll',{tiers}),q=randomUUID(),id=randomUUID(),make=(order:string,n:number)=>call(owner,'order_quote($1,$2,$3,$4)',[w,q,n,order])
 await call(owner,"save_quote($1,$2,null,$3,'Cotton for March',$4,1000,'','[]',null,$5)",[w,q,lead,JSON.stringify([{name:'cotton roll',quantity:60,price:8500},{name:'Loading',quantity:1,price:5000}]),514000])
 await assert.rejects(make(id,0),stale);await call(owner,"decide_quote($1,$2,0,'sent',null)",[w,q]);await call(owner,"decide_quote($1,$2,1,'accepted',null)",[w,q]);await make(id,2);await make(id,2);await assert.rejects(make(randomUUID(),2),stale)
 const o=await get(id);assert.deepEqual([o.total,o.lines.map(l=>[l.product_id,l.price,l.quantity])],[514000,[[p,8500,60],[null,5000,1]]]);assert.equal((await price([{line:o.lines[0].id,quantity:250}],id)).lines[0].price,8500)
 const row=(await call<{id:string,can_ask:boolean,order:{id:string}}[]>(owner,'lead_quotes($1,$2)',[w,lead])).find(x=>x.id===q)!;assert.deepEqual([row.order.id,row.can_ask],[id,false])
}))
test('a company has several contacts, and an agent never learns about hidden ones',()=>using(async({call,w,db,leads,lead,product,order})=>{
 const id=randomUUID(),save=(by=owner,name='Example Traders',d:string=randomUUID(),n:number|null=null)=>call(by,"save_dealer($1,$2,$3,$4,'Pune','')",[w,d,n,name]),link=(l:string,part:string|null,by=owner,d=id)=>call(by,'link_dealer($1,$2,$3,$4)',[w,l,d,part]),list=(by=owner,words='')=>call<Dealer[]>(by,'list_dealers($1,$2,0)',[w,words])
 await save(owner,undefined,id);await save(owner,undefined,id);await assert.rejects(save(owner,'example traders'),{code:'23505'});await assert.rejects(save(analyst),denied);await assert.rejects(save(applicants.sunrise),denied);await assert.rejects(save(owner,' '),bad)
 const mine=leads.find(l=>l.id===lead)!,other=leads.find(l=>l.name==='Sana Example')!;await db.query("select set_config('crm.automation_owner',(select user_id::text from public.memberships where tenant_id=$1 and role='owner' limit 1),false)",[w]);await db.query('update public.leads set assigned=null where id=$1',[other.id])
 await link(mine.id,'buyer');await link(other.id,'owner');await assert.rejects(link(mine.id,'boss'),bad);await assert.rejects(link(other.id,'buyer',agent),denied)
 const p=await product('Rice',undefined,500);await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',5000)",[w,other.id,randomUUID(),JSON.stringify([{product:p,quantity:10}])])
 await db.query("insert into crm_fake.dues(tenant_id,id,lead_id,title,amount,due_on,created_by) select $1,$2,$3,'Rice bill',3000,$4,created_by from crm_fake.dealers where id=$5",[w,randomUUID(),other.id,addDays(today,-3),id])
 const all=(await list())[0],seen=(await list(agent))[0];assert.deepEqual([all.people.length,all.hidden,all.sold,all.owes],[2,0,5000,3000]);assert.deepEqual([seen.people.map(x=>x.lead),seen.hidden,seen.sold,seen.owes],[[mine.id],1,0,0]);assert.equal((await list(agent,other.name)).length,0)
 const r=await call<{areas:object[],dealers:object[]}>(owner,'dealer_report($1,30)',[w]);assert.deepEqual(r.areas,[{name:'Pune',orders:1,sold:5000,owed:3000}]);assert.deepEqual((await call<{dealers:{name:string}[]}>(agent,'dealer_report($1,30)',[w])).dealers,[])
 await link(mine.id,null);await assert.rejects(link(mine.id,null),stale);assert.deepEqual(await list(agent),[]);await assert.rejects(call(agent,'remove_dealer($1,$2,0)',[w,id]),denied);await call(owner,'remove_dealer($1,$2,0)',[w,id]);assert.deepEqual(await list(),[])
}))
