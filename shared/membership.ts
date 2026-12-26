import {z} from 'zod'
import {dueRow} from './due.ts'
// Plans and who has one (104_memberships.sql). Money is whole paise. ends_on is the last day that still counts.
export const planList=z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),price:z.number(),months:z.number(),about:z.string().nullable(),company:z.string().nullish(),papers:z.array(z.string()).optional()}))
export type Plan=z.infer<typeof planList>[number]
export const pass=z.object({id:z.uuid(),version:z.number(),lead:z.uuid(),lead_name:z.string(),plan_id:z.uuid().nullable(),plan:z.string(),company:z.string().nullish(),number:z.string().nullish(),price:z.number(),starts_on:z.string(),ends_on:z.string(),days_left:z.number(),renewed:z.boolean(),
 state:z.enum(['ahead','running','ending','ended','cancelled']),due:dueRow.nullish(),can_ask:z.boolean()})
export type Pass=z.infer<typeof pass>
export const passList=z.object({counts:z.record(z.string(),z.number()),passes:z.array(pass)})
export const passStates:Record<Pass['state'],[string,'good'|'warn'|'bad']>={ahead:['Starts later','good'],running:['Running','good'],ending:['Ends soon','warn'],ended:['Ended','bad'],cancelled:['Cancelled','bad']}
export const passEvents:[string,string][]=[['started','Membership started'],['month','30 days before it ends'],['half','15 days before it ends'],['soon','A week before it ends'],['last','On the last day'],['ended','The day after it ended']]
export const lengthsOf=[1,2,3,6,12,24]
