import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {cafeName,showCafe} from '../server/show-cafe.ts'
import {floor,tableNeeds} from '../shared/dine.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},made={code:'TB005'},code='29ABCDE1234F1Z5'
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x;await db.query("update public.tenants set category='food' where id=$1",[w])
 const show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['tables','products','orders'].map(key=>({key,shown})))]);await show(true)
 // Prices in paise.
 const dish=async(name:string,price:number,stock:number|null=null)=>{const id=randomUUID();await call(owner,"save_product($1,$2,null,$3,null,'',$4,null,$5,null,true,null,false,'veg')",[w,id,name,price,stock]);return id}
 const look=async(by=owner)=>floor.parse(await call(by,'table_floor($1)',[w])),table=async(name:string)=>(await look()).tables.find(t=>t.name===name)!
 const add=async(at:string,items:object[],agreed:number,by=owner,id:string=randomUUID())=>{await call(by,"add_table_order($1,$2,$3,$4,'Less spicy',$5)",[w,(await table(at)).id,id,JSON.stringify(items),agreed]);return id}
 const guest=async(at:string,id:string=randomUUID())=>{await call(owner,'practice_table_order($1,$2,$3)',[w,(await table(at)).id,id]);return id}
 const order=async(at:string,step:string,minutes:number|null=null,by=owner,n=0)=>{const o=(await table(at)).bill!.orders[n];return call(by,'move_table_order($1,$2,$3,$4,$5)',[w,o.id,o.version,step,minutes])}
 const bill=async(at:string,step:string,how:string|null=null,by=owner)=>{const b=(await table(at)).bill!;return call(by,'move_table_bill($1,$2,$3,$4,$5)',[w,b.id,b.version,step,how])}
 const gst=async(rate:number,number:string|null,by=owner)=>call(by,'save_dine_settings($1,$2,$3,$4)',[w,(await look()).gst.version,rate,number])
 await call(owner,'add_dine_tables($1,$2)',[w,['1','2','10','Garden']])
 return {...x,w,show,dish,look,table,add,guest,order,bill,gst}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
