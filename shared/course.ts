import {z} from 'zod'
// Courses and their batches (084_courses.sql). Fees are whole paise.
const batch=z.object({id:z.uuid(),version:z.number(),name:z.string(),taken:z.number(),details:z.object({starts_on:z.string().optional(),timing:z.string().optional(),seats:z.number().optional(),last_on:z.string().optional()})})
export const courseList=z.object({today:z.string(),courses:z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),fee:z.number().nullable(),
 details:z.object({mode:z.enum(['class','online','both']).optional(),length:z.string().optional(),who:z.string().optional(),about:z.string().optional(),link:z.string().optional(),application_fee:z.number().optional(),papers:z.array(z.string()).optional()}),batches:z.array(batch)}))})
export type Course=z.infer<typeof courseList>['courses'][number]
export type Batch=Course['batches'][number]
export const modes:[NonNullable<Course['details']['mode']>,string][]=[['class','In class'],['online','Online'],['both','In class or online']]
// One paper on each line. Undefined when there are too many, one is too long or one is there twice.
export function papersOf(text:string){
 const all=text.split('\n').map(x=>x.trim()).filter(Boolean)
 return all.length>15||all.some(x=>x.length>60)||new Set(all.map(x=>x.toLowerCase())).size<all.length?undefined:all
}
// No longer possible to join: the last date is over or, without one, it has begun.
export const closed=(b:Batch,today:string)=>{const last=b.details.last_on??b.details.starts_on;return !!last&&last<today}
