import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {addDays,dayIn} from '../shared/visit.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'},full={code:'TB001'},today=dayIn('Asia/Kolkata')
type Over={kind?:string,count?:number,party?:number,day?:string,from?:string,till?:string}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w,ids}=x;await db.query("update public.tenants set category='food' where id=$1",[w])
 const show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['tables','products','orders'].map(key=>({key,shown})))]);await show(true)
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select h.id,h.lead_id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0]
 const kind=async(name:string,seats:number,total:number,id:string=randomUUID(),expected:number|null=null,by=owner)=>{await call(by,'save_table_kind($1,$2,$3,$4,$5,$6)',[w,id,expected,name,seats,total]);return id}
 const four=await kind('Window table',4,2),book=async(o:Over={},id:string=randomUUID(),expected:number|null=null,by=owner)=>{await call(by,"save_table_booking($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Birthday')",[w,id,expected,lead,o.kind??four,o.count??1,o.party??4,o.day??today,o.from??'19:00',o.till??'20:30']);return id}
 const move=(id:string,expected:number,to:string,by=owner)=>call(by,'move_table_booking($1,$2,$3,$4)',[w,id,expected,to]),free=async(from='19:00',till='20:30')=>(await call<{free:number}[]>(owner,'free_tables($1,$2,$3,$4,null)',[w,today,from,till]))[0].free
 const dish=async(name:string,food:string|null|undefined,price=10000,id:string=randomUUID(),expected:number|null=null)=>{await call(owner,`save_product($1,$2,$3,$4,null,'',$5,null,null,null,true,null,false${food===undefined?'':',$6'})`,[w,id,expected,name,price,...food===undefined?[]:[food]]);return id}
 const order=async(items:object[],agreed:number,pickup?:boolean|null,id:string=randomUUID(),expected:number|null=null)=>{await call(owner,`save_order($1,$2,$3,$4,$5,0,0,'','',$6${pickup===undefined?'':',null,$7'})`,[w,lead,id,expected,JSON.stringify(items),agreed,...pickup===undefined?[]:[pickup]]);return id}
 const body=async(id:string)=>(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[id])).rows[0].body
 return {...x,ids,w,lead,thread,four,kind,book,move,free,dish,order,body,show}
}
const using=async(work:(x:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const x=await setup();try{await work(x)}finally{await x.db.close()}}
test('a table goes to one party at a time, and leaving early frees it',()=>using(async({book,move,free,four,kind,w,call})=>{
 const a=await book();await book({},a);await book({from:'20:00',till:'21:00'});await assert.rejects(book({from:'20:00',till:'20:30'}),full);await book({from:'20:30',till:'21:00'});assert.equal(await free('19:00','20:00'),1);assert.equal(await free(),0)
 await assert.rejects(book({party:9,count:2,from:'12:00',till:'13:00'}),{code:'TB002'});await book({party:8,count:2,from:'12:00',till:'13:00'});await assert.rejects(book({party:1,from:'12:30',till:'13:30'}),full)
 await assert.rejects(call(owner,'remove_table_kind($1,$2,0)',[w,four]),{code:'TB003'});await move(a,0,'seated');await move(a,1,'done');const b=await book();await assert.rejects(move(a,2,'planned'),full);await move(b,0,'missed');await move(a,2,'planned');await kind('Window table',4,1,four,0);assert.equal(await free(),0)
}))
test('odd table bookings are refused, and other companies see nothing',()=>using(async({book,move,kind,show,call,w})=>{
 for(const o of [{count:0},{party:0},{from:'19:10'},{till:'19:00'},{from:'10:00',till:'17:00'},{day:'2200-01-01'}] as Over[])await assert.rejects(book(o),bad,JSON.stringify(o));await assert.rejects(book({kind:randomUUID()}),stale);for(const by of [analyst,applicants.sunrise])await assert.rejects(book({},randomUUID(),null,by),denied)
 await assert.rejects(kind('Sofa',0,1),bad);await assert.rejects(kind('window TABLE',2,1),{code:'23505'});await assert.rejects(kind('Sofa',2,1,randomUUID(),null,agent),denied);const a=await book({day:addDays(today,1)});await assert.rejects(move(a,0,'seated'),bad);await move(a,0,'cancelled');await assert.rejects(book({},a,1),stale);await assert.rejects(call(owner,"list_table_bookings($1,'x',0)",[w]),bad);await show(false);await assert.rejects(book(),{code:'SC001'})
}))
test('the menu keeps its veg marks, also when an older app saves a dish',()=>using(async({call,w,db,dish,thread,body})=>{
 const paneer=await dish('Paneer tikka','veg',28000);await dish('Paneer tikka','veg',28000,paneer);await dish('Chicken curry','nonveg',35000);await dish('Egg roll','egg',9000);await dish('Paneer tikka',undefined,29000,paneer,0)
 const food=async()=>(await db.query<{food:string|null}>('select food from public.products where id=$1',[paneer])).rows[0].food;assert.equal(await food(),'veg');await assert.rejects(dish('Soup','fish'),bad);const sent=randomUUID(),send=(by=owner)=>call(by,'send_menu($1,$2,$3)',[w,thread,sent]);assert.equal(await send(),'queued');assert.equal(await send(),'queued');await assert.rejects(send(analyst),denied)
 assert.match(await body(sent),/^Our menu\n\nVeg\n• Paneer tikka: ₹290\n\nWith egg\n• Egg roll: ₹90\n\nNon-veg\n• Chicken curry: ₹350\n/);await dish('Paneer tikka',null,29000,paneer,1);assert.equal(await food(),null)
}))
test('a food order can be picked up, speaks like a kitchen, and shows what sells',()=>using(async({call,w,db,dish,order,lead,thread,book,body})=>{
 const tea=await dish('Masala tea','veg',2000),roll=await dish('Egg roll','egg',9000),a=await order([{product:tea,quantity:3},{product:roll,quantity:1}],15000,true);await order([{product:tea,quantity:3},{product:roll,quantity:1}],15000,true,a);await order([{product:tea,quantity:1}],2000)
 const get=(id:string)=>call<{version:number,pickup:boolean}>(owner,'get_order($1,$2)',[w,id]),line=async(id:string)=>(await db.query<{id:string}>('select id from public.order_lines where order_id=$1 order by place',[id])).rows[0].id;assert.equal((await get(a)).pickup,true);await order([{line:await line(a),quantity:2}],4000,undefined,a,0);assert.equal((await get(a)).pickup,true)
 for(const to of ['confirmed','packed','shipped','delivered'])await call(owner,'move_order($1,$2,$3,$4,true)',[w,a,(await get(a)).version,to]);const said=(await db.query<{body:string}>("select body from public.lead_activity where lead_id=$1 and body like 'Order %' order by at",[lead])).rows.map(r=>r.body);for(const word of ['Order accepted: #','Order being cooked: #','Order ready to pick up: #','Order picked up: #'])assert.ok(said.some(b=>b.startsWith(word)),word)
 const words=async(state:string,pickup:boolean)=>(await db.query<{v:string|null}>("select crm_fake.kitchen_words($1,$2,$3,'en') v",[w,state,pickup])).rows[0].v;assert.equal(await words('shipped',false),'on the way');await db.query("update public.tenants set category='d2c' where id=$1",[w]);assert.equal(await words('shipped',false),null)
 const r=await call<{orders:number,pickup:number,dishes:{name:string,n:number}[],hours:{n:number}[],weekdays:{n:number}[]}>(owner,'food_report($1,30)',[w]);assert.ok(r.orders>=2);assert.equal(r.pickup,1);assert.equal(r.dishes.find(d=>d.name==='Masala tea')?.n,3);assert.equal(r.hours.reduce((n,h)=>n+h.n,0),r.orders);assert.equal(r.weekdays.reduce((n,h)=>n+h.n,0),r.orders);await assert.rejects(call(owner,'food_report($1,8)',[w]),bad);await assert.rejects(call(applicants.sunrise,'food_report($1,30)',[w]),denied)
 const t=await book(),sent=randomUUID(),send=()=>call(owner,'send_table_booking($1,$2,$3,$4,0)',[w,thread,sent,t]);assert.equal(await send(),'queued');assert.equal(await send(),'queued');assert.match(await body(sent),/^Table booking #1\nGuests: 4\nTable: Window table\nDay: .*\nTime: 7:00 pm to 8:30 pm\n/)
}))
