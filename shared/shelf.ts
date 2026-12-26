import {z} from 'zod'
// What public.shelf answers (123_catalogue.sql).
const collection=z.object({id:z.uuid(),version:z.number(),name:z.string(),products:z.array(z.uuid())})
export const shelfOf=z.object({extras:z.record(z.string(),z.object({version:z.number(),list:z.array(z.object({name:z.string(),price:z.number()}))})),sold_out:z.array(z.uuid()),collections:z.array(collection),asks:z.array(z.object({lead:z.uuid(),name:z.string(),product:z.uuid(),product_name:z.string(),ready:z.boolean(),told_at:z.string().nullable()}))})
export type Shelf=z.infer<typeof shelfOf>
export type Collection=z.infer<typeof collection>
