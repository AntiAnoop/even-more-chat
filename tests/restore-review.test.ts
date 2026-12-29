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
   const proof=(await db.query<{attempt:string,kind:string}>(`select tenant_id tenant,id item,'reply' kind,attempt,'accepted' outcome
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
     from crm_fake.recipients where tenant_id=$2 and state='pending' order by kind desc`,[w,workspace])).rows
   const plan=reviewDeliveryEvidence(queue,proof)
   assert.deepEqual(plan.decisions.map(x=>x.decision),['confirm_sent','confirm_sent'])
   assert.equal(plan.requiresHold,true)
   assert.deepEqual(reviewDeliveryEvidence(queue,proof),plan)
   assert.deepEqual(await inspect(),first)
   // Exercise only this isolated snapshot. Never clear a hold in application code.
   const settle=async(records:unknown[])=>restored.transaction(async tx=>{
     const gate=await tx.query("select 1 from pg_namespace where nspname='crm_restore_hold' and nspowner=current_user::regrole and not exists(select from pg_namespace where nspname='crm_restore_incomplete')")
     assert.equal(gate.rows.length,1)
     const review=reviewDeliveryEvidence(queue,records)
     assert.equal(review.unmatched,0)
     for(const row of review.decisions){
       if(row.decision!=='confirm_sent')throw Error('Incomplete evidence')
       const args=[row.tenant,row.item,row.reference]
       if(row.kind==='campaign'){
         const reserved=await tx.query<{v:string}>("select crm_fake.reserve($1,'outbound',$2,1) v",args.slice(0,2))
         assert.ok(['reserved','settled'].includes(reserved.rows[0].v))
         await tx.query("update crm_fake.recipients set state='sending',attempt=$3,started_at=now() where tenant_id=$1 and id=$2 and state='pending' and attempt is null",args)
       }else{
         await tx.query("update crm_fake.outbound_intents set state='sending',attempt=$3,started_at=now() where tenant_id=$1 and id=$2 and state='queued' and attempt is null",args)
       }
       const finish=row.kind==='reply'?'finish_attempt':'finish_recipient'
       const result=await tx.query<{v:string}>("select crm_fake."+finish+"($1,$2,$3,'sent') v",args)
       assert.equal(result.rows[0].v,'sent')
     }
   })
   const usage=async(db:PGlite)=>(await db.query("select tenant_id,sum(committed)::int used,sum(reserved)::int held from crm_fake.quota_windows where resource='outbound' group by tenant_id order by tenant_id")).rows
   const before=await usage(restored)
   await assert.rejects(settle(proof.filter(x=>x.kind==='reply')),/Incomplete evidence/)
   assert.deepEqual(await usage(restored),before)
   assert.deepEqual(await inspect(),first)
   await settle(proof)
   await settle(proof)
   assert.deepEqual(await inspect(),[])
   assert.deepEqual(await usage(restored),await usage(db))
   await assert.rejects(simulatorRound(restored),/paused for restore review/)
   await restored.exec('drop schema crm_restore_hold restrict')
   for(let n=0;n<2;n++){
     const round=await simulatorRound(restored)
     assert.deepEqual(round.outcomes,{})
     assert.deepEqual(round.campaigns,{})
   }
   assert.deepEqual(await usage(restored),await usage(db))
   const final=await restored.query<{attempt:string}>("select attempt from crm_fake.recipients where tenant_id=$1 and state='sent' union all select attempt from crm_fake.outbound_intents where tenant_id=$2 and state='sent'",[workspace,w])
   assert.deepEqual(final.rows.map(x=>x.attempt).sort(),proof.map(x=>x.attempt).sort())
   }finally{await restored.close()}
 }finally{await db.close()}
})
