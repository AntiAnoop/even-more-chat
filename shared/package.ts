import {z} from 'zod'
// Packages (108_packages.sql). Money is whole paise; no price means the customer asks.
export const packageRow=z.object({id:z.uuid(),version:z.number(),name:z.string(),place:z.string().nullable(),price:z.number().nullable(),per:z.enum(['person','group']),days:z.number().nullable(),included:z.string().nullable(),excluded:z.string().nullable(),day_plan:z.array(z.string())})
export type Package=z.infer<typeof packageRow>
export const packageList=z.array(packageRow)
