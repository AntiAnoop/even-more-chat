import {createHash} from 'node:crypto'
import {PGlite} from '@electric-sql/pglite'

// Trusted, synthetic, single-process fixtures only. A checksum detects damage,
// not malicious replacement. No external archives or user-selected paths.
async function digest(blob:Blob){
 const hash=createHash('sha256')
 const reader=blob.stream().getReader()
 try{
   while(true){
     const part=await reader.read()
     if(part.done)break
     hash.update(part.value)
   }
 }finally{reader.releaseLock()}
 return hash.digest('hex')
}
export async function inspectQueue(db:PGlite){
 const result=await db.query<{events:number,jobs:number,messages:number,invalid:number}>(`
 select count(*) as events,count(j.inbound_id) as jobs,count(m.inbound_id) as messages,
 count(*) filter(where j.inbound_id is null or l.tenant_id is null
  or (j.finished_at is null)<>(m.inbound_id is null)
  or (m.inbound_id is not null and (t.contact is distinct from i.contact or t.phone is distinct from i.phone))
  or (m.inbound_id is not null and i.kind='opt_out' and t.opted_out is not true)) as invalid
 from crm_fake.inbound i
 left join crm_fake.jobs j on (j.tenant_id,j.inbound_id)=(i.tenant_id,i.id)
 left join crm_fake.queue_lanes l on (l.tenant_id,l.priority)=(j.tenant_id,j.priority)
 left join crm_fake.messages m on (m.tenant_id,m.inbound_id)=(i.tenant_id,i.id)
 left join crm_fake.threads t on (t.tenant_id,t.id)=(m.tenant_id,m.thread_id)`)
 const counts=result.rows[0]
 if(counts.invalid!==0)throw Error('Inconsistent synthetic queue')
 return counts
}
export async function captureQueue(db:PGlite){
 const counts=await inspectQueue(db)
 const dump=await db.dumpDataDir()
 return {dump,counts,checksum:await digest(dump)}
}
export async function restoreQueue(snapshot:Awaited<ReturnType<typeof captureQueue>>){
 if(await digest(snapshot.dump)!==snapshot.checksum)throw Error('Damaged synthetic snapshot')
 const db=new PGlite({loadDataDir:snapshot.dump})
 try{
   const counts=await inspectQueue(db)
   if(counts.events!==snapshot.counts.events||counts.jobs!==snapshot.counts.jobs||counts.messages!==snapshot.counts.messages)
     throw Error('Unexpected synthetic queue counts')
   return db
 }catch(error){await db.close();throw error}
}