import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tidy} from '../server/automation.ts'
import {demoDatabase,people} from '../server/demo.ts'

const {owner,manager,agent,analyst}=people,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'},taken={code:'IT001'},hidden={code:'SC001'}
type Unit={id:string,version:number,tower:string,name:string,price:number|null,type:string|null,size:number|null,floor:number|null,state:string,lead_id:string|null,lead_name:string|null}
type Project={id:string,version:number,name:string,towers:{id:string,version:number,name:string}[],units:Unit[]}
const plan=JSON.stringify([{type:'2 BHK',size:950,facing:'East',price:650000000},{type:'3 BHK',size:1400,price:910000000}])
async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d,project=randomUUID()
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'properties',shown:true}])])
 const save=(who:string,id:string,name:string,expected:number|null=null,brochure:string|null='https://example.com/b.pdf')=>call(who,"save_project($1,$2,$3,$4,'Baner','1 Sample Road',null,$5,null)",[w,id,expected,name,brochure])
 const add=(who:string,tower:string,first:number|null,last:number,what=plan,rise=0)=>call<{added:number,there:number}>(who,'add_units($1,$2,$3,$4,$5,$6,$7)',[w,project,tower,first,last,what,rise])
 const look=(who=owner)=>call<Project>(who,'get_project($1,$2)',[w,project]),unit=async(name:string,who=owner)=>(await look(who)).units.find(u=>u.name===name)!
 const mark=async(who:string,name:string,state:string,lead:string|null=null,hours:number|null=null,version?:number)=>{const u=await unit(name);return call(who,'mark_unit($1,$2,$3,$4,$5,$6)',[w,u.id,version??u.version,state,lead,hours])}
 const lead=async(name:string)=>(await db.query<{id:string}>('select id from public.leads where name=$1',[name])).rows[0].id
 const events=async(id:string)=>(await db.query<{body:string}>("select body from public.lead_activity where lead_id=$1 and body ~ '^(Property|Hold)' order by at",[id])).rows.map(r=>r.body)
 const past=(name:string)=>db.query("update crm_fake.item_claims set until=now()-interval '1 minute' where ended_at is null and item_id in (select id from crm_fake.items where name=$1)",[name])
 return {...d,w,project,save,add,look,unit,mark,lead,events,past}
}
test('a builder adds a project and many flats at once, and repeating is safe',async()=>{
 const {db,call,w,project,save,add,look,unit}=await setup()
 try{
 for(const who of [agent,analyst])await assert.rejects(save(who,project,'No'),denied)
 await save(owner,project,'Green Park');await save(owner,project,'Green Park');await assert.rejects(save(owner,project,'Other'),bad);await assert.rejects(save(owner,project,'Late',4),stale)
 await assert.rejects(save(owner,randomUUID(),'green park'),{code:'23505'});await assert.rejects(save(owner,randomUUID(),'Link',null,'http://example.com'),bad)
 assert.deepEqual(await add(manager,'A',0,3,plan,1000000),{added:8,there:0});assert.deepEqual(await add(manager,'a',0,4,plan,1000000),{added:2,there:8})
 const p=await look(agent);assert.equal(p.towers.length,1);assert.deepEqual(p.units.map(u=>u.name),['G01','G02','101','102','201','202','301','302','401','402'])
 const u=await unit('302');assert.deepEqual([u.type,u.size,u.price,u.floor,u.state],['3 BHK',1400,913000000,3,'open'])
 // Plots have no floors.
 assert.deepEqual(await add(owner,'Plots',null,12,JSON.stringify([{type:'Plot',size:1200}])),{added:12,there:0});assert.deepEqual([(await unit('12')).floor,(await unit('12')).price],[null,null])
 for(const [first,last,what,rise] of [[1,0,plan,0],[1,151,plan,0],[null,501,plan,0],[null,3,plan,0],[1,2,'[]',0],[1,2,'[{"price":-1}]',0],[1,2,'[{"size":1.5}]',0],[1,2,'[{"price":"5"}]',0],[1,2,'[{"type":7}]',0],[1,2,'[null]',0],[1,2,plan,-1]] as const)await assert.rejects(add(owner,'B',first,last,what,rise),bad,JSON.stringify([first,last,what]))
 await call(owner,'save_unit($1,$2,0,$3,$4)',[w,u.id,'302A',JSON.stringify({type:'3 BHK',size:1410,facing:'West',price:null})]);assert.deepEqual([(await unit('302A')).price,(await unit('302A')).floor],[null,3])
 await assert.rejects(call(agent,'save_unit($1,$2,1,$3,$4)',[w,u.id,'1','{}']),denied);await assert.rejects(call(owner,'save_unit($1,$2,1,$3,$4)',[w,u.id,'401','{}']),{code:'23505'})
 const [row]=(await db.query<{n:number}>("select count(*)::int n from crm_fake.items")).rows;assert.equal(row.n,1+2+22)
 }finally{await db.close()}
})
test('one flat has one buyer, a hold ends by itself, and only the right people decide',async()=>{
 const {db,call,ids,w,save,add,project,unit,mark,lead,events,past}=await setup()
 try{
 await save(owner,project,'Green Park');await add(owner,'A',1,3)
 const mira=await lead('Mira Example'),arjun=await lead('Arjun Example')
 await mark(agent,'101','hold',mira,24);let u=await unit('101');assert.deepEqual([u.state,u.lead_name],['hold','Mira Example'])
 await call(agent,'mark_unit($1,$2,$3,$4,$5,$6)',[w,u.id,u.version-1,'hold',mira,24]);assert.equal((await unit('101')).version,u.version)
 for(const [state,who] of [['hold',arjun],['booked',arjun]] as const)await assert.rejects(mark(owner,'101',state,who,state==='hold'?5:null),taken)
 await assert.rejects(mark(agent,'101','booked',mira,null,0),stale);await assert.rejects(mark(agent,'101','sold',mira),denied);await assert.rejects(mark(analyst,'101','open'),denied)
 for(const [state,who,hours] of [['hold',null,5],['hold',mira,null],['hold',mira,721],['booked',null,null],['open',mira,null],['gone',mira,null]] as const)await assert.rejects(mark(owner,'101',state,who,hours),bad)
 // The database refuses a second one even when a function would forget.
 await assert.rejects(db.query("insert into crm_fake.item_claims(tenant_id,item_id,state,lead_id,created_by) values($1,$2,'booked',$3,$4)",[w,u.id,arjun,ids[owner]]),{code:'23505'})
 // Over: free at once for the next person, and the first lead's page says so.
 await past('101');assert.equal((await unit('101')).state,'open');await mark(agent,'101','hold',arjun,2);assert.deepEqual(await events(mira),['Property held: A, 101 · Green Park','Hold is over: A, 101 · Green Park'])
 await past('101');await tidy(db);await tidy(db);assert.equal((await events(arjun)).filter(e=>e.startsWith('Hold is over')).length,1)
 await mark(agent,'102','hold',mira,24);await mark(agent,'102','booked',mira);await assert.rejects(mark(agent,'102','open'),denied);await assert.rejects(mark(owner,'102','hold',mira,2),bad)
 await mark(manager,'102','sold');u=await unit('102');assert.deepEqual([u.state,u.lead_id],['sold',mira]);await mark(owner,'201','sold');assert.equal((await unit('201')).lead_id,null)
 assert.equal((await call<{state:string}[]>(owner,'unit_past($1,$2)',[w,u.id])).length,3)
 // Someone who may not see the lead sees only that it is taken.
 await call(owner,'assign_lead($1,$2,(select version from leads where id=$2),null)',[w,mira]);u=await unit('102',agent);assert.deepEqual([u.state,u.lead_id,u.lead_name],['sold',null,null]);assert.ok(!JSON.stringify(await call(agent,'unit_past($1,$2)',[w,u.id])).includes('Mira'))
 await assert.rejects(call(agent,'lead_units($1,$2)',[w,mira]),denied);assert.equal((await call<unknown[]>(owner,'lead_units($1,$2)',[w,mira])).length,1)
 }finally{await db.close()}
})
test('finding, sending, removing and hiding',async()=>{
 const {db,call,w,project,save,add,look,unit,mark,lead}=await setup()
 try{
 await save(owner,project,'Green Park');await add(owner,'A',1,2);const mira=await lead('Mira Example'),thread=(await db.query<{id:string}>('select id from crm_fake.threads where lead_id=$1',[mira])).rows[0].id
 const find=(search:string,type:string,budget:number|null)=>call<{types:string[],units:(Unit&{project:string})[]}>(agent,'find_units($1,$2,$3,$4,0)',[w,search,type,budget])
 await mark(owner,'101','booked',mira);assert.deepEqual((await find('baner','2 bhk',700000000)).units.map(u=>u.name),['201']);assert.deepEqual((await find('','',null)).types,['2 BHK','3 BHK']);assert.equal((await find('','',100)).units.length,0);assert.equal((await find('elsewhere','',null)).units.length,0)
 const send=(item:string,what:string,request=randomUUID(),words='')=>call<string>(agent,'send_property($1,$2,$3,$4,$5,$6)',[w,thread,request,item,what,words]),body=async(id:string)=>(await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[id])).rows[0].body
 const free=await unit('201'),once=randomUUID();assert.equal(await send(free.id,'unit',once,'Have a look'),'queued');assert.equal(await body(once),'Have a look\n\nGreen Park: A, 201\n2 BHK, 950 sq ft, East facing\n₹65,00,000\n1 Sample Road')
 await call(owner,'save_unit($1,$2,$3,$4,$5)',[w,free.id,free.version,'201',JSON.stringify({price:1})]);assert.equal(await send(free.id,'unit',once,'Have a look'),'queued');assert.match(await body(once),/65,00,000/);assert.equal(await send(project,'brochure',once),'conflict')
 const list=randomUUID();await send(project,'prices',list);assert.equal(await body(list),'Green Park: price list\nOther: from ₹0.01, 1 available\n3 BHK: from ₹91,00,000, 2 available')
 const leaflet=randomUUID();await send(project,'brochure',leaflet);assert.match(await body(leaflet),/Brochure: https:\/\/example\.com\/b\.pdf/);await assert.rejects(send((await unit('101')).id,'unit'),stale)
 // Nothing that somebody holds can be removed.
 const p=await look();await assert.rejects(call(owner,'remove_item($1,$2,$3)',[w,project,p.version]),taken);await assert.rejects(call(agent,'remove_item($1,$2,$3)',[w,project,p.version]),denied)
 // Hidden: nothing new, but what is booked can still be opened again.
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'properties',shown:false}])])
 await assert.rejects(save(owner,randomUUID(),'New'),hidden);await assert.rejects(mark(owner,'201','sold'),hidden);assert.deepEqual((await find('','',null)).units,[]);assert.equal((await call<{units:number}>(owner,'section_use($1)',[w])).units,4)
 await mark(owner,'101','open');await call(owner,'remove_item($1,$2,$3)',[w,project,p.version]);assert.equal((await db.query('select from crm_fake.items')).rows.length,0)
 }finally{await db.close()}
})
test('merging moves flats, erasing opens a hold and takes the name off a sold one',async()=>{
 const {db,call,w,project,save,add,unit,mark,lead}=await setup()
 try{
 await save(owner,project,'Green Park');await add(owner,'A',1,2);const mira=await lead('Mira Example'),arjun=await lead('Arjun Example')
 await db.query("update public.leads set phone='+919811112222' where id=any($1)",[[mira,arjun]]);const version=async(id:string)=>(await db.query<{version:number}>('select version from public.leads where id=$1',[id])).rows[0].version
 await mark(owner,'101','hold',mira,24);await mark(owner,'102','sold',mira);await call(owner,'merge_leads($1,$2,$3)',[w,arjun,JSON.stringify({[mira]:await version(mira),[arjun]:await version(arjun)})])
 assert.equal((await unit('101')).lead_id,arjun);assert.ok(JSON.stringify(await call(owner,'export_lead($1,$2)',[w,arjun])).includes('A, 101 · Green Park'));assert.ok(JSON.stringify(await call(owner,'export_workspace($1,null)',[w])).includes('A, 101 · Green Park'))
 await call(owner,'erase_lead($1,$2,$3)',[w,arjun,await version(arjun)]);assert.equal((await unit('101')).state,'open');const sold=await unit('102');assert.deepEqual([sold.state,sold.lead_id],['sold',null])
 }finally{await db.close()}
})

