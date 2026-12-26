import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readdirSync,readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {buildDemo} from '../server/demo-core.ts'
import {applicants,demoDatabase,people,samples,showcase} from '../server/demo.ts'
import {recipes,shopRecipes} from '../shared/automation.ts'
import {starter} from '../shared/crm.ts'
import {starters} from '../shared/marketing.ts'
import {anyRecipes,packs,sections,type SectionKey} from '../shared/packs.ts'

const {owner,manager,agent,analyst}=people,hidden={code:'SC001'},bad={code:'22023'},denied={code:'42501'},stale={code:'P0001'}
type Setup={category:string|null,subtype:string|null,version:number,sections:{key:string,shown:boolean,name:string|null}[]}
const product="save_product($1,$2,null,$3,null,'',10000,null,5,null,true,null,false)"
const stages=JSON.stringify([{name:'New',outcome:'open',color:'blue'},{name:'Booked',outcome:'won',color:'green'}])
async function setup(){
 const d=await demoDatabase(),{call,db}=d
 const look=(w:string,who=owner)=>call<Setup>(who,'workspace_setup($1)',[w]),on=async(w:string)=>(await look(w)).sections.filter(s=>s.shown).map(s=>s.key)
 const start=(business:string,chosen:string[]=[],fields:unknown[]=[],variant:string|null=null)=>call(owner,'start_business($1,$2,$3,$4,$5,$6,$7)',['New place',business,variant,stages,JSON.stringify(fields),chosen,'Asia/Kolkata'])
 const save=async(w:string,layout:unknown,who=owner,version?:number)=>call(who,'save_sections($1,$2,$3)',[w,version??(await look(w)).version,JSON.stringify(layout)])
 const lead=(w:string,name='Buyer')=>call(owner,'capture_lead($1,$2,$3,$4,null,null)',[w,randomUUID(),name,'+919811100001'])
 return {...d,db,look,on,start,save,lead}
}
test('a real-estate workspace has no shop, and the database refuses one until it is added',async()=>{
 const {db,call,look,on,start,save}=await setup()
 try{
 const w=await start('realestate',[],[{label:'Budget',kind:'number'},{label:'Looking for',kind:'select',options:['2 BHK','3 BHK']}],'Builder')
 const s=await look(w);assert.deepEqual([s.category,s.subtype],['realestate','Builder']);assert.deepEqual(await on(w),['ads','assistant'])
 assert.deepEqual((await call<{fields:{label:string}[]}>(owner,'crm_config($1)',[w])).fields.map(f=>f.label),['Budget','Looking for'])
 await assert.rejects(call(owner,product,[w,randomUUID(),'Flat']),hidden)
 await save(w,[{key:'products',shown:true,name:' Brochures '},{key:'orders',shown:false},{key:'ads',shown:true},{key:'assistant',shown:true}])
 await call(owner,product,[w,randomUUID(),'Price list']);assert.equal((await look(w)).sections.find(s=>s.key==='products')!.name,'Brochures')
 }finally{await db.close()}
})
test('hiding deletes nothing, stops new records and lets old ones be finished',async()=>{
 const {db,call,on,start,save,lead}=await setup()
 try{
 const w=await start('d2c',['products','orders']),item=randomUUID(),order=randomUUID(),who=await lead(w);assert.deepEqual(await on(w),['products','orders','ads','assistant'])
 await call(owner,product,[w,item,'Kurta'])
 const buy=(id:string)=>call(owner,'save_order($1,$2,$3,null,$4,0,0,null,null,10000)',[w,who,id,JSON.stringify([{product:item,quantity:1}])])
 await buy(order)
 assert.equal((await call<{orders:number,products:number}>(owner,'section_use($1)',[w])).orders,1)
 assert.equal((await db.query<{v:boolean}>('select crm_fake.shop_on($1) v',[w])).rows[0].v,true);assert.equal((await db.query('select from crm_fake.product_knowledge($1)',[w])).rows.length,1)
 await save(w,[{key:'products',shown:false},{key:'orders',shown:false}]);assert.deepEqual(await on(w),['ads','assistant'])
 assert.equal((await db.query<{v:boolean}>('select crm_fake.shop_on($1) v',[w])).rows[0].v,false);assert.equal((await db.query('select from crm_fake.product_knowledge($1)',[w])).rows.length,0)
 await assert.rejects(call(owner,product,[w,randomUUID(),'Saree']),hidden)
 await assert.rejects(buy(randomUUID()),hidden)
 await assert.rejects(db.query("insert into crm_fake.carts(tenant_id,id,lead_id,external,items,total,touched_at) values($1,$2,$3,'c1','[]',1,now())",[w,randomUUID(),who]),hidden)
 // The order that was open can still move on, and the product is still there.
 await call(owner,"move_order($1,$2,0,'confirmed',false)",[w,order])
 await save(w,[{key:'products',shown:true},{key:'orders',shown:true}]);await call(owner,product,[w,randomUUID(),'Saree'])
 assert.equal((await db.query('select from public.products where tenant_id=$1',[w])).rows.length,2)
 }finally{await db.close()}
})
test('only the owner changes sections, on the latest version, and a wrong layout changes nothing',async()=>{
 const {db,call,ids,workspace:w,look,save}=await setup()
 try{
 const first=await look(w);for(const who of [manager,agent,analyst]){assert.deepEqual(await look(w,who),first);await assert.rejects(save(w,[{key:'ads',shown:false}],who,first.version),denied);await assert.rejects(call(who,'section_use($1)',[w]),denied);await assert.rejects(call(who,"save_business($1,$2,'d2c',null)",[w,first.version]),denied)}
 for(const wrong of [null,{},[],[null],[{key:'secret',shown:true}],[{key:'ads'}],[{key:'ads',shown:'yes'}],[{key:'ads',shown:true},{key:'ads',shown:false}],[{key:'ads',shown:true,name:7}],[{key:'products',shown:false}],[{key:'products',shown:true,name:'Same'},{key:'orders',shown:true,name:'same'}]])
  await assert.rejects(save(w,wrong),bad,JSON.stringify(wrong))
 await assert.rejects(save(w,[{key:'ads',shown:true,name:'x'.repeat(31)}]),{code:'23514'});assert.deepEqual(await look(w),first)
 await save(w,[{key:'orders',shown:true},{key:'products',shown:true}]);await assert.rejects(save(w,[{key:'ads',shown:false}],owner,first.version),stale)
 const next=await look(w,agent);assert.deepEqual(next.sections.map(s=>s.key).filter(k=>['orders','products'].includes(k)),['orders','products']);assert.equal(next.version,first.version+1)
 assert.equal((await db.query("select from public.access_history where tenant_id=$1 and event='sections changed'",[w])).rows.length,1)
 await call(owner,'remove_agent($1,$2,false)',[w,ids[agent]]);await assert.rejects(look(w,agent),denied)
 }finally{await db.close()}
})
test('changing the business keeps what is shown, and an older app still makes a full workspace',async()=>{
 const {db,call,look,on,start}=await setup()
 try{
 const all=['products','orders','ads','assistant'],old=await call(owner,"create_workspace('From an older app')");assert.equal((await look(old)).category,null);assert.deepEqual(await on(old),all)
 await call(owner,"save_business($1,0,'realestate','Broker')",[old]);assert.deepEqual(await on(old),all);assert.equal((await look(old)).category,'realestate')
 const w=await start('clinic');await call(owner,"save_business($1,0,'d2c','')",[w]);assert.deepEqual(await on(w),['ads','assistant']);assert.equal((await look(w)).subtype,null)
 await assert.rejects(call(owner,"save_business($1,1,'casino',null)",[w]),{code:'23514'});await assert.rejects(call(owner,'save_business($1,1,null,null)',[w]),bad)
 for(const wrong of [['realestate',['orders']],['realestate',['secret']]] as const)await assert.rejects(start(wrong[0],[...wrong[1]]),bad)
 await assert.rejects(start('casino'),{code:'23514'});await assert.rejects(start('d2c',[],[{label:'x',kind:'magic'}]),{code:'23514'})
 assert.equal((await db.query("select from public.tenants where name='New place'")).rows.length,1)
 }finally{await db.close()}
})
test('workspaces from before keep their shop, and lose it from the menu only where it was never used',async()=>{
 const files=readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort(),sql=(f:string)=>readFileSync('supabase/migrations/'+f,'utf8'),cut=files.indexOf('073_sections.sql');assert.ok(cut>0)
 const db=new PGlite(),d=await buildDemo(db,files.slice(0,cut).map(sql)),{call,workspace:shop}=d
 try{
 await call(owner,product,[shop,randomUUID(),'Hidden one']);await db.exec('update public.products set shown=false')
 const plain=await call(owner,"create_workspace('No shop')"),closed=await call(owner,"create_workspace('Closed')");await call(owner,"close_workspace($1,'Closed')",[closed])
 for(const f of files.slice(cut))await db.exec(sql(f))
 const on=async(w:string)=>(await call<Setup>(owner,'workspace_setup($1)',[w])).sections.filter(s=>s.shown).map(s=>s.key)
 assert.deepEqual(await on(shop),['products','orders','ads','assistant']);assert.deepEqual(await on(plain),['ads','assistant']);assert.deepEqual(await on(closed),['products','orders','ads','assistant'])
 assert.equal((await db.query('select from public.products')).rows.length,1)
 }finally{await db.close()}
})
test('every pack is complete, can really be started, and offers only what fits its sections',async()=>{
 const {db,call,on}=await setup()
 try{
 assert.equal(new Set(packs.map(p=>p.id)).size,13)
 for(const p of packs){
  const w=await call(owner,'start_business($1,$2,$3,$4,$5,$6,$7)',[p.name,p.id,p.types[0]??null,JSON.stringify(starter(p.name)),JSON.stringify(p.fields),p.starts,'Asia/Kolkata']),config=await call<{stages:{name:string}[],fields:{label:string}[]}>(owner,'crm_config($1)',[w])
  assert.deepEqual(config.stages.map(s=>s.name),p.stages.map(s=>s[0]),p.id);assert.deepEqual(config.fields.map(f=>f.label),p.fields.map(f=>f.label),p.id);assert.deepEqual((await on(w)).filter(k=>sections[k as SectionKey].extra),p.starts,p.id)
  for(const t of p.templates)assert.ok(starters[t],p.id+' '+t)
  for(const r of [...p.recipes,...anyRecipes])assert.ok(recipes[r]||shopRecipes[r],p.id+' '+r)
  // An example about orders is useless where there are none.
  if(!p.starts.includes('orders'))assert.ok(![...p.templates,...p.recipes].some(x=>['Cart reminder','Order update'].includes(x)||x in shopRecipes),p.id)
 }
 // Each example must be accepted by the same server that runs it.
 const w=await call(owner,"create_workspace('Examples')")
 for(const [name,s] of Object.entries(starters)){const id=randomUUID();await call(owner,'save_template($1,$2,null,$3,$4,$5,$6,$7)',[w,id,s.name,'en',s.category,s.body,JSON.stringify(s.samples)]).catch(e=>{throw Error(name+': '+e.message)})}
 for(const [name,r] of Object.entries(recipes)){const id=randomUUID();await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,id,r.name,JSON.stringify(r.graph)]).catch(e=>{throw Error(name+': '+e.message)});await call(owner,'publish_workflow($1,$2,0)',[w,id]).catch(e=>{throw Error(name+' publish: '+e.message)})}
 }finally{await db.close()}
})
test('the demo has one workspace for each finished kind of business',async()=>{
 const {db,call,on,...d}=await setup()
 try{
 await showcase({db,call,...d});await samples({db,call,...d})
 const list=(await db.query<{id:string,category:string,name:string}>('select id,category,name from public.tenants order by name')).rows,shops:string[]=[]
 // The phone app opens the first one, and its test looks for the people there.
 assert.equal(list[0].name,'Demo Academy')
 for(const t of list)if((await on(t.id)).includes('products'))shops.push(t.category)
 assert.deepEqual(list.map(t=>t.category).sort(),['auto','clinic','d2c','education','events','finance','food','general','realestate','salon','services','travel','wholesale']);assert.deepEqual(shops.sort(),['d2c','education','food','wholesale'])
 }finally{await db.close()}
})
test('somebody who has not set up two-step sign-in yet can make a first workspace, and nothing more',async()=>{
 const {db,ids,as}=await setup(),who=ids[applicants.sunrise]
 try{
 // The demo always counts as two-step. A real new account does not.
 await db.exec(`create or replace function public.session_level() returns text language sql stable security definer set search_path='' as $$select 'aal1'::text$$`)
 const p=packs[0],w=(await as(who,tx=>tx.query<{v:string}>('select public.start_business($1,$2,$3,$4,$5,$6,$7) v',['First',p.id,null,JSON.stringify(starter(p.name)),JSON.stringify(p.fields),p.starts,'Asia/Kolkata']))).rows[0].v
 assert.deepEqual((await db.query<{label:string}>('select label from public.lead_fields where tenant_id=$1 order by position',[w])).rows.map(f=>f.label),p.fields.map(f=>f.label))
 await assert.rejects(as(who,tx=>tx.query('select public.workspace_setup($1)',[w])),denied)
 }finally{await db.close()}
})
