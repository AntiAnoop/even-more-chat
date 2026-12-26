import {dispatchReplies,type Db} from './fake-provider.ts'
import {dispatchCampaigns} from './campaigns.ts'
import {deliverWebhooks} from './webhooks.ts'
import {answerQuestions} from './assistant.ts'

// Each event and each run advances in its own transaction.
export async function runAutomations(db:Db,limit=50){
 if(!Number.isInteger(limit)||limit<1||limit>200)throw RangeError('Invalid batch size')
 await db.query('select crm_fake.due_events()')
 await db.query('select crm_fake.schedule_events()')
 await db.query('select crm_fake.cart_events()')
 await db.query('select crm_fake.visit_reminders()')
 await db.query('select crm_fake.comeback_reminders()')
 await db.query('select crm_fake.payment_reminders()')
 await db.query('select crm_fake.pass_reminders()')
 await db.query('select crm_fake.paper_reminders()')
 await db.query('select crm_fake.later_events()')
 await db.query('select crm_fake.give_by_branch()')
 await db.query('select crm_fake.give_leads()')
 const events:Record<string,number>={}
 for(let i=0;i<limit;i++){
   const {v}=(await db.query<{v:string|null}>('select crm_fake.next_event() v')).rows[0]
   if(!v)break
   events[v]=(events[v]??0)+1
 }
 const {rows}=await db.query<{tenant_id:string,id:string}>(
   `select r.tenant_id,r.id from crm_fake.runs r join public.workflows f on f.tenant_id=r.tenant_id and f.id=r.workflow_id
    where f.enabled and r.state in ('ready','waiting','asking') and r.run_at<=clock_timestamp()
    order by row_number() over(partition by r.tenant_id order by r.run_at,r.id),r.run_at limit $1`,[limit])
 for(const r of rows)await db.query('select crm_fake.advance_run($1,$2,null)',[r.tenant_id,r.id])
 return {events,advanced:rows.length}
}
// Clears old text and deletes workspaces closed for more than 30 days.
export async function tidy(db:Db){
 const {cleaned}=(await db.query<{cleaned:number}>('select crm_fake.clean_up(500) cleaned')).rows[0]
 await db.query('select crm_fake.tidy_shop()')
 await db.query('select crm_fake.end_holds()')
 await db.query('select crm_fake.tidy_assistant()')
 await db.query('select crm_fake.settle_closed()')
 const {deleted}=(await db.query<{deleted:string|null}>('select crm_fake.delete_closed() deleted')).rows[0]
 return {cleaned,deleted}
}
// Turns stored incoming messages into chats. A failed one is retried later.
async function receive(db:Db,limit=50){
 for(let i=0;i<limit;i++){
   const job=(await db.query<{workspace:string,job:string,token:string}>('select * from crm_fake.claim_next()')).rows[0]
   if(!job)return
   const args=[job.workspace,job.job,job.token]
   await db.query('select crm_fake.finish($1,$2,$3)',args).catch(()=>db.query('select crm_fake.fail_job($1,$2,$3)',args))
 }
}
// Incoming messages and delivery reports first, then automations, replies, campaigns and webhooks. Webhooks use the simulated sender, so nothing leaves this machine.
// The administrator creates this marker before importing any CRM data.
// Inspect the catalog directly. The worker has no rights on the marker schema.
export class RestoreHold extends Error {}
export async function simulatorRound(db:Db){
 const gate=await db.query<{ready:boolean}>("select not exists(select from pg_catalog.pg_namespace where nspname in ('crm_restore_incomplete','crm_restore_hold')) as ready")
 if(gate.rows[0]?.ready!==true)throw new RestoreHold('Worker paused for restore review')
 await receive(db)
 await db.query('select crm_fake.simulate_progress(100)')
 const automations=await runAutomations(db)
 await answerQuestions(db)
 const replies=await dispatchReplies(db)
 const campaigns=await dispatchCampaigns(db)
 return {...replies,automations,campaigns,webhooks:await deliverWebhooks(db)}
}
