import type {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'

type Claim={workspace:string,job:string,token:string}
export async function drainInbound(db:PGlite,limit=50){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw RangeError('Invalid batch size')
 for(const [file,probe] of [
   ['009_fake_worker',"to_regclass('crm_fake.messages')"],
   ['010_worker_retry',"to_regprocedure('crm_fake.fail_job(uuid,uuid,uuid)')"],
   ['011_fair_queue',"to_regclass('crm_fake.queue_lanes')"]
 ]){
   const installed=await db.query<{ready:boolean}>(`select ${probe} is not null as ready`)
   if(!installed.rows[0].ready){
     const migration=readFileSync('supabase/migrations/'+file+'.sql','utf8')
     await db.exec('begin;'+migration+';commit;')
   }
 }
 let processed=0,expired=0,errors=0
 for(let i=0;i<limit;i++){
   const {rows}=await db.query<Claim>('select * from crm_fake.claim_next()')
   if(!rows.length)break
   const {workspace,job,token}=rows[0]
   const args=[workspace,job,token]
   try{
     const result=await db.query<{ok:boolean}>('select crm_fake.finish($1,$2,$3) as ok',args)
     if(result.rows[0].ok)processed++
     else expired++
   }catch{
     // A committed finish clears the claim. Never reschedule a completed job.
     const result=await db.query<{ok:boolean}>('select crm_fake.fail_job($1,$2,$3) as ok',args)
     if(result.rows[0].ok)errors++
     else expired++
   }
 }
 const counts=await db.query<{messages:number,pending:number,failed:number,failed_opt_outs:number}>(`select (select count(*) from crm_fake.messages) as messages,
   count(*) filter(where failed_at is null) as pending,
   count(*) filter(where failed_at is not null) as failed,
   count(*) filter(where failed_at is not null and priority=0) as failed_opt_outs
   from crm_fake.jobs where finished_at is null`)
 return {processed,expired,errors,...counts.rows[0]}
}