import {z} from 'zod'
// The desk of a day at a clinic or salon: numbers, who is late, who waits for a time (120_desk.sql).
export const waitRow=z.object({lead:z.uuid(),name:z.string(),service:z.uuid().nullable(),service_name:z.string().nullable(),person:z.uuid().nullable(),person_name:z.string().nullable(),first_day:z.string(),last_day:z.string(),note:z.string(),told_at:z.string().nullable()})
export type Wait=z.infer<typeof waitRow>
export const deskDay=z.object({today:z.string(),late:z.array(z.object({person:z.uuid(),minutes:z.number()})),queue:z.array(z.object({visit:z.uuid(),number:z.number(),called:z.boolean(),before:z.number()})),waits:z.array(waitRow),free:z.array(z.object({visit:z.uuid(),leads:z.array(z.uuid())}))})
export type Desk=z.infer<typeof deskDay>
