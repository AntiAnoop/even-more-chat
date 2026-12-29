import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,operatorDemo,people} from '../server/demo.ts'

const {owner,manager,agent,analyst}=people,outsider=applicants.sunrise,denied={code:'42501'},stale={code:'P0001'},bad={code:'22023'}
type Row={name:string|null,leads:number,orders:number,sold:number,received:number}
async function setup(){
 const d=await demoDatabase();await operatorDemo(d);const {db,call,workspace:w,ids}=d,north=randomUUID(),south=randomUUID(),field=randomUUID()
 await db.query("insert into public.lead_fields(tenant_id,id,label,kind,position) values($1,$2,'Area','text',90)",[w,field])
 const save=(id:string,name:string,areas:string[],staff:string[]=[],expected:number|null=null,who=owner)=>call(who,'save_branch($1,$2,$3,$4,$5,$6,$7)',[w,id,expected,name,'',areas,staff])
 const add=async(area:string|null)=>{const id=randomUUID();await call(owner,'capture_lead($1,$2,$3,null,null,null)',[w,id,'New person']);if(area)await db.query('update public.leads set details=$1 where id=$2',[JSON.stringify({[field]:area}),id]);return id}
 const of=(lead:string,who=owner)=>call<string|null>(who,'lead_branch($1,$2)',[w,lead]),has=async(id:string)=>(await db.query<{assigned:string|null}>('select assigned from public.leads where id=$1',[id])).rows[0].assigned
 const give=async()=>(await db.query<{n:number}>('select crm_fake.give_by_branch() n')).rows[0].n
 return {...d,w,north,south,save,add,of,has,give}
}
const using=async(work:(d:Awaited<ReturnType<typeof setup>>)=>Promise<unknown>)=>{const d=await setup();try{await work(d)}finally{await d.db.close()}}
test('a lead goes to the branch of its area, whole words, and to the agent there once',()=>using(async({db,call,w,ids,north,south,save,add,of,has,give})=>{
 await save(north,'North',['Andheri','400053'],[ids[agent]]);await save(south,'South',['Andheri East'])
 const a=await add('near Andheri, Mumbai'),b=await add('andheri east'),c=await add('Andherinagar')
 assert.deepEqual([await of(a),await of(b),await of(c)],[north,south,null])
 assert.equal(await give(),1);assert.equal(await has(a),ids[agent]);assert.equal(await has(b),null,'nobody works there yet');assert.equal(await has(c),null)
 const version=(await db.query<{version:number}>('select version from public.leads where id=$1',[a])).rows[0].version;await call(owner,'assign_lead($1,$2,$3,null)',[w,a,version]);assert.equal(await give(),0,'never given twice')
 await call(owner,'set_lead_branch($1,$2,$3)',[w,c,south]);await db.query("update public.leads set details=details||'{\"x\":\"400053\"}' where id=$1",[c]);assert.equal(await of(c),south,'a set branch stays')
 await call(owner,'remove_branch($1,$2,0)',[w,south]);assert.equal(await of(c),null);assert.equal((await db.query('select 1 from public.leads where id=$1',[c])).rows.length,1)
}))
test('an order address chooses the branch when the lead has none',()=>using(async({db,w,ids,north,save,add,of})=>{
 await save(north,'North',['400053']);const lead=await add(null);assert.equal(await of(lead),null)
 await db.query("insert into public.orders(tenant_id,id,number,lead_id,subtotal,total,address,created_by) values($1,gen_random_uuid(),9001,$2,5000,5000,'12 Link Road, Mumbai-400053',$3)",[w,lead,ids[owner]]);assert.equal(await of(lead),north)
}))
test('only the owner sets up branches, and nobody reaches another lead through them',()=>using(async({call,w,ids,north,south,save,add,of})=>{
 for(const who of [manager,agent,analyst,outsider])await assert.rejects(()=>save(north,'North',[],[],null,who),denied)
 await save(north,'North',['Pune'],[ids[agent],ids[manager]]);await assert.rejects(()=>save(randomUUID(),'Other',[],[randomUUID()]),denied);await assert.rejects(()=>save(randomUUID(),' ',[]),bad);await assert.rejects(()=>save(randomUUID(),'NORTH',[]),{code:'23505'});await assert.rejects(()=>save(north,'North',[],[],5),stale)
 await save(south,'South',[],[ids[agent]])
 const all=await call<{name:string,staff:string[]}[]>(owner,'list_branches($1)',[w]);assert.deepEqual(all.map(b=>[b.name,b.staff]),[['North',[ids[manager]]],['South',[ids[agent]]]],'one branch for each person')
 assert.deepEqual((await call<{staff:string[]}[]>(agent,'list_branches($1)',[w])).map(b=>b.staff),[[],[]]);await assert.rejects(()=>call(outsider,'list_branches($1)',[w]),denied)
 const hidden=await add(null);await assert.rejects(()=>of(hidden,agent),denied);for(const who of [agent,analyst,outsider])await assert.rejects(()=>call(who,'set_lead_branch($1,$2,$3)',[w,hidden,north]),denied)
 await assert.rejects(()=>call(owner,'set_lead_branch($1,$2,$3)',[w,hidden,randomUUID()]),stale)
}))
test('numbers for each branch add up, and only for owners and managers',()=>using(async({db,call,w,ids,north,save,add})=>{
 assert.deepEqual(await call(owner,'branch_report($1,30)',[w]),[]);await save(north,'North',['Pune']);const lead=await add('Pune')
 await db.query("insert into public.orders(tenant_id,id,number,lead_id,subtotal,total,created_by) values($1,gen_random_uuid(),9001,$2,5000,5000,$3)",[w,lead,ids[owner]])
 const rows=await call<Row[]>(owner,'branch_report($1,30)',[w]);assert.deepEqual([rows[0].name,rows[0].leads,rows[0].orders,rows[0].sold],['North',1,1,5000]);assert.equal(rows.at(-1)!.name,null)
 assert.equal(rows.reduce((n,r)=>n+r.leads,0),(await db.query<{n:number}>('select count(*)::int n from public.leads where tenant_id=$1',[w])).rows[0].n)
 for(const who of [agent,analyst,outsider])await assert.rejects(()=>call(who,'branch_report($1,30)',[w]),denied)
}))
test('home shows money to owners and managers, work to staff, and only sections in use',()=>using(async({db,call,w})=>{
 type Day={work:{key:string,n:number}[],money:{today:number,month:number,late:number}|null};const day=(who:string)=>call<Day>(who,'home_day($1)',[w])
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'visits',shown:true},{key:'payments',shown:true},{key:'orders',shown:true}])])
 const o=await day(owner);assert.ok(o.money);assert.deepEqual(o.work.map(x=>x.key),['visits','orders']);assert.ok((await day(manager)).money)
 const a=await day(agent);assert.equal(a.money,null);assert.deepEqual(a.work.map(x=>x.key),['visits','orders']);assert.ok(a.work[1].n<=o.work[1].n);assert.deepEqual(await day(analyst),{work:[],money:null});await assert.rejects(()=>day(outsider),denied)
}))
