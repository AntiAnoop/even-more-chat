import type {PGlite} from '@electric-sql/pglite'

type Scenario='accept'|'reject'|'lost_ack'|'timeout'

async function finish(db:PGlite,w:string,id:string,token:string,result:string){
 const {rows}=await db.query<{state:string}>(
   'select crm_fake.finish_attempt($1,$2,$3,$4) state',[w,id,token,result])
 if(rows[0].state!==result)throw Error('Attempt state conflict')
 return rows[0].state
}

// Commit the claim first. If interrupted, recovery must never redeliver.
export async function simulateReply(db:PGlite,w:string,id:string,scenario:Scenario){
 if(!['accept','reject','lost_ack','timeout'].includes(scenario))throw Error('Unsupported simulation')
 const {rows}=await db.query<{token:string|null}>(
   'select crm_fake.begin_attempt($1,$2) token',[w,id])
 const token=rows[0].token
 if(!token)return 'skipped'
 const outcome=scenario==='reject'?'cancelled':'sent'
 if(scenario!=='timeout'){
   await db.query('insert into crm_fake.receipts(tenant_id,intent_id,attempt,outcome) values($1,$2,$3,$4)',
     [w,id,token,outcome])
 }
 return finish(db,w,id,token,scenario==='timeout'||scenario==='lost_ack'?'unknown':outcome)
}

export async function reconcileReplies(db:PGlite){
 await db.query('select crm_fake.hold_stale_attempts()')
 const {rows}=await db.query<{tenant_id:string,intent_id:string,attempt:string,outcome:string}>(
   `select r.tenant_id,r.intent_id,r.attempt,r.outcome from crm_fake.receipts r
    join crm_fake.outbound_intents i on (i.tenant_id,i.id,i.attempt)=(r.tenant_id,r.intent_id,r.attempt)
    where i.state='unknown' order by r.recorded_at,r.attempt limit 100`)
 for(const r of rows)await finish(db,r.tenant_id,r.intent_id,r.attempt,r.outcome)
 return rows.length
}
