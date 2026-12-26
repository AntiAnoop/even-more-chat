import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {readCsv} from '../shared/csv.ts'
import {guessColumns,money,paiseOf,productRow,wholeOf} from '../shared/shop.ts'

const {owner,manager,agent,analyst}=people,denied={code:'42501'},invalid={code:'22023'},stale={code:'P0001'},full={code:'54000'},closed={code:'55000'}
export const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',other='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
type Order={id:string,number:number,version:number,state:string,paid:string,total:number,subtotal:number,external:string|null,tracking:string|null,moves:string[],lines:{id:string,product_id:string|null,name:string,code:string|null,price:number,quantity:number,sum:number,taken:boolean}[],events:{kind:string,detail:string|null,by:string|null}[]}
type Item={code?:string|null,about?:string,price?:number|null,sale?:number|null,stock?:number|null,link?:string|null,shown?:boolean|null,photo?:string|null,clear?:boolean}
async function setup(){
 const demo=await demoDatabase(),{db,ids,call,workspace:w}=demo
 const rows=async<T>(sql:string,args:unknown[]=[])=>(await db.query<T>(sql,args)).rows,one=async<T>(sql:string,args:unknown[]=[])=>(await rows<T>(sql,args))[0]
 // Several rows, read as one member.
 const as=async<T>(who:string,sql:string,args:unknown[]=[])=>db.transaction(async tx=>{await tx.query("select set_config('app.uid',$1,true)",[ids[who]]);return (await tx.query<T>(sql,args)).rows})
 const product=async(name:string|null,i:Item={},who=owner,id=randomUUID(),expected:number|null=null)=>{await call(who,'save_product($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[w,id,expected,name,i.code??null,i.about??'',i.price===undefined?100000:i.price,i.sale??null,i.stock??null,i.link??null,i.shown===undefined?true:i.shown,i.photo??null,i.clear??false]);return id}
 const start=Date.now()
 const stock=async(id:string)=>(await one<{stock:number|null}>('select stock from public.products where id=$1',[id])).stock
 const lead=(name:string)=>one<{id:string,version:number}>('select id,version from public.leads where tenant_id=$1 and name=$2',[w,name])
 const get=(id:string,who=owner)=>call<Order>(who,'get_order($1,$2)',[w,id])
 const buy=async(to:string,items:object[],agreed:number,{id=randomUUID(),expected=null as number|null,delivery=0,discount=0,address='',note='',who=owner}={})=>{await call(who,'save_order($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[w,to,id,expected,JSON.stringify(items),delivery,discount,address,note,agreed]);return id}
 const move=async(id:string,to:string,restock=true,who=owner)=>call<string[]>(who,'move_order($1,$2,$3,$4,$5)',[w,id,(await get(id)).version,to,restock])
 const cart=async(id:string,{person='Nila Shopper' as string|null,phone='+919811220001' as string|null,ago=120,items=[{name:'Hoodie',code:'HD',quantity:1,price:99900}] as unknown,link='https://shop.example.com/c/1' as string|null,updates=false,proof=null as string|null}={})=>
   (await one<{v:string}>("select crm_fake.receive_cart($1,$2,$3,$4,$5::timestamptz,$6,$7,$8,$9) v",[w,id,person,phone,new Date(start-ago*60000).toISOString(),JSON.stringify(items),link,updates,proof])).v
 const order=async(id:string,{person='Nila Shopper' as string|null,phone='+919811220001' as string|null,items=[{name:'Hoodie',code:'hd',quantity:2,price:99900}] as unknown,details={} as object,from=null as string|null,updates=false,proof=null as string|null}={})=>
   (await one<{v:string}>('select crm_fake.receive_order($1,$2,$3,$4,clock_timestamp(),$5,$6,$7,$8,$9) v',[w,id,person,phone,JSON.stringify(items),JSON.stringify(details),from,updates,proof])).v
 return {...demo,w,ids,rows,one,as,product,stock,lead,get,buy,move,cart,order}
}
test('money is written as in India',async()=>{
 const {db,one}=await setup()
 try{for(const [paise,text] of [[0,'₹0'],[5,'₹0.05'],[99900,'₹999'],[129900,'₹1,299'],[129950,'₹1,299.50'],[12990000,'₹1,29,900'],[100000000000,'₹1,00,00,00,000']] as const)assert.equal((await one<{v:string}>('select crm_fake.rupees($1) v',[paise])).v,text)}finally{await db.close()}
})
test('products: roles, checks, photos, search and removal',async()=>{
 const {db,call,w,rows,one,as,product,lead,buy,get}=await setup()
 try{
 const list=(who:string,search='',kind='',skip=0)=>call(who,'list_products($1,$2,$3,$4)',[w,search,kind,skip])
 const names=async(kind:string,search='')=>(await as<{name:string}>(agent,'select name from public.list_products($1,$2,$3,0)',[w,search,kind])).map(r=>r.name)
 assert.equal((await one<{v:boolean}>('select crm_fake.shop_on($1) v',[w])).v,false)
 for(const who of [agent,analyst])await assert.rejects(product('Kit',{},who),denied)
 await assert.rejects(list(analyst),denied)
 for(const bad of [{price:null},{price:-1},{price:1000000001},{sale:100000},{sale:-1},{stock:-1},{stock:1000001},{link:'http://example.com'},{link:'https://nodot'},{link:'https://example.com/<b>'},{code:'x'.repeat(41)},{about:'x'.repeat(1001)},{shown:null},{photo:'JVBERi0xLjQK'},{photo:'@@@@'},{photo:'A'.repeat(1398108)},{photo:pixel,clear:true}])await assert.rejects(product('Kit',bad),invalid,JSON.stringify(bad).slice(0,60))
 for(const name of [null,'  ','a\nb','x'.repeat(101)])await assert.rejects(product(name),invalid)
 const id=randomUUID(),kit={code:'KIT-1',price:129900,sale:99900,stock:3,link:'https://example.com/kit?a=1',photo:pixel}
 await product('Prospectus kit',kit,manager,id);await product('Prospectus kit',kit,manager,id);assert.equal((await rows('select 1 from crm_fake.product_photos')).length,1)
 await assert.rejects(product('Another',kit,manager,id),invalid);await assert.rejects(product('Copy',{code:'kit-1'}),{code:'23505'})
 assert.equal((await one<{v:boolean}>('select crm_fake.shop_on($1) v',[w])).v,true)
 assert.deepEqual(await call(agent,'product_photo($1,$2)',[w,id]),{type:'image/png',data:pixel});await assert.rejects(call(analyst,'product_photo($1,$2)',[w,id]),denied)
 // Without a new picture the old one stays; a new one replaces it and leaves nothing behind.
 await product('Prospectus kit',{...kit,photo:null},owner,id,0);assert.deepEqual(await call(agent,'product_photo($1,$2)',[w,id]),{type:'image/png',data:pixel})
 await assert.rejects(product('Prospectus kit',kit,owner,id,0),stale);await product('Prospectus kit',{...kit,photo:other},owner,id,1);assert.equal((await rows('select 1 from crm_fake.product_photos')).length,1)
 await product('Hoodie',{stock:0});await product('Notebook',{shown:false});await product('Badge')
 assert.deepEqual([await names(''),await names('in_stock'),await names('low'),await names('out'),await names('hidden'),await names('shown'),await names('','kit-1')],[['Badge','Hoodie','Notebook','Prospectus kit'],['Badge','Notebook','Prospectus kit'],['Prospectus kit'],['Hoodie'],['Notebook'],['Badge','Hoodie','Prospectus kit'],['Prospectus kit']])
 await assert.rejects(list(owner,'','odd'),invalid);await assert.rejects(list(owner,'','',-1),invalid);await assert.rejects(list(owner,'x'.repeat(61)),invalid)
 // Removing a product keeps the order as it was agreed.
 const mira=await lead('Mira Example'),order=await buy(mira.id,[{product:id,quantity:2}],199800)
 await assert.rejects(call(agent,'remove_product($1,$2,2)',[w,id]),denied);await assert.rejects(call(owner,'remove_product($1,$2,1)',[w,id]),stale);await call(owner,'remove_product($1,$2,2)',[w,id])
 const kept=await get(order);assert.deepEqual([kept.lines[0].name,kept.lines[0].price,kept.lines[0].product_id,kept.total],['Prospectus kit',99900,null,199800]);assert.equal((await rows('select 1 from crm_fake.product_photos')).length,0)
 // Limits.
 await db.query("insert into public.products(tenant_id,id,name,price,created_by) select $1,gen_random_uuid(),'Many '||n,100,(select id from auth.users limit 1) from generate_series(1,997) n",[w]);await assert.rejects(product('One more'),full)
 }finally{await db.close()}
})
test('the photo space has a limit',async()=>{
 const {db,w,product}=await setup()
 try{await db.query("insert into crm_fake.product_photos(tenant_id,type,bytes) select $1,'image/png',decode(repeat('00',1048576),'hex') from generate_series(1,60)",[w]);await product('Plain');await assert.rejects(product('Kit',{photo:pixel}),full)
 assert.ok((await db.query<{n:number}>('select crm_fake.tidy_shop() n')).rows[0].n>=60);await product('Kit',{photo:pixel})}finally{await db.close()}
})
test('a file of products is checked row by row and never deletes',async()=>{
 const {db,call,w,rows,one,product}=await setup()
 try{
 const take=(items:unknown,apply:boolean,request=randomUUID(),who=owner)=>call<{added:number,updated:number,rows:string[]}>(who,'import_products($1,$2,$3,$4)',[w,request,JSON.stringify(items),apply])
 await product('Hoodie',{code:'HD',price:99900,stock:4,about:'Warm'});await product('Stays')
 const items=[{code:'hd',name:'Hoodie blue',price:109900},{code:'NB',name:'Notebook',price:4950,sale:3900,stock:null,shown:false},{code:'nb',name:'Again',price:1},{code:'',name:'No code',price:1},{code:'A1',name:'',price:1},{code:'A2',name:'A',price:'abc'},{code:'A3',name:'A',price:100,sale:100},{code:'A4',name:'A',price:100,stock:'many'},{code:'A5',name:'A',price:100,link:'ftp://x'},{code:'A6',name:'A'},{code:'A7',name:'A',price:1.5},{code:'A8',name:'A',price:1e11},{code:'A9',name:'A',price:100,shown:'maybe'},{code:'B1',name:'A',price:100,description:'x'.repeat(1001)}]
 const verdicts=['update','add','repeated','bad_code','bad_name','bad_price','bad_sale','bad_stock','bad_link','bad_price','bad_price','bad_price','bad_shown','bad_description']
 for(const who of [agent,analyst])await assert.rejects(take(items,false,randomUUID(),who),denied)
 assert.deepEqual(await take(items,false),{added:1,updated:1,rows:verdicts});assert.equal((await rows('select 1 from public.products')).length,2)
 const request=randomUUID();for(let i=0;i<2;i++)assert.deepEqual((await take(items,true,request,manager)).rows,verdicts)
 await assert.rejects(take(items.slice(1),true,request,manager),invalid)
 assert.deepEqual(await rows('select name,code,description,price::int,sale::int,stock,shown,version from public.products order by name'),[{name:'Hoodie blue',code:'HD',description:'Warm',price:109900,sale:null,stock:4,shown:true,version:1},{name:'Notebook',code:'NB',description:'',price:4950,sale:3900,stock:null,shown:false,version:0},{name:'Stays',code:null,description:'',price:100000,sale:null,stock:null,shown:true,version:0}])
 for(const bad of [[],{},[1],Array(501).fill({code:'x'})])await assert.rejects(take(bad,false),invalid)
 await db.query("insert into public.products(tenant_id,id,name,price,created_by) select $1,gen_random_uuid(),'Many '||n,100,(select id from auth.users limit 1) from generate_series(1,996) n",[w])
 assert.deepEqual((await take([{code:'C1',name:'A',price:1},{code:'C2',name:'A',price:1},{code:'HD',price:5}],false)).rows,['add','full','update'])
 assert.equal((await one<{n:number}>("select count(*)::int n from public.access_history where event='products imported: 2'")).n,1)
 }finally{await db.close()}
})
test('a product in a chat is an ordinary reply with a frozen card',async()=>{
 const {db,call,w,rows,one,product,lead}=await setup()
 try{
 const mira=await lead('Mira Example'),thread=(await one<{id:string}>('select id from crm_fake.threads where lead_id=$1',[mira.id])).id
 const kit=await product('Prospectus kit',{price:129900,sale:99950,link:'https://example.com/kit',photo:pixel}),hidden=await product('Secret',{shown:false})
 const send=(who:string,request:string,what=kit,words='Here it is')=>call<string>(who,'send_product($1,$2,$3,$4,$5)',[w,thread,request,what,words])
 await assert.rejects(send(analyst,randomUUID()),denied);await assert.rejects(send(agent,randomUUID(),hidden),stale);await assert.rejects(send(agent,randomUUID(),kit,'x'.repeat(1001)),invalid)
 const request=randomUUID();assert.equal(await send(agent,request),'queued')
 // The price changes, and the lost answer is asked for again: the first words stand.
 await product('Prospectus kit new',{price:200000,photo:other},owner,kit,0);assert.equal(await send(agent,request),'queued');assert.equal(await send(agent,request,kit,'Other words'),'conflict');assert.equal(await send(agent,request,hidden),'conflict')
 assert.deepEqual((await rows<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request]))[0].body,'Here it is\n\nProspectus kit\n₹999.50 (was ₹1,299)\nhttps://example.com/kit')
 const shown=await call<{items:{id:string,product:unknown}[]}>(agent,'demo_thread($1,$2)',[w,thread]);assert.deepEqual(shown.items.find(m=>m.id===request)?.product,{id:kit,name:'Prospectus kit',price:99950,image:true})
 const photo=(who:string,chat=thread)=>call(who,'sent_product_photo($1,$2,$3)',[w,chat,request]);assert.deepEqual(await photo(agent),{type:'image/png',data:pixel});assert.equal((await rows('select 1 from crm_fake.product_photos')).length,2)
 await assert.rejects(photo(agent,randomUUID()),denied)
 // A stopped customer gets nothing, and nothing is kept for a refused send.
 await db.query('update crm_fake.threads set opted_out=true where id=$1',[thread]);const late=randomUUID();assert.notEqual(await send(agent,late),'queued');assert.equal((await rows('select 1 from crm_fake.sent_products where id=$1',[late])).length,0)
 // When the words of the message go, the card and its photo go too.
 await db.query("update crm_fake.outbound_intents set body='[removed]',state='sent' where id=$1",[request]);assert.equal(await photo(agent),null);await db.query('select crm_fake.tidy_shop()')
 assert.equal((await rows('select 1 from crm_fake.sent_products')).length,0);assert.equal((await rows('select 1 from crm_fake.product_photos')).length,1)
 }finally{await db.close()}
})
test('orders add up, move only sensibly and take stock once',async()=>{
 const {db,call,w,ids,rows,as,product,stock,lead,get,buy,move}=await setup()
 try{
 const mira=await lead('Mira Example'),a=await product('Hoodie',{code:'HD',price:99950,stock:3}),b=await product('Badge',{price:5000}),hidden=await product('Secret',{shown:false})
 const quote=(items:unknown,delivery=0,discount=0,who=agent)=>call<{subtotal:number,total:number,lines:unknown[]}>(who,'price_order($1,null,$2,$3,$4)',[w,JSON.stringify(items),delivery,discount])
 const items=[{product:a,quantity:2},{product:b,quantity:3}];assert.deepEqual(await quote(items,4900,1000),{lines:[{name:'Hoodie',price:99950,quantity:2,sum:199900},{name:'Badge',price:5000,quantity:3,sum:15000}],subtotal:214900,total:218800})
 for(const bad of [[],{},[{product:a}],[{product:a,quantity:0}],[{product:a,quantity:100000}],[{product:a,quantity:1.5}],[{product:a,quantity:'2'}],Array(51).fill({product:a,quantity:1})])await assert.rejects(quote(bad),invalid,JSON.stringify(bad).slice(0,40))
 for(const [d,off] of [[-1,0],[0,-1],[0,214901],[1000000001,0]])await assert.rejects(quote(items,d,off),invalid)
 await assert.rejects(quote([{product:hidden,quantity:1}]),stale);await assert.rejects(quote(items,0,0,analyst),denied)
 const dear=await product('Dear',{price:1000000000});await assert.rejects(quote([{product:dear,quantity:999}]),invalid)
 await assert.rejects(buy(mira.id,items,214899),stale);await assert.rejects(buy(mira.id,items,214900,{who:analyst}),denied)
 const id=randomUUID(),o={id,delivery:4900,discount:1000,address:'12 Example Road',who:agent};await buy(mira.id,items,218800,o);await buy(mira.id,items,218800,o);const twice={code:'23505',message:'order_exists'}
 for(const [other,sum,more] of [[[{product:b,quantity:2},{product:a,quantity:2}],213800,{}],[[...items].reverse(),218800,{}],[items,218800,{delivery:3900,discount:0}],[items,218800,{address:'Elsewhere'}]] as [object[],number,object][])await assert.rejects(buy(mira.id,other,sum,{...o,...more}),twice)
 await assert.rejects(buy(mira.id,items,218800,{...o,who:owner}),invalid);assert.equal((await rows('select 1 from public.orders')).length,1)
 let now=await get(id,agent);assert.deepEqual([now.number,now.state,now.total,now.subtotal,now.version,now.moves],[1001,'new',218800,214900,0,['confirmed','cancelled']]);assert.equal(await stock(a),3)
 // Editing keeps the agreed price of a line, although the product became dearer.
 await product('Hoodie',{code:'HD',price:150000,stock:3},owner,a,0);await buy(mira.id,[{line:now.lines[0].id,quantity:3}],299850,{id,expected:0,who:agent});await assert.rejects(buy(mira.id,[{line:now.lines[0].id,quantity:3}],299850,{id,expected:1}),stale)
 now=await get(id);assert.deepEqual([now.total,now.lines.length,now.lines[0].price],[299850,1,99950])
 for(const to of ['packed','shipped','returned','new','odd'])await assert.rejects(move(id,to),invalid)
 assert.deepEqual(await move(id,'confirmed',true,agent),[]);assert.equal(await stock(a),0);await assert.rejects(call(agent,'move_order($1,$2,1,$3,true)',[w,id,'confirmed']),stale)
 await assert.rejects(buy(mira.id,[{product:b,quantity:1}],5000,{id,expected:2}),stale)
 // The last one is gone: the next order cannot be confirmed, and nothing changes.
 const late=await buy(mira.id,[{product:a,quantity:1},{product:b,quantity:1}],155000);assert.deepEqual(await move(late,'confirmed'),['Hoodie']);assert.equal((await get(late)).state,'new')
 assert.deepEqual(await move(id,'packed'),[]);await move(id,'cancelled');assert.equal(await stock(a),3);assert.deepEqual((await get(id)).moves,[]);await assert.rejects(move(id,'cancelled'),invalid);assert.equal(await stock(a),3)
 // Without "put back in stock" it stays gone. Two lines of one product count together.
 const two=await buy(mira.id,[{product:a,quantity:2},{product:a,quantity:2}],600000);assert.deepEqual(await move(two,'confirmed'),['Hoodie'])
 await move(late,'confirmed');await move(late,'shipped');await move(late,'delivered');await move(late,'returned',false);assert.equal(await stock(a),2)
 // Money is only written down.
 const pay=async(to:string|null)=>call(agent,'mark_order_paid($1,$2,$3,$4)',[w,two,(await get(two)).version,to]);await pay('cod');await pay('cod');await pay('paid');await assert.rejects(pay('card'),invalid);await assert.rejects(pay(null),invalid)
 const send=async(tracking:string|null,courier='Post')=>call(agent,'save_delivery($1,$2,$3,$4,$5,$6,$7)',[w,two,(await get(two)).version,'New road','Ring twice',courier,tracking])
 for(const bad of ['http://x.example.com','https://example.com/'+'x'.repeat(200)])await assert.rejects(send(bad),invalid);await assert.rejects(send(null,'x'.repeat(61)),invalid);await send('https://example.com/t/1');await send('https://example.com/t/1')
 now=await get(two);assert.deepEqual(now.events.map(e=>[e.kind,e.detail,e.by]),[['delivery',null,agent],['paid','paid',agent],['paid','cod',agent],['made','new','You']])
 const activity=(await rows<{body:string}>("select body from public.lead_activity where lead_id=$1 and body like '%#%' order by at",[mira.id])).map(r=>r.body);assert.deepEqual(activity.slice(0,4),['Order added: #1001','Order confirmed: #1001','Order added: #1002','Order packed: #1001'])
 // An agent sees only orders of their own leads.
 await db.transaction(async tx=>{await tx.query("select set_config('app.uid',$1,true)",[ids[owner]]);await tx.query('update public.leads set assigned=null where id=$1',[mira.id])})
 await assert.rejects(get(id,agent),denied);await assert.rejects(move(id,'cancelled',true,agent),denied);await assert.rejects(call(agent,'lead_orders($1,$2)',[w,mira.id]),denied)
 assert.deepEqual(await call(agent,'shop_summary($1,7)',[w]),{orders:0,revenue:0,left:0,won:0});assert.deepEqual(await call(owner,'shop_summary($1,7)',[w]),{orders:3,revenue:600000,left:0,won:0});await assert.rejects(call(owner,'shop_summary($1,8)',[w]),invalid)
 const seen=async(who:string,search='',state='')=>(await as<{number:number}>(who,'select number::int from public.list_orders($1,$2,$3,0)',[w,search,state])).map(r=>r.number)
 assert.deepEqual([await seen(agent),await seen(owner),await seen(owner,'#1002'),await seen(owner,'mira'),await seen(owner,'','cancelled'),await seen(owner,'nobody')],[[],[1003,1002,1001],[1002],[1003,1002,1001],[1001],[]])
 // Export needs its own right.
 await assert.rejects(call(analyst,'export_orders($1,null)',[w]),denied);await db.query('update public.memberships set may_export=false where user_id=$1',[ids[agent]]);await call(owner,'export_orders($1,null)',[w])
 assert.equal((await rows("select 1 from public.access_history where event='orders exported'")).length,1)
 // Dates are those of the workspace, not of the server: late in the evening it is already tomorrow in India.
 await db.query("update public.orders set created_at='2026-12-23T20:00:00Z'");const dates=async()=>(await as<{created_at:string}>(owner,'select distinct created_at from public.export_orders($1,null)',[w])).map(r=>r.created_at)
 assert.deepEqual(await dates(),['2026-12-24 01:30']);await db.query("update public.tenants set time_zone='Asia/Dubai' where id=$1",[w]);assert.deepEqual(await dates(),['2026-12-24 00:00'])
 }finally{await db.close()}
})
test('an outside shop brings each cart and order once, and joins the person by phone',async()=>{
 const {db,call,w,rows,one,product,stock,lead,get,move,cart,order}=await setup()
 try{
 const hoodie=await product('Hoodie',{code:'HD',price:150000,stock:5}),state=async(id:string)=>(await one<{v:string}>('select public.consent_state($1,$2) v',[w,id])).v
 for(const bad of [{person:null},{person:'a\nb'},{phone:'12345'},{phone:null},{items:[]},{items:[{name:'',quantity:1,price:1}]},{items:[{name:'A',quantity:0,price:1}]},{items:[{name:'A',quantity:1,price:-1}]},{items:[{name:'A',quantity:1,price:1.5}]},{items:Array(51).fill({name:'A',quantity:1,price:1})},{link:'http://shop.example.com'},{ago:200000},{ago:-30}])assert.equal(await cart('bad',bad as never),'refused',JSON.stringify(bad).slice(0,50))
 assert.equal(await cart('c1'),'created');assert.equal(await cart('c1'),'exists');assert.equal(await cart('c1',{ago:100,items:[{name:'Hoodie',quantity:3,price:99900}]}),'updated');assert.equal(await cart('c1',{ago:110}),'exists')
 const nila=await lead('Nila Shopper');assert.equal(await state(nila.id),'unknown');assert.equal((await one<{total:string}>('select total::text from crm_fake.carts')).total,'299700')
 // Only a clear yes with evidence counts.
 await cart('c2',{updates:true});assert.equal(await state(nila.id),'unknown');await cart('c3',{updates:true,proof:'Ticked the box at checkout'});assert.equal(await state(nila.id),'granted')
 assert.equal((await rows("select 1 from public.leads where phone='+919811220001'")).length,1)
 await call(owner,"record_consent($1,$2,$3,false,'Asked by phone')",[w,nila.id,randomUUID()]);await cart('c4',{ago:60,updates:true,proof:'Ticked the box at checkout'});assert.equal(await state(nila.id),'withdrawn')
 for(const bad of [{items:[]},{person:''},{details:{delivery:-1}},{details:{discount:999999}},{details:{paid:'card'}},{details:{address:'x'.repeat(501)}},{details:[]}])assert.equal(await order('bad',bad as never),'refused',JSON.stringify(bad).slice(0,50))
 assert.equal(await order('o1',{details:{delivery:4900,discount:900,address:'Road 1',paid:'paid'},from:'c1'}),'matched');assert.equal(await order('o1'),'exists')
 const id=(await one<{id:string}>("select id from public.orders where external='o1'")).id,made=await get(id);assert.deepEqual([made.total,made.paid,made.lines[0].product_id,made.lines[0].price,made.events[0].by],[203800,'paid',hoodie,99900,null])
 await move(id,'confirmed');assert.equal(await stock(hoodie),3);assert.equal(await cart('c1',{ago:1}),'exists')
 // An order that overtakes its cart.
 assert.equal(await order('o2',{from:'c9'}),'matched');assert.equal(await cart('c9'),'exists');assert.equal(await order('o3',{phone:'+919811220003',person:'Omar Shopper'}),'created')
 // Merge, export and erase.
 const omar=await lead('Omar Shopper'),copy=randomUUID();await call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,copy,'Omar Copy','+919811220003']);await cart('c5',{phone:'+919811220003',person:'Omar Shopper'})
 const versions=Object.fromEntries((await rows<{id:string,version:number}>("select id,version from public.leads where phone='+919811220003'")).map(l=>[l.id,l.version]));await call(owner,'merge_leads($1,$2,$3)',[w,copy,JSON.stringify(versions)])
 assert.equal((await rows('select 1 from public.orders where lead_id=$1',[copy])).length,1);assert.equal((await rows('select 1 from crm_fake.carts where lead_id=$1',[copy])).length,1);assert.equal((await rows('select 1 from public.orders where lead_id=$1',[omar.id])).length,0)
 const file=JSON.stringify(await call(owner,'export_lead($1,$2)',[w,copy]));assert.match(file,/"items":\s*"Hoodie x 2"/);assert.match(file,/"cart":\s*"Hoodie"/)
 await call(owner,'erase_lead($1,$2,$3)',[w,copy,(await one<{version:number}>('select version from public.leads where id=$1',[copy])).version])
 assert.equal(await order('o3',{phone:'+919811220003',person:'Omar Shopper'}),'exists');assert.equal(await cart('c5',{ago:1,phone:'+919811220003'}),'exists');assert.equal((await rows("select 1 from public.leads where phone='+919811220003'")).length,0)
 // Practice arrivals are for the owner only.
 await assert.rejects(call(manager,'practice_cart($1,$2)',[w,randomUUID()]),denied);const request=randomUUID();assert.equal(await call(owner,'practice_cart($1,$2)',[w,request]),'created');assert.equal(await call(owner,'practice_cart($1,$2)',[w,request]),'exists')
 const bought=randomUUID();assert.equal(await call(owner,'practice_order($1,$2)',[w,bought]),'matched');assert.equal(await call(owner,'practice_order($1,$2)',[w,bought]),'exists');assert.equal(await call(owner,'practice_order($1,$2)',[w,randomUUID()]),'created')
 for(const m of [null,14,4321])await assert.rejects(call(owner,'save_shop_settings($1,$2)',[w,m]),invalid);await assert.rejects(call(agent,'save_shop_settings($1,60)',[w]),denied)
 // Closed: nothing new. Deleted: nothing left.
 await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w]);await assert.rejects(cart('c7'),closed);await assert.rejects(order('o7'),closed)
 await db.query("update crm_fake.reservations set state='settled' where tenant_id=$1 and state in ('reserved','unknown')",[w]);assert.equal((await one<{v:string|null}>('select crm_fake.delete_closed() v')).v,w)
 for(const t of ['public.products','public.orders','public.order_lines','public.order_events','crm_fake.carts','crm_fake.shop_seen','crm_fake.shop_settings'])assert.equal((await rows('select 1 from '+t+' where tenant_id=$1',[w])).length,0,t)
 }finally{await db.close()}
})
test('rupees typed by a person or a file become whole paise, or are refused',()=>{
 assert.deepEqual(['1299','1,299.50','₹ 10.5','','1.999','-1','ten','0.1'].map(paiseOf),[129900,129950,1050,null,undefined,undefined,undefined,10]);assert.deepEqual([129900,129950,5].map(money),['₹1,299','₹1,299.50','₹0.05'])
 assert.deepEqual(productRow(['A-1','Bag','1,299.50','','12','हाँ','extra'],['code','name','price','sale','stock','shown','']),{code:'A-1',name:'Bag',price:129950,sale:null,stock:12,shown:true})
 assert.deepEqual(productRow(['ten','2.5','maybe'],['price','stock','shown']),{price:'ten',stock:'2.5',shown:'maybe'});assert.deepEqual([productRow(['नहीं'],['shown']),productRow([''],['shown'])],[{shown:false},{shown:null}])
})
test('amounts as people write them, and commas in odd places are not guessed',()=>{
 for(const [text,paise] of [['1,299/-',129900],['Rs. 1,299',129900],['Rs. 1,299.50/-',129950],['₹1,20,000',12000000],['120,000',12000000],['1,20,000.50',12000050],['12,50',undefined],['1,2,3',undefined],['1.299,50',undefined],['1299,',undefined],['12,0000',undefined]] as const)assert.equal(paiseOf(text),paise,text)
 assert.equal(wholeOf('1,20,000',1e6),120000);assert.equal(wholeOf('12,50',1e6),undefined);assert.equal(wholeOf(' ',1e6),null)
})
test('a file keeps its own row numbers, and its price columns are understood',()=>{
 assert.deepEqual(readCsv('\r\ncode,name\n\nA,"two\nlines"\n,,\n,bad'),{rows:[['code','name'],['A','two\nlines'],['','bad']],at:[2,4,6]})
 for(const [heads,found] of [['Code;Item;MRP;Selling Price;Stock','code;name;price;sale;stock'],['SKU;Title;Selling price','code;name;price'],['Offer price;MRP','sale;price'],['Price;Sale price','price;sale'],['sale_price;price','sale;price'],['MRP (incl. of all taxes);Price','price;sale'],['Selling price;Offer price','price;sale'],
  ['Offer price','price'],['Cost price;Wholesale price;Price;Discount %;GST rate',';;price;;'],['Price;Price','price;'],['Image link;Product link;Qty',';link;stock']])assert.equal(guessColumns(heads.split(';')).join(';'),found,heads)
 const map=['code','price','sale'];assert.deepEqual(productRow(['A','999','799'],map),{code:'A',price:99900,sale:79900});assert.deepEqual(productRow(['A','999','999'],map),{code:'A',price:99900,sale:null})
})
