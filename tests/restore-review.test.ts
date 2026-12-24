import {PGlite} from '@electric-sql/pglite'
import {reviewDeliveryEvidence} from '../server/recovery.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'

test('restore review is read-only and only available on completed held restores',async()=>{
 const db=new PGlite()
 const {call,workspace,ids}=await demoDatabase(db)
 const report=readFileSync('infra/restore-review.sql','utf8')
 const blocked=async(db:PGlite)=>{
   await assert.rejects(db.exec(report),/completed_restore_hold_required/)
   await db.exec('rollback')
 }
 try{
   await blocked(db)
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
   // The source continues after the backup. Only its simulated results survive separately.
   const backup=await db.dumpDataDir()
   await simulatorRound(db)
   const proof=(await db.query(`select tenant_id tenant,id item,'reply' kind,attempt,'accepted' outcome
     from crm_fake.outbound_intents where tenant_id=$1 and state='sent'
     union all select tenant_id,id,'campaign',attempt,'accepted'
     from crm_fake.recipients where tenant_id=$2 and state='sent'`,[w,workspace])).rows
   assert.equal(proof.length,2)
   const restored=new PGlite({loadDataDir:backup})
   try{
   await restored.exec('create schema crm_restore_incomplete')
   await blocked(restored)
   await restored.exec('alter schema crm_restore_incomplete rename to crm_restore_hold')
   await restored.exec('set role crm_worker')
   await blocked(restored)
   await restored.exec('reset role')
   const inspect=async()=>(await restored.exec(report))[2].rows
   const first=await inspect()
   assert.deepEqual(first.filter(r=>r.tenant_id===w),[{tenant_id:w,kind:'reply',state:'queued',items:1}])
   assert.deepEqual(first.filter(r=>r.tenant_id===workspace&&r.kind==='campaign'),[{tenant_id:workspace,kind:'campaign',state:'pending',items:1}])
   assert.deepEqual(await inspect(),first)
   await assert.rejects(simulatorRound(restored),/paused for restore review/)
   const queue=(await restored.query(`select tenant_id tenant,id item,'reply' kind,state,attempt
     from crm_fake.outbound_intents where tenant_id=$1 and state='queued'
     union all select tenant_id,id,'campaign',state,attempt
     from crm_fake.recipients where tenant_id=$2 and state='pending'`,[w,workspace])).rows
   const plan=reviewDeliveryEvidence(queue,proof)
   assert.deepEqual(plan.decisions.map(x=>x.decision),['confirm_sent','confirm_sent'])
   assert.equal(plan.requiresHold,true)
   assert.deepEqual(reviewDeliveryEvidence(queue,proof),plan)
   assert.deepEqual(await inspect(),first)
   }finally{await restored.close()}
 }finally{await db.close()}
})
