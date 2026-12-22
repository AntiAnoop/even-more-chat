import type {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'

type Claim={workspace:string,job:string,token:string}
export async function drainInbound(db:PGlite,limit=50){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw RangeError('Invalid batch size')
 const installed=await db.query<{relation:string|null}>("select to_regclass('crm_fake.messages') as relation")
 if(!installed.rows[0].relation){
   const migration=readFileSync('supabase/migrations/009_fake_worker.sql','utf8')
   await db.exec('begin;'+migration+';commit;')
 }
 let processed=0,expired=0
 for(let i=0;i<limit;i++){
   const {rows}=await db.query<Claim>('select * from crm_fake.claim_next()')
   if(!rows.length)break
   const {workspace,job,token}=rows[0]
   const result=await db.query<{ok:boolean}>('select crm_fake.finish($1,$2,$3) as ok',[workspace,job,token])
   if(result.rows[0].ok)processed++
   else expired++
 }
 const counts=await db.query('select (select count(*) from crm_fake.messages) as messages,count(*) as pending from crm_fake.jobs where finished_at is null')
 return {processed,expired,...counts.rows[0] as Record<string,string>}
}