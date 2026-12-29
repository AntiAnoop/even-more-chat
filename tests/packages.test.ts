import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicants,demoDatabase,people} from '../server/demo.ts'

const {owner,agent,analyst}=people,stale={code:'P0001'},denied={code:'42501'},bad={code:'22023'}
test('packages are kept by managers and sent by the team',async()=>{
 const {db,call,workspace:w}=await demoDatabase();try{
  const show=async(shown:boolean)=>call(owner,'save_sections($1,$2,$3)',[w,(await call<{version:number}>(owner,'workspace_setup($1)',[w])).version,JSON.stringify([{key:'packages',shown}])]);await show(true)
  const facts={per:'person',days:3,place:'Goa',included:'Hotel and breakfast',excluded:'Flights'},save=async(id:string=randomUUID(),expected:number|null=null,over:object={},title='Goa weekend',days:unknown=['Arrive','Beach','Leave'],price:number|null=1250000,by=owner)=>{await call(by,'save_package($1,$2,$3,$4,$5,$6,$7)',[w,id,expected,title,price,JSON.stringify({...facts,...over}),JSON.stringify(days)]);return id}
  const list=(by=owner)=>call<{id:string,version:number,days:number|null}[]>(by,'list_packages($1)',[w]),id=await save();await save(id);assert.equal((await list(agent)).length,1);await assert.rejects(save(id,null,{days:4}),stale)
  for(const over of [{per:'x'},{days:0},{days:61},{days:1.5},{place:'x'.repeat(61)},{included:5}])await assert.rejects(save(randomUUID(),null,over,'Other'),bad);await assert.rejects(save(randomUUID(),null,{},' '),bad);await assert.rejects(save(randomUUID(),null,{},'Other',Array(15).fill('x')),bad);await assert.rejects(save(randomUUID(),null,{},'goa WEEKEND'),{code:'23505'})
  for(const by of [agent,analyst,applicants.sunrise])await assert.rejects(save(randomUUID(),null,{},'Other',[],1,by),denied);for(const by of [analyst,applicants.sunrise])await assert.rejects(list(by),denied)
  await save(id,0,{days:null});assert.equal((await list())[0].days,null);await assert.rejects(save(id,0),stale);await save(id,1)
  const {id:thread}=(await db.query<{id:string}>("select h.id from crm_fake.threads h join public.leads l on l.id=h.lead_id where h.tenant_id=$1 and l.name='Mira Example'",[w])).rows[0],request=randomUUID(),send=(key=request,by=owner)=>call(by,'send_package($1,$2,$3,$4)',[w,thread,key,id])
  assert.equal(await send(),'queued');assert.equal(await send(),'queued');assert.equal((await db.query<{body:string}>('select body from crm_fake.outbound_intents where id=$1',[request])).rows[0].body,'Goa weekend\nGoa, 3 days\nPrice: ₹12,500 per person\n\nDay 1: Arrive\nDay 2: Beach\nDay 3: Leave\n\nIncluded: Hotel and breakfast\nNot included: Flights')
  await assert.rejects(send(randomUUID(),analyst),denied);await show(false);await assert.rejects(send(randomUUID()),stale);await assert.rejects(save(id,2),stale);await assert.rejects(save(randomUUID(),null,{},'Other'),{code:'SC001'})
  await assert.rejects(call(agent,'remove_package($1,$2,2)',[w,id]),denied);await assert.rejects(call(owner,'remove_package($1,$2,0)',[w,id]),stale);await call(owner,'remove_package($1,$2,2)',[w,id]);assert.deepEqual(await list(),[])
 }finally{await db.close()}
})
