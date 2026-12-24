// Single-worker benchmark against the full demo schema. No external services.
import {demoDatabase} from '../server/demo.ts'
import assert from 'node:assert/strict'
import {drainInbound} from '../server/drain.ts'

const total=Number(process.argv[2]??100)
if(![100,1000,10000].includes(total))throw RangeError('Choose 100, 1000 or 10000 synthetic jobs')
const {db,workspace}=await demoDatabase()
try{
 await db.exec(`with workspaces as (
   insert into public.tenants(id,name) select gen_random_uuid(),'Queue trial '||n from generate_series(1,5) n returning id
 ) insert into crm_fake.numbers(tenant_id,phone) select id,gen_random_uuid() from workspaces`)
 const distribution=async()=> (await db.query(
   'select count(*) n from crm_fake.messages where tenant_id<>$1 group by tenant_id',[workspace]
 )).rows.map(r=>r.n)
 const start=performance.now()
 await db.query(`select count(*) from (
   select crm_fake.ingest(phone,gen_random_uuid(),gen_random_uuid(),'text','Simulated enquiry',now())
   from crm_fake.numbers cross join generate_series(1,$1::integer) where tenant_id<>$2
 ) batch`,[total/5,workspace])
 const queued=performance.now()
 for(let i=0;i<total;i+=100){
   const batch=await drainInbound(db,100)
   if(i===0)assert.deepEqual(await distribution(),Array(5).fill(20))
   assert.equal(batch.processed,100)
   assert.equal(batch.pending,total-i-100)
   assert.equal(batch.failed+batch.errors+batch.expired,0)
 }
 const end=performance.now()
 assert.deepEqual(await distribution(),Array(5).fill(total/5))
 console.log({engine:'in-memory PGlite',tenants:5,total,enqueueMs:Math.round(queued-start),processMs:Math.round(end-queued)})
}finally{await db.close()}
