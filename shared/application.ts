import {z} from 'zod'
// Applications (085_applications.sql). Error codes besides the usual ones: AP001 the batch is full, AP002 a course still has applications, AP003 this student already applied, AP004 the parent has the number of the lead itself.
export const application=z.object({id:z.uuid(),version:z.number(),lead:z.uuid(),lead_name:z.string(),course:z.uuid(),course_name:z.string(),batch:z.uuid().nullable(),batch_name:z.string().nullable(),student:z.string(),parent:z.string().nullable(),parent_phone:z.string().nullable(),state:z.enum(['applied','documents','offered','enrolled','refused','withdrawn']),changed_at:z.string(),papers:z.array(z.object({name:z.string(),got:z.boolean()})).default([]),
 // What was asked, came and is left, and the fees the course page names (091_fees.sql).
 fees:z.object({asked:z.number(),paid:z.number(),left:z.number(),late:z.boolean(),apply:z.number().nullable(),course:z.number().nullable()}).nullish(),
 // The other person of the family, a lead of their own, and what goes to them (092_family.sql). partner_ok: they agreed to messages.
 partner:z.uuid().nullish(),partner_name:z.string().nullish(),partner_ok:z.boolean().default(false),papers_to_partner:z.boolean().default(false),fees_to_partner:z.boolean().default(false)})
export type Application=z.infer<typeof application>
export type State=Application['state']
export const applicationList=z.object({states:z.record(z.string(),z.number()),applications:z.array(application)})
// The last word is a key of its own, because some of these words are also example stage names.
export const states:[State,string,string,'good'|'warn'|'bad'][]=[['applied','Applied','Applied application state','warn'],['documents','Documents','Documents application state','warn'],['offered','Seat given','Seat given application state','good'],['enrolled','Enrolled','Enrolled application state','good'],['refused','Not accepted','Not accepted application state','bad'],['withdrawn','Withdrawn','Withdrawn application state','bad']]
// What an automation can start with.
export const applicationEvents:[string,string,string][]=[['papers','Papers still missing','Papers still missing'],...states.map(([id,label,key])=>[id,label,key] as [string,string,string])]
// 98765 43210 is an Indian number; anything else needs its country code. Null is empty, undefined is not a number.
export function phoneFrom(text:string){
 const t=text.replace(/[\s()-]/g,'');if(!t)return null
 const full=/^[6-9]\d{9}$/.test(t)?'+91'+t:t
 return /^\+[1-9]\d{7,14}$/.test(full)?full:undefined
}
