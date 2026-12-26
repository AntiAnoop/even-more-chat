import {z} from 'zod'
// Wholesale (114_wholesale.sql): price by quantity, and companies with several contacts.
export const tier=z.object({from:z.number(),price:z.number()})
export type Tier=z.infer<typeof tier>
export const priceAt=(p:{price:number,sale:number|null,tiers?:Tier[]},quantity:number)=>{const usual=p.sale??p.price,step=(p.tiers??[]).filter(t=>t.from<=quantity).at(-1);return step?Math.min(usual,step.price):usual}
export const partWords={owner:'Owner of the company',buyer:'Buys the goods',accounts:'Handles payments',other:'Other contact'} as const
export type Part=keyof typeof partWords
export const dealer=z.object({id:z.uuid(),version:z.number(),name:z.string(),area:z.string().nullable(),note:z.string().nullable(),credit:z.number().nullable(),used:z.number(),hidden:z.number(),sold:z.number(),owes:z.number(),people:z.array(z.object({lead:z.uuid(),name:z.string(),phone:z.string().nullable(),part:z.enum(['owner','buyer','accounts','other'])}))})
export type Dealer=z.infer<typeof dealer>
