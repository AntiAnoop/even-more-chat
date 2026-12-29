import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'
import {combine,listed,products,type Product} from '../shared/shop.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'}
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,product=async(name:string,price=129900,code:string|null=null,id=randomUUID(),expected:number|null=null,sale:number|null=null,stock:number|null=8,shown=true)=>{await call(owner,"save_product($1,$2,$3,$4,$5,'',$6,$7,$8,null,$9,null,false)",[w,id,expected,name,code,price,sale,stock,shown]);return id}
 const kinds=async(id:string,who=owner)=>products.parse(await call(who,'list_choices($1,$2)',[w,id])),version=async(id:string)=>(await db.query<{version:number}>('select version from public.products where id=$1',[id])).rows[0].version
 const save=async(id:string,list:object[],o:{who?:string,expected?:number}={})=>call(o.who??owner,'save_choices($1,$2,$3,$4)',[w,id,o.expected??await version(id),JSON.stringify(list)])
 const list=async(search='',kind='',who=owner)=>products.parse(await db.transaction(async tx=>{await tx.query("select set_config('app.uid',$1,true)",[d.ids[who]]);return (await tx.query('select * from public.list_products($1,$2,$3,0)',[w,search,kind])).rows}))
 const kurta=await product('Kurta');await save(kurta,[{size:'S',colour:'Red',stock:2,code:'K-S'},{size:'M',colour:'Red',stock:0},{size:'M',colour:'Blue',stock:5,price:149900}])
 const lead=(await db.query<{id:string}>("select id from public.leads where tenant_id=$1 and name='Mira Example'",[w])).rows[0].id
 const buy=async(items:object[],agreed:number)=>{const id=randomUUID();await call(owner,"save_order($1,$2,$3,null,$4,0,0,'','',$5)",[w,lead,id,JSON.stringify(items),agreed]);return id},move=async(id:string,to:string)=>call<string[]>(owner,'move_order($1,$2,$3,$4,true)',[w,id,(await db.query<{version:number}>('select version from public.orders where id=$1',[id])).rows[0].version,to])
 return {...d,w,product,kinds,version,save,list,kurta,lead,buy,move}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}},short=(l:Product[])=>l.map(c=>[c.name,c.price,c.sale,c.stock])
