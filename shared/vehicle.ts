import {z} from 'zod'
import {line} from './quote.ts'
// Vehicles, test drives and services (111_vehicles.sql). Money is whole paise; the on-road price is the sum of its parts.
export const vehicle=z.object({id:z.uuid(),version:z.number(),name:z.string(),variant:z.string().nullable(),colours:z.string().nullable(),about:z.string().nullable(),parts:z.array(line),test_cars:z.number()})
export type Vehicle=z.infer<typeof vehicle>
export const vehicleList=z.array(vehicle)
export const nameOf=(v:Vehicle)=>[v.name,v.variant].filter(Boolean).join(' ')
export const drive=z.object({id:z.uuid(),version:z.number(),number:z.number(),lead:z.uuid(),lead_name:z.string(),phone:z.string().nullable(),kind:z.enum(['drive','service']),vehicle:z.uuid().nullable(),title:z.string(),worker:z.uuid().nullable(),mine:z.boolean(),worker_name:z.string().nullable(),worker_ok:z.boolean(),day:z.string(),from_time:z.string(),till_time:z.string(),pickup:z.boolean(),address:z.string().nullable(),note:z.string().nullable(),state:z.enum(['planned','done','missed','cancelled']),today:z.string()})
export type Drive=z.infer<typeof drive>
export const driveList=z.object({counts:z.record(z.string(),z.number()),drives:z.array(drive)})
export const taken=z.array(z.object({from:z.string(),till:z.string(),car:z.boolean(),worker:z.uuid().nullable()}))
export const driveStates:Record<Drive['state'],[string,'good'|'warn'|'bad'|undefined]>={planned:['Time fixed','warn'],done:['Completed','good'],missed:['Customer did not come','bad'],cancelled:['Time cancelled','bad']}
export const minutesOf=(t:string)=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
export const clockOf=(n:number)=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
// Is this start free? The same rule as the database: the fullest half hour decides for the car.
export function freeAt(start:number,length:number,busy:z.infer<typeof taken>,cars:number|null,worker:string){
 const over=busy.filter(b=>minutesOf(b.from)<start+length&&minutesOf(b.till)>start)
 if(worker&&over.some(b=>b.worker===worker))return false
 if(cars!==null)for(let at=start;at<start+length;at+=30)if(over.filter(b=>b.car&&minutesOf(b.from)<=at&&minutesOf(b.till)>at).length>=cars)return false
 return true
}
