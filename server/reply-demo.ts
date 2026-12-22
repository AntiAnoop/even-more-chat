import type {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import {simulateReply,reconcileReplies} from './fake-provider.ts'

// Only called by the local fixture after inbound processing.
export async function demoReply(db:PGlite,tenant:string){
 for(const [file,probe] of [
   ['012_capacity',"to_regclass('crm_fake.reservations')"],
   ['013_intents',"to_regclass('crm_fake.outbound_intents')"],
   ['014_dispatch',"to_regprocedure('crm_fake.begin_attempt(uuid,uuid)')"],
   ['015_receipts',"to_regclass('crm_fake.receipts')"]
 ]){
   const installed=await db.query<{ready:boolean}>(`select ${probe} is not null as ready`)
   if(!installed.rows[0].ready){
     const migration=readFileSync('supabase/migrations/'+file+'.sql','utf8')
     await db.transaction(async tx=>{await tx.exec(migration)})
   }
 }
 await db.exec(`insert into crm_fake.capacity_policy
   select 'outbound',now(),10,10 where not exists
   (select from crm_fake.capacity_policy where resource='outbound')`)
 const recovered=await reconcileReplies(db)
 const {rows}=await db.query<{id:string}>(`select id from crm_fake.threads where tenant_id=$1
   order by last_inbound desc,id limit 1`,[tenant])
 if(!rows.length)return {state:'empty',recovered}
 // One stable synthetic reply per conversation, even across process restarts.
 const id=rows[0].id
 const queue=await db.query<{state:string}>(
   "select crm_fake.queue_reply($1,$2,$2,'Synthetic reply') state",[tenant,id])
 const state=queue.rows[0].state
 if(state!=='queued')return {state,recovered}
 const initial=await simulateReply(db,tenant,id,'lost_ack')
 return {initial,recovered:recovered+await reconcileReplies(db)}
}
