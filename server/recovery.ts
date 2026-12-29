import {z} from 'zod'

// Trusted practice fixtures only. The independent evidence is supplied by the
// rehearsal, never inferred from the restored queue or from missing records.
const uuid=z.uuid().toLowerCase()
const identity=z.strictObject({tenant:uuid,item:uuid,kind:z.enum(['reply','campaign']),attempt:uuid.nullable()})
const pending=identity.extend({state:z.enum(['pending','queued','sending','unknown'])})
const receipt=identity.extend({attempt:uuid,outcome:z.enum(['accepted','rejected'])})
type Identity=z.infer<typeof identity>
const key=(r:Identity)=>[r.tenant,r.kind,r.item].join('/')
export function reviewDeliveryEvidence(queue:unknown,evidence:unknown){
 const rows=pending.array().parse(queue)
 const reports=receipt.array().parse(evidence)
 const byItem=new Map<string,z.infer<typeof receipt>>()
 const conflicts=new Set<string>()
 const seen=new Set<string>()
 const attempts=new Map<string,string>()
 for(const r of [...rows,...reports]){
   if(!r.attempt)continue
   const id=key(r),prior=attempts.get(r.attempt)
   if(prior&&prior!==id){conflicts.add(prior);conflicts.add(id)}
   attempts.set(r.attempt,id)
 }
 for(const r of reports){
   const id=key(r),prev=byItem.get(id)
   if(prev&&(prev.outcome!==r.outcome||prev.attempt!==r.attempt))conflicts.add(id)
   byItem.set(id,r)
 }
 const decisions=rows.map(row=>{
   const id=key(row),proof=byItem.get(id)
   if(seen.has(id))throw Error('Duplicate queue identity')
   seen.add(id)
   const started=row.state==='sending'||row.state==='unknown'
   if(started!==(row.attempt!==null)||row.state===(row.kind==='reply'?'pending':'queued'))throw Error('Inconsistent queue state')
   if(!proof)return {...row,decision:'hold_missing' as const}
   if(conflicts.has(id)||(row.attempt&&row.attempt!==proof.attempt))return {...row,decision:'hold_conflict' as const}
   return {...row,decision:proof.outcome==='accepted'?'confirm_sent' as const:'confirm_rejected' as const,reference:proof.attempt}
 })
 return {decisions,unmatched:[...byItem.keys()].filter(id=>!seen.has(id)).length,requiresHold:true as const}
}
