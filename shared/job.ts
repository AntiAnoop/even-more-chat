import {z} from 'zod'
// Jobs at the customer's place (107_jobs.sql). A check is a first look before a price; work is the job itself.
export const job=z.object({id:z.uuid(),version:z.number(),number:z.number(),lead:z.uuid(),lead_name:z.string(),phone:z.string().nullable(),kind:z.enum(['check','work']),title:z.string(),area:z.string().nullable(),address:z.string().nullable(),worker:z.uuid().nullable(),mine:z.boolean(),worker_name:z.string().nullable(),worker_ok:z.boolean(),
 day:z.string(),from_time:z.string().nullable(),till_time:z.string().nullable(),note:z.string().nullable(),state:z.enum(['planned','on_way','working','done','cancelled']),quote:z.uuid().nullable(),quote_number:z.number().nullable(),today:z.string(),late:z.boolean(),clash:z.boolean()})
export type Job=z.infer<typeof job>
export const jobList=z.object({counts:z.record(z.string(),z.number()),jobs:z.array(job)})
export const jobStates:Record<Job['state'],[string,'good'|'warn'|'bad'|undefined]>={planned:['Job planned','warn'],on_way:['On the way','warn'],working:['Working now','warn'],done:['Job done','good'],cancelled:['Job cancelled','bad']}
export const windows=[['08:00','10:00'],['10:00','12:00'],['12:00','14:00'],['14:00','16:00'],['16:00','18:00'],['18:00','20:00']] as const
const clock=(t:string)=>{const h=Number(t.slice(0,2)),m=t.slice(3,5);return (h%12||12)+(m==='00'?'':':'+m)+(h<12?' am':' pm')}
export const windowWord=(from:string,till:string)=>clock(from)+' – '+clock(till)
