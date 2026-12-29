import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'
import {simulatorRound} from '../server/automation.ts'

// Disposable synthetic databases only. app.uid is the embedded demo's test identity.
test('a STOP and deletion after backup survive repeated recovery without dispatch',async()=>{
 const source=new PGlite()
 try{
   const {workspace:w,ids,call}=await demoDatabase(source)
   const phone='+919812342343',owner=ids[people.owner]
   const {rows:[chat]}=await source.query<{id:string,phone:string,contact:string}>(
     "select l.id,h.phone,h.contact from public.leads l join crm_fake.threads h on h.tenant_id=l.tenant_id and h.lead_id=l.id where l.tenant_id=$1 and name='Mira Example'",[w])
   await source.query('update public.leads set phone=$1 where tenant_id=$2 and id=$3',[phone,w,chat.id])
   const other=await call<string>(people.owner,'create_workspace($1)',['Other practice'])
   const sibling=randomUUID(),outside=randomUUID()
   for(const [tenant,id] of [[w,sibling],[other,outside]]){
     await call(people.owner,"capture_lead($1,$2,'Same number',$3,null,null)",[tenant,id,phone])
   }
   const backup=await source.dumpDataDir()
   await source.query("select crm_fake.ingest($1,$2,$3,'opt_out','STOP',now())",[chat.phone,randomUUID(),chat.contact])
   await simulatorRound(source)
   assert.equal(await call(people.owner,'lead_consent($1,$2)',[w,chat.id]),'stopped')
   const version=(await source.query<{version:number}>('select version from public.leads where tenant_id=$1 and id=$2',[w,chat.id])).rows[0].version
   await call(people.owner,'erase_lead($1,$2,$3)',[w,chat.id,version])
   // Evidence comes from the surviving source after deletion, never from the snapshot.
   const proof=(await source.query<{tenant_id:string,lead_id:string,digest:Uint8Array}>(
     'select e.tenant_id,e.lead_id,s.digest from crm_fake.erased_leads e join crm_fake.stopped_numbers s using(tenant_id) where e.tenant_id=$1 and e.lead_id=$2 and s.digest=crm_fake.number_digest($1,$3)',[w,chat.id,phone])).rows[0]
   assert.ok(proof)
   const restored=new PGlite({loadDataDir:backup})
   try{

     const replay=(actor:string)=>restored.transaction(async tx=>{
       const gate=await tx.query("select 1 from pg_namespace where nspname='crm_restore_hold' and nspowner=current_user::regrole and not exists(select from pg_namespace where nspname='crm_restore_incomplete')")
       if(!gate.rows.length)throw Error('Missing restore hold')
       await tx.query('insert into crm_fake.stopped_numbers values($1,$2) on conflict do nothing',[proof.tenant_id,proof.digest])
       await tx.query("select set_config('app.uid',$1,true)",[actor])
       await tx.exec('set local role authenticated')
       await tx.query('select public.erase_lead($1,$2,(select version from public.leads where tenant_id=$1 and id=$2))',[proof.tenant_id,proof.lead_id])
     })
     const counts=async()=> (await restored.query('select (select count(*) from public.leads where tenant_id=$1 and id=$2) leads,(select count(*) from crm_fake.stopped_numbers where tenant_id=$1 and digest=$3) stops',[w,chat.id,proof.digest])).rows
     await assert.rejects(replay(owner),/Missing restore hold/)
     await restored.exec('create schema crm_restore_hold;create schema crm_restore_incomplete')
     await assert.rejects(replay(owner),/Missing restore hold/)
     await restored.exec('drop schema crm_restore_incomplete restrict')
     await assert.rejects(replay(ids[people.agent]),{code:'42501'})
     assert.deepEqual(await counts(),[{leads:1,stops:0}])
     await replay(owner);await replay(owner)
     assert.deepEqual(await counts(),[{leads:0,stops:1}])
     const consent=async(tenant:string,id:string)=>(await restored.query<{state:string}>('select public.consent_state($1,$2) state',[tenant,id])).rows[0].state
     assert.equal(await consent(w,sibling),'stopped')
     assert.equal(await consent(other,outside),'unknown')
     await assert.rejects(simulatorRound(restored),/paused for restore review/)
   }finally{await restored.close()}
 }finally{await source.close()}
})
