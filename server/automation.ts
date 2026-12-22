import {dispatchReplies,type Db} from './fake-provider.ts'
import {dispatchCampaigns} from './campaigns.ts'
import {deliverWebhooks} from './webhooks.ts'

// Each event and each run advances in its own transaction.
export async function runAutomations(db:Db,limit=50){
 if(!Number.isInteger(limit)||limit<1||limit>200)throw RangeError('Invalid batch size')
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
 await db.query('select crm_fake.settle_closed()')
 const {deleted}=(await db.query<{deleted:string|null}>('select crm_fake.delete_closed() deleted')).rows[0]
 return {cleaned,deleted}
}
// Automations, then replies, campaigns and webhooks. Webhooks use the simulated sender, so nothing leaves this machine.
export async function simulatorRound(db:Db){
 const automations=await runAutomations(db)
 const replies=await dispatchReplies(db)
 const campaigns=await dispatchCampaigns(db)
 return {...replies,automations,campaigns,webhooks:await deliverWebhooks(db)}
}
