import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'

test('restore review is read-only and only available on completed held restores',async()=>{
 const {db,call,workspace,ids}=await demoDatabase()
 const report=readFileSync('infra/restore-review.sql','utf8')
 const blocked=async()=>{
   await assert.rejects(db.exec(report),/completed_restore_hold_required/)
   await db.exec('rollback')
 }
 try{
   await blocked()
   const w=await call<string>(people.owner,'create_workspace($1)',['Practice'])
   const line=randomUUID()
   await db.query('insert into crm_fake.numbers(tenant_id,phone) values($1,$2)',[w,line])
   await db.query("select crm_fake.ingest($1,$2,$3,'text','Private question',now())",[line,randomUUID(),randomUUID()])
   await simulatorRound(db)
   const {agent,owner}=people
   const lead=randomUUID(),tpl=randomUUID(),campaign=randomUUID()
   await call(owner,'capture_lead($1,$2,$3,$4,null,$5)',[workspace,lead,'Example','+919811111111',ids[agent]])
   await call(agent,"record_consent($1,$2,$3,true,'Signed form')",[workspace,lead,randomUUID()])
   await call(owner,'save_template($1,$2,null,$3,$4,$5,$6,$7)',[workspace,tpl,'restore_offer','en','marketing','New term','{}'])
   await call(owner,'submit_template($1,$2,0)',[workspace,tpl])
   await simulatorRound(db)
   await call(owner,'save_campaign($1,$2,null,$3,$4,null,$5,$6)',[workspace,campaign,'New term',tpl,null,'{}'])
   const p=await call<{version:number,digest:string,ready:number}>(owner,'preview_campaign($1,$2)',[workspace,campaign])
   assert.equal(p.ready,1)
   await call(owner,'confirm_campaign($1,$2,$3,$4,$5)',[workspace,campaign,p.version,p.digest,null])
   const {chats}=await call<{chats:{thread_id:string}[]}>(people.owner,"chat_list($1,'open','',50,null,null)",[w])
   assert.equal(await call(people.owner,'demo_reply($1,$2,$3,$4)',[w,chats[0].thread_id,randomUUID(),'Private answer']),'queued')
   await db.exec('create schema crm_restore_incomplete')
   await blocked()
   await db.exec('alter schema crm_restore_incomplete rename to crm_restore_hold')
   await db.exec('set role crm_worker')
   await blocked()
   await db.exec('reset role')
   const inspect=async()=>(await db.exec(report))[2].rows
   const first=await inspect()
   assert.deepEqual(first.filter(r=>r.tenant_id===w),[{tenant_id:w,kind:'reply',state:'queued',items:1}])
   assert.deepEqual(first.filter(r=>r.tenant_id===workspace&&r.kind==='campaign'),[{tenant_id:workspace,kind:'campaign',state:'pending',items:1}])
   assert.deepEqual(await inspect(),first)
   await assert.rejects(simulatorRound(db),/paused for restore review/)
 }finally{await db.close()}
})