test('booking a held flat preserves its buyer, rejects a competing buyer and records one confirmation',async()=>{
 const {db,project,save,add,unit,mark,lead,events}=await setup()
 try{
   await save(owner,project,'Practice Heights')
   await add(owner,'A',1,1)
   const mira=await lead('Mira Example'),arjun=await lead('Arjun Example')
   await mark(agent,'101','hold',mira,24)
   const held=await unit('101')
   await assert.rejects(mark(owner,'101','booked',arjun),taken)
   await assert.rejects(mark(analyst,'101','booked',mira),denied)
   const confirm=()=>mark(agent,'101','booked',mira,null,held.version)
   await confirm();await confirm()
   const booked=await unit('101')
   assert.equal(booked.lead_id,mira)
   assert.equal(booked.state,'booked')
   assert.equal((await events(mira)).filter(s=>s.startsWith('Property booked:')).length,1)
   await assert.rejects(mark(agent,'101','open'),denied)
   await mark(manager,'101','open')
   await assert.rejects(confirm(),stale)
   assert.equal((await unit('101')).state,'open')
 }finally{await db.close()}
})

test('a flat enquiry and negotiation do not reserve a unit, confirmation uses the existing property lock',async()=>{
 const {db,call,w,project,save,add,unit,lead}=await setup()
 try{
   await save(owner,project,'Practice Heights');await add(owner,'A',1,1)
   const mira=await lead('Mira Example'),flat=await unit('101'),id=randomUUID()
   const step=(who:string,expected:number|null,next:string)=>call(who,'advance_booking($1,$2,$3,$4,$5,$6,$7)',[w,mira,id,flat.id,expected,next,flat.version])
   await assert.rejects(step(analyst,null,'enquiry'),denied)
   await step(agent,null,'enquiry');await step(agent,null,'enquiry')
   await step(agent,0,'visited')
   await assert.rejects(step(agent,0,'negotiating'),stale)
   await step(agent,1,'negotiating')
   assert.equal((await unit('101')).state,'open')
   await assert.rejects(call(agent,"close_deal($1,$2,$3,2,'won')",[w,mira,id]),denied)
   await step(agent,2,'booked');await step(agent,2,'booked')
   const result=await unit('101')
   assert.equal(result.state,'booked');assert.equal(result.lead_id,mira)
   const list=await call<{id:string,state:string,step:string}[]>(agent,'lead_deals($1,$2)',[w,mira])
   assert.deepEqual(list.map(d=>[d.id,d.state,d.step]),[[id,'won','booked']])
 }finally{await db.close()}
})

