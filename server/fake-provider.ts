// Satisfied by embedded PGlite and by a node-postgres client.
export type Db={query<T>(sql:string,args?:unknown[]):Promise<{rows:T[]}>}

export type Scenario='accept'|'reject'|'lost_ack'|'timeout'

async function finish(db:Db,w:string,id:string,token:string,result:string){
 const {rows}=await db.query<{state:string}>(
   'select crm_fake.finish_attempt($1,$2,$3,$4) state',[w,id,token,result])
 if(rows[0].state!==result)throw Error('Attempt state conflict')
 return rows[0].state
}

// Commit the claim first. If interrupted, recovery must never redeliver.
export async function simulateReply(db:Db,w:string,id:string,scenario:Scenario){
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

export async function reconcileReplies(db:Db){
 await db.query('select crm_fake.hold_stale_attempts()')
 const {rows}=await db.query<{tenant_id:string,intent_id:string,attempt:string,outcome:string}>(
   `select r.tenant_id,r.intent_id,r.attempt,r.outcome from crm_fake.receipts r
    join crm_fake.outbound_intents i on (i.tenant_id,i.id,i.attempt)=(r.tenant_id,r.intent_id,r.attempt)
    where i.state='unknown' order by r.recorded_at,r.attempt limit 100`)
 for(const r of rows)await finish(db,r.tenant_id,r.intent_id,r.attempt,r.outcome)
 return rows.length
}

// Reply text selects a simulated outcome so failure states can be tried by hand. A template has a phone number, which selects it as in campaigns.
export function scenarioFor(body:string,phone:string|null=null):Scenario{
 if(phone)return phone.endsWith('0000')?'reject':phone.endsWith('9999')?'timeout':'accept'
 const command=body.trim()
 return command==='/reject'?'reject':command==='/timeout'?'timeout':command==='/lost'?'lost_ack':'accept'
}

// One reply per workspace per round, so a busy workspace cannot starve others.
export async function dispatchReplies(db:Db,limit=20){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw RangeError('Invalid batch size')
 const reconciled=await reconcileReplies(db)
 const {rows}=await db.query<{tenant_id:string,id:string,body:string,phone:string|null}>(
   `select tenant_id,id,body,phone from (select tenant_id,id,body,phone,created_at,
     row_number() over(partition by tenant_id order by created_at,id) as turn
     from crm_fake.outbound_intents where state='queued') q
    order by turn,created_at,id limit $1`,[limit])
 const outcomes:Record<string,number>={}
 for(const r of rows){
   const outcome=await simulateReply(db,r.tenant_id,r.id,scenarioFor(r.body,r.phone))
   outcomes[outcome]=(outcomes[outcome]??0)+1
 }
 return {reconciled,outcomes}
}
