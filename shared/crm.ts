import {say,when} from './say.ts'
import {z} from 'zod'
import type {SupabaseClient} from '@supabase/supabase-js'

export const kinds=['text','number','date','select','checkbox','link'] as const
export const shades=['grey','teal','blue','purple','amber','red','green'] as const
export type Shade=typeof shades[number]
export const outcomes=['open','won','lost'] as const
export const config=z.object({version:z.number(),
 stages:z.array(z.object({id:z.uuid(),name:z.string(),outcome:z.enum(outcomes),color:z.enum(shades).nullish().catch(null)})),
 fields:z.array(z.object({id:z.uuid(),label:z.string(),kind:z.enum(kinds),options:z.array(z.string())}))})
export type Config=z.infer<typeof config>
export type CustomField=Config['fields'][number]
export const loadConfig=async(client:SupabaseClient,workspace:string)=>config.parse((await client.rpc('crm_config',{workspace}).throwOnError()).data)

const at=z.string()
export const summary=z.array(z.object({id:z.uuid(),name:z.string(),stage:z.string(),version:z.number(),phone:z.string().nullable(),assigned:z.uuid().nullable(),tags:z.array(z.string()),next_due:at.nullable()}))
export const detail=z.object({id:z.uuid(),name:z.string(),stage:z.string(),version:z.number(),phone:z.string().nullable(),source:z.string().nullable(),assigned:z.uuid().nullable(),tags:z.array(z.string()),
 details:z.record(z.string(),z.union([z.string(),z.number(),z.boolean()])),
 tasks:z.array(z.object({id:z.uuid(),title:z.string(),due_at:at,done_at:at.nullable(),version:z.number()})),
 activity:z.array(z.object({id:z.uuid(),at,kind:z.string(),body:z.string(),mine:z.boolean().nullable()}))})
export type Detail=z.infer<typeof detail>
export const openTasks=z.array(z.object({id:z.uuid(),title:z.string(),due_at:at,version:z.number(),lead_id:z.uuid(),lead_name:z.string()}))

// Correlation only, never a credential. Reused when the same action is retried.
export const requestId=()=>'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g,()=>Math.floor(Math.random()*16).toString(16))
// Starting points only. Owners can rename, reorder and remove everything.
export const presets:Record<string,[string,typeof outcomes[number]][]>={
 Education:[['Inquiry','open'],['Counselling','open'],['Application','open'],['Registered','open'],['Admitted','won'],['Lost','lost']],
 'Real estate':[['Inquiry','open'],['Visit','open'],['Negotiation','open'],['Booked','won'],['Lost','lost']],
 Retail:[['Inquiry','open'],['Order','open'],['Shipped','open'],['Delivered','won'],['Lost','lost']],
 Services:[['Inquiry','open'],['Quote','open'],['Booked','open'],['Complete','won'],['Lost','lost']],
 Healthcare:[['Enquiry','open'],['Appointment requested','open'],['Appointment booked','open'],['Visited','won'],['Cancelled','lost']],
 General:[['New','open'],['Qualified','open'],['Won','won'],['Lost','lost']]}
const run:Shade[]=['blue','teal','purple','amber','grey']
export const starter=(name:string)=>{let n=0;return presets[name].map(([stage,outcome])=>({name:stage,outcome,color:outcome==='won'?'green' as const:outcome==='lost'?'red' as const:run[n++%run.length]}))}
// Indian numbers may be typed without a country code.
export function phone(raw:string){
 // Also as spreadsheets and ad exports write them: 9876543210.0, p:+91..., 0091...
 const digits=raw.trim().replace(/^p:/i,'').replace(/\.0+$/,'').replace(/[\s().\-\u200e\u202a-\u202e]/g,'').replace(/^00/,'+')
 if(!digits)return ''
 const national=/^\+?910+([1-9]\d{9})$/.exec(digits) // +91 (0) 98765 43210
 if(national)return '+91'+national[1]
 return /^[6-9]\d{9}$/.test(digits)?'+91'+digits:/^0[6-9]\d{9}$/.test(digits)?'+91'+digits.slice(1):/^91[6-9]\d{9}$/.test(digits)?'+'+digits:digits
}
export const validPhone=(value:string)=>!value||(value.startsWith('+91')?/^\+91[1-9]\d{9}$/:/^\+[1-9]\d{7,14}$/).test(value)
export const leadCount=(n:number)=>n===1?'1 lead':n+' leads'
// Today means in two hours, or the end of the day when it is late.
export function dueIn(days:number,now=new Date()){const d=new Date(now),late=!days&&d.getHours()>=21;d.setDate(d.getDate()+days);d.setHours(days?10:late?23:d.getHours()+2,late?59:0,0,0);return d}
export const late=(due:string)=>new Date(due).getTime()<Date.now()
export const dueText=(due:string)=>(late(due)?say('Overdue')+' · ':say('Due')+' ')+when(due,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})
