import {z} from 'zod'
// Bookings of trips and events (110_bookings.sql). A hold ends by itself.
export const booking=z.object({id:z.uuid(),version:z.number(),number:z.number(),lead:z.uuid(),lead_name:z.string(),title:z.string(),place:z.string().nullable(),first_day:z.string(),last_day:z.string(),people:z.number().nullable(),note:z.string().nullable(),state:z.enum(['hold','booked','running','done','cancelled']),held_until:z.string().nullable(),hold_over:z.boolean(),today:z.string(),quote:z.uuid().nullable(),quote_number:z.number().nullable()})
export type Booking=z.infer<typeof booking>
export const bookingList=z.object({per_day:z.number().nullable(),today:z.string(),counts:z.record(z.string(),z.number()),bookings:z.array(booking)})
export const monthDays=z.object({per_day:z.number().nullable(),today:z.string(),days:z.array(z.object({day:z.string(),booked:z.number(),held:z.number()}))})
export const bookingStates:Record<Booking['state'],[string,'good'|'warn'|'bad'|undefined]>={hold:['Date on hold','warn'],booked:['Date booked','good'],running:['Going on now','good'],done:['Completed booking',undefined],cancelled:['Booking cancelled','bad']}
