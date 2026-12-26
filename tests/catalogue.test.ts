import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {runAutomations} from '../server/automation.ts'

const {owner,manager,agent,analyst}=people,stranger=applicants.sunrise,bad={code:'22023'},denied={code:'42501'},stale={code:'P0001'}
type Shelf={sold_out:string[],collections:{id:string,version:number,name:string,products:string[]}[],asks:{lead:string,product:string,ready:boolean,told_at:string|null}[]}
async function setup(){
 const x=await demoDatabase(),{db,call,workspace:w}=x;await call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify(['products','orders'].map(key=>({key,shown:true})))])
 const add=async(name:string,stock:number|null,price=10000)=>{const id=randomUUID();await call(owner,"save_product($1,$2,null,$3,null,'',$4,null,$5,null,true,null,false)",[w,id,name,price,stock]);return id}
 const {rows:[mira]}=await db.query<{id:string,thread:string}>("select l.id,t.id thread from public.leads l join crm_fake.threads t on t.lead_id=l.id where l.tenant_id=$1 and l.name='Mira Example'",[w])
 const shelf=(who=owner)=>call<Shelf>(who,'shelf($1)',[w]),stock=(id:string,n:number)=>db.query('update public.products set stock=$2 where id=$1',[id,n]),names=async(kind:string)=>(await call<{name:string}[]>(owner,"list_products($1,'',$2,0)",[w,kind])),body=async(id:string)=>(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[id])).rows[0]?.body
 return {...x,w,add,mira,shelf,stock,names,body}
}
test('collections hold products of this workspace, filter the list and go out in a chat',async()=>{const x=await setup(),{db,call,w,add,mira,shelf,stock,body}=x;try{
 const lamp=await add('Clay lamp',5),toran=await add('Door toran',0),id=randomUUID(),save=(who:string,version:number|null,name:string,list:string[],c=id)=>call(who,'save_collection($1,$2,$3,$4,$5)',[w,c,version,name,list])
 for(const who of [agent,analyst,stranger])await assert.rejects(save(who,null,'Festive',[lamp]),denied);await assert.rejects(save(owner,null,' ',[lamp]),bad)
 for(let i=0;i<2;i++)await save(manager,null,'Festive',[lamp,toran,randomUUID()]);await assert.rejects(save(owner,null,'festive',[lamp],randomUUID()),{code:'23505'});await assert.rejects(save(owner,4,'Festive',[]),stale)
 assert.deepEqual((await shelf(agent)).collections.map(c=>[c.name,c.products.length]),[['Festive',2]]);for(const who of [analyst,stranger])await assert.rejects(shelf(who),denied)
 const listed=async(kind:string)=>(await db.query<{n:number}>('select count(*)::int n from crm_fake.collection_items where collection_id=$1',[kind])).rows[0].n;assert.equal(await listed(id),2)
 const send=async(who=owner)=>{const r=randomUUID();for(let i=0;i<2;i++)assert.equal(await call(who,'send_collection($1,$2,$3,$4)',[w,mira.thread,r,id]),'queued');return body(r)};await assert.rejects(send(stranger),denied);assert.match(await send(),/^From our collection Festive:\n\n• Clay lamp: ₹100\n\n/)
 await stock(lamp,0);await assert.rejects(send(),stale);await save(owner,0,'Diwali',[toran]);assert.deepEqual((await shelf()).collections[0].products,[toran]);await assert.rejects(call(owner,'remove_collection($1,$2,0)',[w,id]),stale);await call(owner,'remove_collection($1,$2,1)',[w,id]);assert.equal((await shelf()).collections.length,0)
}finally{await db.close()}})
test('sold out for today stops new orders and the menu, and is over the next day',async()=>{const x=await setup(),{db,call,w,add,mira,shelf,body}=x;try{
 const dosa=await add('Masala dosa',null),idli=await add('Idli',null),set=(who:string,on:boolean)=>call(who,'set_sold_out($1,$2,$3)',[w,dosa,on]),items=()=>db.query('select * from crm_fake.order_items($1,null,$2,null)',[w,JSON.stringify([{product:dosa,quantity:1}])]),menu=async()=>{const r=randomUUID();await call(owner,'send_menu($1,$2,$3)',[w,mira.thread,r]);return body(r)}
 for(const who of [analyst,stranger])await assert.rejects(set(who,true),denied);assert.match(await menu(),/Masala dosa/);for(let i=0;i<2;i++)await set(agent,true);assert.deepEqual((await shelf()).sold_out,[dosa]);await assert.rejects(items(),stale);const now=await menu();assert.ok(!now.includes('Masala dosa')&&now.includes('Idli'))
 assert.match((await db.query<{body:string}>('select body from crm_fake.product_knowledge($1) where id=$2',[w,dosa])).rows[0].body,/Sold out for today/)
 await db.query('update crm_fake.sold_out set day=day-1');assert.deepEqual((await shelf()).sold_out,[]);assert.equal((await items()).rows.length,1);await set(owner,true);await set(owner,false);assert.equal((await items()).rows.length,1);void idli
}finally{await db.close()}})
test('those who asked are told once when it is back, by hand or by an automation',async()=>{const x=await setup(),{db,call,w,add,mira,shelf,stock,body}=x;try{
 const bag=await add('Canvas bag',0),cup=await add('Tea cup',0),full=await add('Full shelf',4),ask=(who:string,product:string,on=true,lead=mira.id)=>call(who,'ask_stock($1,$2,$3,$4)',[w,lead,product,on]),tell=(r=randomUUID(),product=bag)=>call<string>(owner,'tell_stock($1,$2,$3,$4)',[w,r,mira.id,product])
 for(const who of [analyst,stranger])await assert.rejects(ask(who,bag),denied);await assert.rejects(ask(owner,full),stale);for(let i=0;i<2;i++)await ask(owner,bag);await ask(owner,cup);assert.deepEqual((await shelf()).asks.map(a=>a.ready),[false,false]);await assert.rejects(tell(),stale)
 await stock(bag,3);const r=randomUUID();for(let i=0;i<2;i++)assert.equal(await tell(r),'queued');assert.match(await body(r),/^Good news! Canvas bag is back\.\n₹100\n/);assert.ok((await shelf()).asks.find(a=>a.product===bag)!.told_at)
 // The automation tells only the ones nobody told, in one message for each product.
 const template=randomUUID(),f=randomUUID(),lead=randomUUID();await call(owner,"save_template($1,$2,null,'back_again','en','marketing','Hello {{name}}, {{what}} is back at {{total}}.',$3)",[w,template,JSON.stringify({name:'Mira',what:'Bag',total:'₹100'})]);await call(owner,'submit_template($1,$2,0)',[w,template]);await db.query('select crm_fake.review_templates()')
 const graph=(status:string,wait:number,part='what')=>JSON.stringify({trigger:{type:'later',status,wait},steps:[{id:'t',type:'template',template,mapping:{name:{from:'name'},what:{from:'order',part},total:{from:'order',part:'total'}}}]});const make=async(id:string,g:string)=>{await call(owner,"save_workflow($1,$2,null,'Back',$3)",[w,id,g]);await call(owner,'publish_workflow($1,$2,0)',[w,id])}
 await assert.rejects(make(randomUUID(),graph('stock',2)));await assert.rejects(make(randomUUID(),graph('stock',0,'day')));await make(f,graph('stock',0))
 await call(owner,"capture_lead($1,$2,'Asks twice','+919811350099',null,null)",[w,lead]);await call(owner,"record_consent($1,$2,$3,true,'Signed form')",[w,lead,randomUUID()]);await stock(bag,0);for(const p of [bag,cup])await ask(owner,p,true,lead);await stock(bag,2);await stock(cup,2)
 const at=async(hour:string)=>{await db.query('update public.workflows set last_slot=null');return (await db.query<{n:number}>("select crm_fake.later_events((crm_fake.today($1)||'T'||$2||':00+05:30')::timestamptz) n",[w,hour])).rows[0].n};assert.equal(await at('07:00'),0);assert.equal(await at('12:00'),3);assert.equal(await at('14:00'),0)
 await stock(cup,0);await db.query("update public.workflows set last_slot='infinity'");await runAutomations(db)
 assert.deepEqual((await db.query<{body:string}>('select body from crm_fake.outbound_intents where lead_id=$1',[lead])).rows.map(r=>r.body),['Hello Asks twice, Canvas bag is back at ₹100.']);assert.deepEqual((await db.query<{reason:string}>('select reason from crm_fake.runs where workflow_id=$1 and lead_id=$2 and reason is not null',[f,lead])).rows,[{reason:'stock_gone'}])
 const asks=(await db.query<{told:boolean}>('select told_at is not null told from crm_fake.stock_asks where lead_id=$1 and product_id=$2',[lead,bag])).rows;assert.deepEqual(asks,[{told:true}]);assert.equal((await call<{stock_asks:unknown[]}>(owner,'export_lead($1,$2)',[w,lead])).stock_asks.length,2);await ask(owner,cup,false,lead);assert.equal((await shelf()).asks.filter(a=>a.lead===lead).length,1)
}finally{await db.close()}})
