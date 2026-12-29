import {z} from 'zod'
import {dueRow} from './due.ts'
// Quotes (105_quotes.sql). Money is whole paise. n is the version the customer sees; what was sent never changes.
export const line=z.object({name:z.string(),quantity:z.number(),price:z.number()})
export type Line=z.infer<typeof line>
export const quote=z.object({id:z.uuid(),version:z.number(),number:z.number(),lead:z.uuid(),lead_name:z.string(),title:z.string(),place:z.string().nullable(),state:z.enum(['draft','sent','accepted','refused']),reason:z.string().nullable(),n:z.number(),lines:z.array(line),discount:z.number(),total:z.number(),note:z.string().nullable(),day_plan:z.array(z.string()),valid_until:z.string().nullable(),
 late:z.boolean(),today:z.string(),older:z.array(z.object({n:z.number(),total:z.number(),sent_at:z.string().nullable()})),order:z.object({id:z.uuid(),number:z.number()}).nullish(),dues:z.array(dueRow),can_ask:z.boolean()})
export type Quote=z.infer<typeof quote>
export const quoteList=z.object({counts:z.record(z.string(),z.number()),quotes:z.array(quote)})
export const quoteStates:Record<Quote['state'],[string,'good'|'warn'|'bad'|undefined]>={draft:['Not sent yet','warn'],sent:['Waiting for an answer','warn'],accepted:['Quote accepted','good'],refused:['Quote refused','bad']}
export const sumOf=(lines:Line[])=>lines.reduce((n,l)=>n+l.quantity*l.price,0)
