import {z} from 'zod'
// Offers with a last date (080_offers.sql). The state is worked out by the database, in the workspace's time zone.
export const offerList=z.object({today:z.string(),offers:z.array(z.object({id:z.uuid(),version:z.number(),title:z.string(),details:z.string(),starts_on:z.string(),ends_on:z.string(),project:z.uuid().nullable(),project_name:z.string().nullable(),state:z.enum(['live','soon','over','stopped'])})),projects:z.array(z.object({id:z.uuid(),name:z.string()}))})
export type Offer=z.infer<typeof offerList>['offers'][number]
export const offerStates:Record<Offer['state'],[string,'good'|'warn'|'bad']>={live:['Running now','good'],soon:['Starts later','warn'],over:['Offer is over','bad'],stopped:['Offer stopped','bad']}
