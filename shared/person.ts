import {z} from 'zod'
// Doctors or staff with their timings, and services with their fees (099_people.sql). Fees are whole paise.
const hour=z.object({day:z.number(),opens:z.number(),closes:z.number(),place:z.string().optional()})
export type Hour=z.infer<typeof hour>
export const peopleList=z.object({today:z.string(),services:z.array(z.object({id:z.uuid(),name:z.string()})),people:z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),
 details:z.object({skill:z.string().optional(),languages:z.string().optional(),about:z.string().optional()}),hours:z.array(hour),away:z.array(z.object({first:z.string(),last:z.string()})),services:z.array(z.uuid()),
 // Planned appointments that no longer fit the timings or leave.
 clashes:z.number().default(0)}))})
export type Person=z.infer<typeof peopleList>['people'][number]
export const serviceList=z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),fee:z.number().nullable(),people:z.array(z.string()),details:z.object({minutes:z.number().default(30),again_fee:z.number().optional(),about:z.string().optional(),bring:z.string().optional()})}))
export type Service=z.infer<typeof serviceList>[number]
// The same timing on several days is one line on the screen.
export type Timing={days:number[],opens:number,closes:number,place:string}
export function timingsOf(hours:Hour[]):Timing[]{
 const all:Timing[]=[]
 for(const h of hours){const same=all.find(t=>t.opens===h.opens&&t.closes===h.closes&&t.place===(h.place??''));if(same)same.days.push(h.day);else all.push({days:[h.day],opens:h.opens,closes:h.closes,place:h.place??''})}
 return all
}
export const hoursOf=(all:Timing[]):Hour[]=>all.flatMap(t=>t.days.map(day=>({day,opens:t.opens,closes:t.closes,...t.place?{place:t.place}:{}})))
export const clash=(all:Timing[],t:Timing)=>all.some(x=>x.opens<t.closes&&x.closes>t.opens&&x.days.some(d=>t.days.includes(d)))
