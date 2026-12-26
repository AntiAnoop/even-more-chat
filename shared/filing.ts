import {z} from 'zod'
// Applications for a loan or a policy, sent to several companies (113_finance.sql). Only ticks and states are kept, never a document.
const attempt=z.object({id:z.uuid(),company:z.string(),plan:z.string().nullable(),state:z.enum(['ready','sent','question','approved','refused']),reference:z.string().nullable(),day:z.string()})
export type Attempt=z.infer<typeof attempt>
export const filing=z.object({id:z.uuid(),version:z.number(),number:z.number(),lead:z.uuid(),lead_name:z.string(),phone:z.string().nullable(),purpose:z.string(),amount:z.number().nullable(),papers:z.array(z.object({name:z.string(),got:z.boolean()})),tries:z.array(attempt),note:z.string().nullable(),state:z.enum(['open','done','closed'])})
export type Filing=z.infer<typeof filing>
export const filingList=z.object({counts:z.record(z.string(),z.number()),filings:z.array(filing)})
export const attemptStates:Record<Attempt['state'],[string,'good'|'warn'|'bad'|undefined]>={ready:['Getting ready',undefined],sent:['Sent, waiting','warn'],question:['Company asks for more','warn'],approved:['Approved by company','good'],refused:['Refused by company','bad']}
export const filingStates:Record<Filing['state'],[string,'good'|'warn'|undefined]>={open:['Work is open','warn'],done:['Work is complete','good'],closed:['Closed without result',undefined]}
// One paper on each line, each once.
export const namesOf=(text:string)=>text.split('\n').map(t=>t.trim()).filter((t,i,all)=>!!t&&all.findIndex(x=>x.toLowerCase()===t.toLowerCase())===i)
