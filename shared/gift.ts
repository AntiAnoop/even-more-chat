import {z} from 'zod'

export const giftCard=z.object({id:z.uuid(),code:z.string(),amount:z.number(),left:z.number(),state:z.enum(['live','used','over','stopped']),for_name:z.string(),ends_on:z.string(),buyer:z.string().nullable(),uses:z.array(z.object({id:z.uuid(),amount:z.number(),note:z.string(),at:z.string(),undone:z.boolean()}))})
export type GiftCard=z.infer<typeof giftCard>
export const giftList=z.object({today:z.string(),may_use:z.boolean(),owed:z.number().nullable(),cards:z.array(giftCard)})
export const giftStates:Record<GiftCard['state'],[string,'good'|'warn'|'bad']>={live:['Can be used','good'],used:['Used up','warn'],over:['Date is over','bad'],stopped:['Gift card stopped','bad']}
export const giftCode=(code:string)=>code.replace(/(.{4})(?=.)/g,'$1-')
export const scheme=z.object({id:z.uuid(),version:z.number(),title:z.string(),target:z.number(),reward:z.string(),starts_on:z.string(),ends_on:z.string(),dealers:z.array(z.object({id:z.uuid(),name:z.string(),area:z.string().nullable(),sold:z.number(),given:z.boolean()}))})
export type Scheme=z.infer<typeof scheme>
export const schemeList=z.object({today:z.string(),schemes:z.array(scheme)})