test('ordinary property actions honor the booking history and cannot orphan an open enquiry',async()=>{
 const {db,call,w,project,save,add,unit,mark,lead}=await setup()
 try{
   await save(owner,project,'Practice Heights');await add(owner,'A',1,1)
   const mira=await lead('Mira Example'),flat=await unit('101'),id=randomUUID()
   await call(agent,"advance_booking($1,$2,$3,$4,null,'enquiry',$5)",[w,mira,id,flat.id,flat.version])
   await assert.rejects(call(owner,'remove_item($1,$2,$3)',[w,flat.id,flat.version]),taken)
   await assert.rejects(call(owner,"save_deal($1,$2,$3,0,'Modified',1,null)",[w,mira,id]),denied)
   await mark(owner,'101','booked',mira)
   const [d]=await call<{step:string,state:string}[]>(owner,'lead_deals($1,$2)',[w,mira])
   assert.deepEqual([d.step,d.state],['booked','won'])
   await mark(owner,'101','open')
   await call(owner,'remove_item($1,$2,$3)',[w,flat.id,(await unit('101')).version])
   assert.equal((await call<{unit:string|null}[]>(owner,'lead_deals($1,$2)',[w,mira]))[0].unit,null)
 }finally{await db.close()}
})

test('booking steps are exported, scoped to the lead, and erased with it',async()=>{
 const {db,call,w,project,save,add,unit,lead}=await setup()
 try{
   await save(owner,project,'Practice Heights');await add(owner,'A',1,1)
   const mira=await lead('Mira Example'),flat=await unit('101'),id=randomUUID()
   await call(agent,"advance_booking($1,$2,$3,$4,null,'enquiry',$5)",[w,mira,id,flat.id,flat.version])
   const list=()=>call<{unit_version:number}[]>(agent,'lead_deals($1,$2)',[w,mira])
   assert.equal((await list())[0].unit_version,flat.version)
   const file=await call<{deals:{step:string,unit:string}[]}>(owner,'export_lead($1,$2)',[w,mira])
   assert.equal(file.deals[0].step,'enquiry');assert.equal(file.deals[0].unit,flat.id)
   await call(owner,'assign_lead($1,$2,$3,null)',[w,mira,(await db.query<{version:number}>('select version from public.leads where id=$1',[mira])).rows[0].version])
   assert.deepEqual(await list(),[])
   await assert.rejects(call(agent,"advance_booking($1,$2,$3,$4,0,'visited',$5)",[w,mira,id,flat.id,flat.version]),denied)
   const rev=(await db.query<{version:number}>('select version from public.leads where id=$1',[mira])).rows[0].version
   await call(owner,'erase_lead($1,$2,$3)',[w,mira,rev])
   assert.equal((await db.query('select from public.deals where id=$1',[id])).rows.length,0)
   assert.equal((await unit('101')).state,'open')
 }finally{await db.close()}
})

