import {dispatchReplies,type Db} from './fake-provider.ts'

// Number endings choose a simulated outcome so failures can be tried by hand.
export const campaignScenario=(phone:string)=>phone.endsWith('0000')?'rejected':phone.endsWith('9999')?'unknown':'sent'

// Commits each claim before the simulated send. A held result is never sent again.
export async function dispatchCampaigns(db:Db,limit=10){
 if(!Number.isInteger(limit)||limit<1||limit>100)throw RangeError('Invalid batch size')
 await db.query('select crm_fake.review_templates()')
 const {rows}=await db.query<{tenant_id:string,id:string,phone:string}>(
   `select tenant_id,id,phone from (select r.tenant_id,r.id,r.phone,c.scheduled_at,
     row_number() over(partition by r.tenant_id order by c.scheduled_at,r.position,r.id) as turn
     from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
     where r.state='pending' and c.state in ('scheduled','running') and c.scheduled_at<=clock_timestamp()) q
    order by turn,scheduled_at,id limit $1`,[limit])
 const outcomes:Record<string,number>={}
 for(const r of rows){
   const {token,outcome}=(await db.query<{token:string|null,outcome:string}>('select * from crm_fake.begin_recipient($1,$2)',[r.tenant_id,r.id])).rows[0]
   const result=token?(await db.query<{v:string}>('select crm_fake.finish_recipient($1,$2,$3,$4) v',[r.tenant_id,r.id,token,campaignScenario(r.phone)])).rows[0].v:outcome
   outcomes[result]=(outcomes[result]??0)+1
 }
 await db.query('select crm_fake.settle_campaigns()')
 return outcomes
}
// Human replies always go first in each round.
export async function simulatorRound(db:Db){
 const replies=await dispatchReplies(db)
 return {...replies,campaigns:await dispatchCampaigns(db)}
}