test('a table keeps one bill from the first order until it is paid, and GST adds up to the paisa',()=>using(async({dish,add,look,table,bill,order,gst,db,w})=>{
 const dosa=await dish('Masala dosa',9000),odd=await dish('Chutney',1),first=await add('1',[{product:dosa,quantity:2}],18000);await add('1',[{product:dosa,quantity:2}],18000,owner,first);await add('1',[{product:odd,quantity:1}],1,agent)
 let b=(await table('1')).bill!;assert.deepEqual([b.state,b.orders.length,b.food,b.tax_half,b.total,b.number],['open',2,18001,0,18001,null]);assert.equal(b.orders[0].note,'Less spicy');assert.deepEqual(b.orders.map(o=>o.state),['cooking','cooking'])
 await assert.rejects(gst(5,null),bad);await assert.rejects(gst(5,'NOT A NUMBER'),{code:'23514'});await assert.rejects(gst(5,code,agent),denied);await gst(5,'29 abcde1234f1z5')
 b=(await table('1')).bill!;assert.deepEqual([b.gst,b.tax_half,b.total],[5,450,18901]);await order('1','ready');await bill('1','bill');b=(await table('1')).bill!;assert.deepEqual([b.state,b.number,b.gst_number,b.total],['billed',1,code,18901])
 // A new rate changes no bill that was made.
 await gst(18,code);assert.equal((await table('1')).bill!.total,18901);await assert.rejects(add('1',[{product:dosa,quantity:1}],9000),made);await assert.rejects(order('1','cancel'),made);await order('1','ready',null,owner,1)
 await bill('1','reopen');await add('1',[{product:dosa,quantity:1}],9000);await bill('1','bill');b=(await table('1')).bill!;assert.deepEqual([b.number,b.food,b.tax_half,b.total],[1,27001,2430,31861])
 await assert.rejects(bill('1','paid','cheque'),bad);await db.query("update public.memberships set may_collect=false where tenant_id=$1 and role='agent'",[w]);assert.equal((await look(agent)).may_record,false);await assert.rejects(bill('1','paid','upi',agent),denied);await db.query("update public.memberships set may_collect=true where tenant_id=$1 and role='agent'",[w]);await bill('1','paid','upi',agent);const f=await look();assert.equal(f.tables[0].bill,null);assert.deepEqual(f.today,{bills:1,total:31861});assert.equal(f.paid[0].paid_how,'upi')
 await add('1',[{product:dosa,quantity:1}],9000);await bill('1','bill');assert.equal((await table('1')).bill!.number,2)
 await assert.rejects(db.query("insert into crm_fake.table_bills(tenant_id,table_id,table_name) select tenant_id,id,name from crm_fake.dine_tables where tenant_id=$1 and name='1'",[w]),{code:'23505'})
}))
test("staff accept a guest's first order only, and a refused one frees the table",()=>using(async({dish,guest,table,order,bill,look,call,w})=>{
 await assert.rejects(guest('2'),{code:'TB004'});await dish('Coffee',3000);await dish('Vada',7000);const id=await guest('2');await guest('2',id);let b=(await table('2')).bill!;assert.deepEqual(b.orders.map(o=>[o.state,o.guest,o.minutes]),[['new',true,null]]);assert.equal(b.food,10000)
 await assert.rejects(bill('2','bill'),{code:'TB007'});await assert.rejects(order('2','accept',0),bad);await assert.rejects(order('2','ready'),bad);await order('2','accept',20,agent);await guest('2');b=(await table('2')).bill!;assert.deepEqual(b.orders.map(o=>[o.state,o.minutes]),[['cooking',20],['cooking',20]]);await order('2','accept',5,owner,1);assert.equal((await table('2')).bill!.orders[1].minutes,5)
 // Finished food is taken back by an owner or manager only.
 await order('2','ready',null,agent,1);await assert.rejects(order('2','cancel',null,agent,1),denied);await order('2','cancel',null,owner,1);await order('2','cancel',null,agent);assert.equal((await table('2')).bill,null);await guest('2');await order('2','cancel');assert.equal((await table('2')).bill,null);assert.equal((await look()).paid.length,0)
 const old=(await table('10'));await guest('10');const now=(await table('10')).bill!;await assert.rejects(call(owner,'move_table_bill($1,$2,$3,$4)',[w,now.id,now.version+1,'bill']),stale);assert.equal(old.bill,null)
}))
test('a wrong sum, a hidden dish, too few in stock and a repeated request are safe',()=>using(async({dish,add,table,order,call,db,w})=>{
 const cake=await dish('Cake',5000,3),stock=async()=>(await db.query<{stock:number}>('select stock from public.products where id=$1',[cake])).rows[0].stock
 await assert.rejects(add('1',[{product:cake,quantity:1}],4000),stale);assert.equal((await table('1')).bill,null);assert.equal(await stock(),3);await assert.rejects(add('1',[{product:cake,quantity:4}],20000),{code:'TB004'})
 for(const items of [[],[{product:cake,quantity:0}],[{product:cake,quantity:100}]])await assert.rejects(add('1',items,0),bad);await assert.rejects(add('1',[{product:randomUUID(),quantity:1}],0),stale)
 const id=await add('1',[{product:cake,quantity:2}],10000);assert.equal(await stock(),1);await assert.rejects(add('2',[{product:cake,quantity:2}],10000,owner,id),stale);await order('1','cancel');assert.equal(await stock(),3)
 await call(owner,'save_product($1,$2,$3,$4,null,$5,5000,null,3,null,false,null,false)',[w,cake,(await db.query<{version:number}>('select version from public.products where id=$1',[cake])).rows[0].version,'Cake','']);await assert.rejects(add('1',[{product:cake,quantity:1}],5000),stale)
}))
test('tables are sorted, kept while in use, and closed to other people',()=>using(async({look,table,call,w,dish,add,bill,show,db})=>{
 assert.deepEqual((await look()).tables.map(t=>t.name),['1','2','10','Garden']);await call(owner,'add_dine_tables($1,$2)',[w,['2','3']]);assert.equal((await look()).tables.length,5);for(const names of [[],[' '],['x'.repeat(21)]])await assert.rejects(call(owner,'add_dine_tables($1,$2)',[w,names]),bad)
 const g=await table('Garden');await assert.rejects(call(owner,'rename_dine_table($1,$2,0,$3)',[w,g.id,'10']),{code:'23505'});await call(owner,'rename_dine_table($1,$2,0,$3)',[w,g.id,'Terrace']);await assert.rejects(call(owner,'rename_dine_table($1,$2,0,$3)',[w,g.id,'Roof']),stale)
 const tea=await dish('Tea',2000);await add('Terrace',[{product:tea,quantity:1}],2000);const remove=()=>call(owner,'remove_dine_table($1,$2,1)',[w,g.id]);await assert.rejects(remove(),{code:'TB006'});await bill('Terrace','bill');await bill('Terrace','paid','cash')
 const paid=(await look()).paid[0],back=(by=owner)=>call(by,"move_table_bill($1,$2,$3,'unpaid')",[w,paid.id,paid.version]);await assert.rejects(back(agent),denied);await add('Terrace',[{product:tea,quantity:1}],2000);await assert.rejects(back(),{code:'TB006'})
 for(const by of [analyst,applicants.sunrise])await assert.rejects(look(by),denied);await assert.rejects(add('1',[{product:tea,quantity:1}],2000,analyst),denied);for(const by of [agent,applicants.sunrise])await assert.rejects(call(by,'add_dine_tables($1,$2)',[w,['9']]),denied)
 await show(false);await assert.rejects(add('1',[{product:tea,quantity:1}],2000),{code:'SC001'});await bill('Terrace','bill');await bill('Terrace','paid','card');await remove();assert.equal((await look()).paid[0].table_name,'Terrace')
 const open=(await db.query<{n:number}>("select count(*)::integer n from information_schema.role_table_grants where table_schema='crm_fake' and grantee in ('anon','authenticated') and table_name in ('dine_settings','dine_tables','table_bills','table_orders','table_lines')")).rows[0].n;assert.equal(open,0)
}))
test('the café for trying it out has a table in every state and shares nothing with the other workspaces',async()=>{
 const d=await demoDatabase();try{
  const w=await showCafe(d),f=floor.parse(await d.call(agent,'table_floor($1)',[w]));assert.notEqual(w,d.workspace);assert.equal(cafeName,await d.call(owner,'(select name from tenants where id=$1)',[w]))
  assert.deepEqual(f.tables.map(t=>tableNeeds(t.bill)[0]),['Free','New order','Free','Being cooked','Free','Waiting to pay','Free','Free']);assert.equal(f.tables[5].bill!.total,65100);assert.deepEqual(f.today,{bills:1,total:10500});assert.equal((await d.call<{tables:unknown[]}>(owner,'table_floor($1)',[d.workspace])).tables.length,0)
 }finally{await d.db.close()}
})