test('withdrawal leaves the property free for another enquiry and cannot be undone by replay',async()=>{
 const {db,call,w,project,save,add,unit,lead}=await setup()
 try{
   await save(owner,project,'Practice Heights');await add(owner,'A',1,1)
   const mira=await lead('Mira Example'),other=await lead('Arjun Example'),flat=await unit('101'),id=randomUUID()
   const step=(buyer:string,deal:string,expected:number|null,next:string)=>call(owner,'advance_booking($1,$2,$3,$4,$5,$6,$7)',[w,buyer,deal,flat.id,expected,next,flat.version])
   await step(mira,id,null,'enquiry')
   await assert.rejects(step(mira,id,0,'booked'),bad)
   await assert.rejects(step(other,randomUUID(),null,'enquiry'),{code:'23505'})
   await step(mira,id,0,'withdrawn');await step(mira,id,0,'withdrawn')
   await assert.rejects(step(mira,id,1,'visited'),stale)
   await step(other,randomUUID(),null,'enquiry')
   assert.equal((await unit('101')).state,'open')
   await call(owner,"close_workspace($1,'Demo Academy')",[w])
   await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
   assert.equal((await db.query<{id:string}>('select crm_fake.delete_closed() id')).rows[0].id,w)
   assert.equal((await db.query('select 1 from public.deals where tenant_id=$1',[w])).rows.length,0)
 }finally{await db.close()}
})

