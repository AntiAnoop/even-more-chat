import {z} from 'zod'

export const rewardSetup=z.object({on:z.boolean(),spend:z.number(),worth:z.number(),minimum:z.number(),friend:z.number(),version:z.number(),totals:z.object({given:z.number(),used:z.number()}).nullable()})
export type RewardSetup=z.infer<typeof rewardSetup>
const kinds=['earned','friend','returned','added','used'] as const
export const wallet=z.object({on:z.boolean(),points:z.number(),worth:z.number(),minimum:z.number(),friend:z.number(),code:z.string(),by:z.object({name:z.string().nullable(),done:z.boolean()}).nullable(),brought:z.number(),fresh:z.boolean(),
 entries:z.array(z.object({id:z.uuid(),kind:z.enum(kinds),points:z.number(),note:z.string(),at:z.string()}))})
export const pointWords:Record<typeof kinds[number],string>={earned:'For a payment',friend:'For a friend',returned:'Payment taken back or refunded',added:'Added by hand',used:'Used'}
