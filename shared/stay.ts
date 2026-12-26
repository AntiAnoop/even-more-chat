import {z} from 'zod'
import {dueRow} from './due.ts'
// Rooms and stays (109_rooms.sql). Money is whole paise. The last night is the one before leaves.
export const season=z.object({name:z.string(),from:z.string(),to:z.string(),price:z.number()})
export const roomRow=z.object({id:z.uuid(),version:z.number(),name:z.string(),total:z.number(),guests:z.number(),price:z.number(),about:z.string().nullable(),seasons:z.array(season),free_today:z.number()})
export type Room=z.infer<typeof roomRow>
export const freeRooms=z.array(z.object({id:z.uuid(),name:z.string(),guests:z.number(),free:z.number(),price:z.number()}))
export const stay=z.object({id:z.uuid(),version:z.number(),number:z.number(),lead:z.uuid(),lead_name:z.string(),room:z.uuid().nullable(),title:z.string(),arrives:z.string(),leaves:z.string(),nights:z.number(),count:z.number(),guests:z.number(),total:z.number(),note:z.string().nullable(),state:z.enum(['hold','booked','arrived','left','cancelled']),held_until:z.string().nullable(),hold_over:z.boolean(),today:z.string(),dues:z.array(dueRow),can_ask:z.boolean()})
export type Stay=z.infer<typeof stay>
export const stayList=z.object({counts:z.record(z.string(),z.number()),stays:z.array(stay)})
export const stayStates:Record<Stay['state'],[string,'good'|'warn'|'bad'|undefined]>={hold:['Room held','warn'],booked:['Room booked','good'],arrived:['Guest is here','good'],left:['Guest left',undefined],cancelled:['Booking cancelled','bad']}