test('final cleanup removes booked flats and planned project visits only after the closure window',async()=>{
 const {db,call,w,ids,project,save,add,unit,lead,mark}=await setup()
 try{
   const other=await call(owner,"create_workspace('Other practice workspace')")
   const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w])
   await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true}])])
   const mira=await lead('Mira Example')
   await save(owner,project,'Practice Heights')
   await call(owner,"book_visit($1,$2,$3,$4,null,$5,date_trunc('hour',now())+interval '45 days',60,'')",[w,randomUUID(),mira,project,ids[agent]])
   await assert.rejects(call(owner,'remove_item($1,$2,0)',[w,project]),{code:'VS002'})
   await add(owner,'A',1,1)
   const flat=await unit('101'),deal=randomUUID()
   await call(agent,"advance_booking($1,$2,$3,$4,null,'enquiry',$5)",[w,mira,deal,flat.id,flat.version])
   await mark(agent,'101','booked',mira)
   const clean=async()=>(await db.query<{id:string|null}>('select crm_fake.delete_closed() id')).rows[0].id
   await call(owner,"close_workspace($1,'Demo Academy')",[w])
   assert.equal(await clean(),null)
   assert.equal((await db.query('select from crm_fake.item_claims where tenant_id=$1',[w])).rows.length,1)
   await db.query("update public.tenants set closed_at=now()-interval '31 days' where id=$1",[w])
   assert.equal(await clean(),w)
   for(const table of ['public.deals','crm_fake.items','crm_fake.item_claims','crm_fake.visits','crm_fake.visit_times','crm_fake.visit_events']){
     assert.equal((await db.query('select from '+table+' where tenant_id=$1',[w])).rows.length,0,table)
   }
   assert.equal((await db.query('select from public.tenants where id=$1',[other])).rows.length,1)
 }finally{await db.close()}
})
