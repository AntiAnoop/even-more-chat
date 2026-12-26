import {z} from 'zod'
import {dueRow} from './due.ts'
// The shared calendar (076_visits.sql). Error codes besides the usual ones: VS001 the time was just taken, VS002 the project still has planned visits, SC001 the section is hidden.
export const visitRow=z.object({id:z.uuid(),version:z.number(),lead_id:z.uuid(),lead_name:z.string(),project:z.uuid().nullable(),place:z.string(),map:z.string().nullable(),host:z.uuid(),mine:z.boolean(),
 // An address for owners and managers, otherwise a role word such as "agent" or "former member".
 host_name:z.string(),host_active:z.boolean(),starts:z.string(),ends:z.string(),note:z.string(),state:z.enum(['planned','done','missed','cancelled']),
 // A call has the lead's number, for those who may call.
 kind:z.enum(['visit','call','appointment']).default('visit'),phone:z.string().nullish(),
 // An appointment (100_appointments.sql): the host is a doctor or staff member of person.ts.
 service:z.string().nullish(),service_id:z.uuid().nullish(),fee:z.number().nullish(),again:z.boolean().default(false),
 // The day they should come back (101_come_back.sql).
 back_on:z.string().nullish(),
 // Instead of the map (122_before.sql).
 video:z.string().nullish(),
 // Its payment, and whether one can be asked for (103_care_money.sql).
 due:dueRow.nullish(),can_ask:z.boolean().default(false)})
export type Visit=z.infer<typeof visitRow>
export const visitList=z.object({time_zone:z.string(),visits:z.array(visitRow),waiting:z.array(visitRow)})
// days: Monday is 1. opens and closes: minutes after midnight, in quarters. minutes: how long one visit takes.
export const visitSetup=z.object({days:z.array(z.number()),opens:z.number(),closes:z.number(),minutes:z.number(),remind_hours:z.number(),time_zone:z.string(),usual_place:z.string().nullish(),map_link:z.string().nullish()})
export type VisitSetup=z.infer<typeof visitSetup>
export const visitHosts=z.array(z.object({id:z.uuid(),name:z.string(),mine:z.boolean()}))
export const visitSlots=z.array(z.string())
export const freeTimes=z.array(z.object({at:z.string(),host:z.uuid(),place:z.string().optional()}))
export const lengths=[15,30,45,60,90,120,180,240]
// id, word, and its own key for sayAs.
export const visitStates:[Visit['state'],string,string][]=[['planned','Planned','Planned visit state'],['done','Done','Done visit state'],['missed','Did not come','Missed visit state'],['cancelled','Cancelled','Cancelled visit state']]
// What an automation can start from.
export const visitEvents:[string,string,string][]=[['booked','Booked','Booked visit event'],['moved','Moved','Moved visit event'],['soon','Coming up soon','Soon visit event'],['done','Done','Done visit state'],['missed','Did not come','Missed visit state'],['cancelled','Cancelled','Cancelled visit state']]
// Only for appointments: the day the customer should come back.
export const backEvent:[string,string,string]=['back','Time to come back','Back visit event']
// Days are plain YYYY-MM-DD in the workspace's time zone, never the phone's.
export const dayIn=(zone:string,at:string|Date=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at))
export const addDays=(day:string,n:number)=>new Date(Date.parse(day+'T00:00:00Z')+n*864e5).toISOString().slice(0,10)
export const weekday=(day:string)=>new Date(day+'T00:00:00Z').getUTCDay()||7
export const timeIn=(zone:string,at:string,locale='en-IN')=>new Intl.DateTimeFormat(locale,{timeZone:zone,hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(at))
export const dayName=(day:string,locale='en-IN')=>new Intl.DateTimeFormat(locale,{timeZone:'UTC',weekday:'short',day:'numeric',month:'short'}).format(new Date(day+'T00:00:00Z'))
