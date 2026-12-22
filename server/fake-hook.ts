import {createHmac,timingSafeEqual} from 'node:crypto'
import {z} from 'zod'

const inbound=z.strictObject({
 phone:z.uuid(),event:z.uuid(),contact:z.uuid(),
 kind:z.enum(['text','opt_out']),body:z.string().trim().min(1).max(4096),
 occurredAt:z.iso.datetime()
})
export type Inbound=z.infer<typeof inbound>
export const maxBytes=16384
export async function receiveFake(raw:Buffer,signature:string|undefined,key:Buffer,commit:(message:Inbound)=>Promise<'created'|'duplicate'|'unknown'|'conflict'>){
 if(raw.length>maxBytes)return 413
 if(key.length<32)return 503
 if(!signature||!/^sha256=[0-9a-f]{64}$/.test(signature))return 401
 const mac=createHmac('sha256',key).update(raw).digest()
 if(!timingSafeEqual(mac,Buffer.from(signature.slice(7),'hex')))return 401
 let message:Inbound
 try{
   message=inbound.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)))
 }catch{return 422}
 try{
   const outcome=await commit(message)
   switch(outcome){
     case 'unknown':return 404
     case 'conflict':return 409
     case 'created':case 'duplicate':return 200
     default:return 503
   }
 }catch{return 503}
}
type Outcome='created'|'duplicate'|'unknown'|'conflict'
export async function commitInbound(db:{query:(sql:string,params:string[])=>Promise<{rows:unknown[]}>},m:Inbound):Promise<Outcome>{
 const result=await db.query('select crm_fake.ingest($1,$2,$3,$4,$5,$6) as outcome',
   [m.phone,m.event,m.contact,m.kind,m.body,m.occurredAt])
 return z.object({outcome:z.enum(['created','duplicate','unknown','conflict'])}).parse(result.rows[0]).outcome
}
