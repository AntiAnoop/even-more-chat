import {z} from 'zod'
export const stages=['New','Contacted','Qualified','Closed'] as const
export const command=z.strictObject({id:z.uuid(),contact:z.number().int().positive(),version:z.number().int().nonnegative(),kind:z.enum(['reply','note','stage','stop']),value:z.string().trim().min(1).max(500)})
export type Command=z.infer<typeof command>
export const inbox=z.array(z.object({id:z.number(),name:z.string(),stage:z.enum(stages),blocked:z.boolean(),version:z.number(),events:z.array(z.object({kind:z.string(),value:z.string()}))}))
export type Inbox=z.infer<typeof inbox>
export function fakeProvider(body:string){
 return body==='/timeout'?'Unknown · held':body==='/reject'?'Rejected':'Accepted · simulated'
}
