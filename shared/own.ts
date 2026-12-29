import {z} from 'zod'
import {kinds} from './crm.ts'
import type {IconName} from './icons'
import {icons} from './icons.ts'
// Sections a company builds itself (082_own_sections.sql). Error codes besides the usual ones: CS001 the name is taken, CS002 there are entries in it, SC001 it is hidden.
export const ownKinds=['text','number','money','date','select','checkbox','link'] as const
export type OwnKind=typeof ownKinds[number]
export const ownField=z.object({id:z.uuid(),label:z.string(),kind:z.enum(ownKinds),options:z.array(z.string())})
export type OwnField=z.infer<typeof ownField>
const ownStep=z.object({id:z.uuid(),name:z.string(),done:z.boolean()})
export type OwnStep=z.infer<typeof ownStep>
export const ownSection=z.object({id:z.uuid(),name:z.string(),icon:z.string(),fields:z.array(ownField),steps:z.array(ownStep),private:z.boolean(),shown:z.boolean(),version:z.number()})
export type OwnSection=z.infer<typeof ownSection>
export type Values=Record<string,string|number|boolean>
export const ownRecord=z.object({id:z.uuid(),section:z.uuid(),title:z.string(),step:z.uuid().nullable(),details:z.record(z.string(),z.union([z.string(),z.number(),z.boolean()])),lead:z.uuid().nullable(),lead_name:z.string().nullable(),version:z.number(),changed_at:z.string()})
export type OwnRecord=z.infer<typeof ownRecord>
export const ownList=z.object({total:z.number(),steps:z.record(z.string(),z.number()),records:z.array(ownRecord)})
export const ownIcons=['note','tag','tasks','clock','person','home','shop','bag','phone','lock','picture','send'] as const satisfies IconName[]
export const iconOf=(name:string):IconName=>Object.hasOwn(icons,name)?name as IconName:'note'
// Its place in the menu. The same prefix can never be a page of the app.
export const ownPage=(id:string)=>'own:'+id
export const leadKinds:readonly string[]=kinds
export type Start={name:string,icon:typeof ownIcons[number],private?:boolean,ends?:number,fields:[string,OwnKind,string[]?][],steps:string[]}
// A copy of an example in the owner's language. The last step finishes the work, or the last few when `ends` says so.
export const madeFrom=(s:Start,id:()=>string,say:(text:string)=>string)=>({name:say(s.name),icon:s.icon as string,private:!!s.private,fields:s.fields.map(([label,kind,options])=>({id:id(),label:say(label),kind,options:(options??[]).map(o=>say(o))})),steps:s.steps.map((name,i)=>({id:id(),name:say(name),done:i>=s.steps.length-(s.ends??1)}))})
// Starting points in plain words. The owner gets a copy and changes it freely.
export const starts:Start[]=[
 {name:'Service requests',icon:'tasks',fields:[['What is wrong?','text'],['Address','text'],['Visit date','date'],['Charge','money']],steps:['New','Planned','In progress','Finished']},
 {name:'Complaints',icon:'note',fields:[['What happened?','text'],['How urgent?','select',['Normal','Urgent']],['Answer by','date']],steps:['New','Checking','Solved']},
 {name:'Quotes',icon:'tag',fields:[['Amount','money'],['Valid until','date'],['Link to the quote','link']],steps:['Preparing','Sent','Accepted']},
 {name:'Documents to collect',icon:'picture',fields:[['Which document?','text'],['Needed by','date'],['Checked','checkbox']],steps:['Needed','Received','Checked and kept']}]