test('the list of sizes and colours is made on the page',()=>{
 assert.deepEqual(listed(' S, m,,M ,L'),['S','m','L']);const a=combine([],['S','M'],['Red'])!;assert.deepEqual(a.map(c=>[c.size,c.colour]),[['S','Red'],['M','Red']])
 a[0].stock='4';const b=combine(a,['s','L'],['red'])!;assert.equal(b.length,3);assert.equal(b[0].stock,'4');assert.equal(combine(a,['L'],[]),undefined);assert.equal(combine([],[],[])!.length,0)
})
test('one product in the list, with the stock of all together',()=>using(async({list,kinds,kurta})=>{
 const rows=await list('kurta');assert.equal(rows.length,1);assert.deepEqual([rows[0].choices,rows[0].stock],[3,7])
 assert.equal((await list('k-s')).length,1);for(const k of ['low','out','in_stock','shown'])assert.equal((await list('kurta',k)).length,1,k);assert.equal((await list('kurta','hidden')).length,0)
 assert.deepEqual(short(await kinds(kurta,agent)),[['Kurta (S, Red)',129900,null,2],['Kurta (M, Red)',129900,null,0],['Kurta (M, Blue)',149900,null,5]])
}))
test('a change of the main product reaches its sizes, and a price of its own stays',()=>using(async({product,kurta,version,kinds,db})=>{
 await product('Long kurta',119900,null,kurta,await version(kurta),99900,50,false);const k=await kinds(kurta);assert.deepEqual(short(k),[['Long kurta (S, Red)',119900,99900,2],['Long kurta (M, Red)',119900,99900,0],['Long kurta (M, Blue)',149900,null,5]]);assert.ok(k.every(c=>!c.shown))
 assert.equal((await db.query<{stock:number|null}>('select stock from public.products where id=$1',[kurta])).rows[0].stock,null)
 await product('x'.repeat(100),119900,null,kurta,await version(kurta));assert.ok((await kinds(kurta)).every(c=>c.name.length===100&&c.name.endsWith(')')))
}))
test('an order names a size, takes its stock and gives it back',()=>using(async({buy,move,kurta,kinds})=>{
 const [s,,blue]=await kinds(kurta);await assert.rejects(buy([{product:kurta,quantity:1}],129900),stale);const id=await buy([{product:s.id,quantity:2},{product:blue.id,quantity:1}],409700)
 const other=await buy([{product:s.id,quantity:1}],129900);assert.deepEqual(await move(id,'confirmed'),[]);assert.deepEqual((await kinds(kurta)).map(c=>c.stock),[0,0,4]);assert.deepEqual(await move(other,'confirmed'),['Kurta (S, Red)']);await move(id,'cancelled');assert.deepEqual((await kinds(kurta)).map(c=>c.stock),[2,0,5])
}))
test('a list opened before an order never writes the old stock back',()=>using(async({buy,move,kurta,kinds,save,version})=>{
 const before=await kinds(kurta),keep=(l:Product[])=>l.map(c=>({id:c.id,version:c.version,stock:c.stock}));await move(await buy([{product:before[0].id,quantity:1}],129900),'confirmed');await assert.rejects(save(kurta,keep(before)),stale)
 const now=await kinds(kurta);await save(kurta,[...keep(now).slice(0,2),{size:'L',colour:'Red'}]);assert.deepEqual((await kinds(kurta)).map(c=>[c.name,c.stock]),[['Kurta (S, Red)',1],['Kurta (M, Red)',0],['Kurta (L, Red)',null]]);await assert.rejects(save(kurta,[],{expected:await version(kurta)-1}),stale)
 await save(kurta,[]);assert.deepEqual(await kinds(kurta),[])
}))
test('wrong lists and wrong people are refused',()=>using(async({save,kurta,kinds,product,call,w,version})=>{
 const one=(await kinds(kurta))[0],known={id:one.id,version:one.version};for(const list of [[{stock:1}],[{size:'S'},{size:'s'}],[{size:'S'},{colour:'Red'}],[{size:'S',colour:'Red'},{size:'M'}],[{size:'x'.repeat(21)}],[{size:'S, M'}],[{size:'S',stock:-1}],[{size:'S',stock:'2'}],[{size:'S',stock:1000001}],[{size:'S',price:1000000001}],[known,known],[{id:'x',version:0}],Array.from({length:61},(_,i)=>({size:'n'+i}))])await assert.rejects(save(kurta,list),bad,JSON.stringify(list).slice(0,80))
 const other=await product('Shirt',90000,'SH-1');await assert.rejects(save(other,[known]),stale);await assert.rejects(save(one.id,[{size:'S'}]),bad);await assert.rejects(save(kurta,[{size:'S',colour:'Red',code:'sh-1'}]),{code:'23505'});assert.equal((await kinds(kurta)).length,3)
 for(const who of [agent,analyst,applicants.sunrise])await assert.rejects(save(kurta,[],{who}),denied);await assert.rejects(kinds(kurta,applicants.sunrise),denied);await assert.rejects(call(owner,"save_product($1,$2,$3,'Trick',null,'',1,null,null,null,true,null,false)",[w,one.id,await version(one.id)]),bad)
}))
test('a file, a chat and the assistant know the sizes',()=>using(async({call,w,kurta,kinds,db,version,lead})=>{
 await call(owner,'import_products($1,$2,$3,true)',[w,randomUUID(),JSON.stringify([{code:'K-S',name:'Something else',stock:9,price:139900}])]);assert.deepEqual(short(await kinds(kurta))[0],['Kurta (S, Red)',139900,null,9])
 const thread=(await db.query<{id:string}>('select id from crm_fake.threads where tenant_id=$1 and lead_id=$2',[w,lead])).rows[0].id,request=randomUUID();assert.equal(await call(owner,"send_product($1,$2,$3,$4,'')",[w,thread,request,kurta]),'queued')
 assert.equal((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,'Kurta\n₹1,299\nRed: S\nBlue: M');const told=(await db.query<{body:string}>("select body from crm_fake.product_knowledge($1) where title like 'Kurta%'",[w])).rows;assert.deepEqual(told.map(t=>t.body),['Kurta: ₹1,299. Available. Red: S. Blue: M.'])
 await call(owner,'remove_product($1,$2,$3)',[w,kurta,await version(kurta)]);assert.deepEqual(await kinds(kurta),[])
}))
