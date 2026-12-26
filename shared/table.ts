import {z} from 'zod'
import {orderStates} from './shop.ts'
// Restaurants (112_food.sql): tables by size and half hour, veg marks, and orders in the words of a kitchen.
export const tableKind=z.object({id:z.uuid(),version:z.number(),name:z.string(),seats:z.number(),total:z.number()})
export type TableKind=z.infer<typeof tableKind>
export const freeTables=z.array(z.object({id:z.uuid(),name:z.string(),seats:z.number(),free:z.number()}))
export const tableBooking=z.object({id:z.uuid(),version:z.number(),number:z.number(),lead:z.uuid(),lead_name:z.string(),phone:z.string().nullable(),kind:z.uuid().nullable(),title:z.string(),count:z.number(),guests:z.number(),day:z.string(),from_time:z.string(),till_time:z.string(),note:z.string().nullable(),state:z.enum(['planned','seated','done','missed','cancelled']),today:z.string()})
export type TableBooking=z.infer<typeof tableBooking>
export const tableList=z.object({counts:z.record(z.string(),z.number()),bookings:z.array(tableBooking)})
export const tableStates:Record<TableBooking['state'],[string,'good'|'warn'|'bad'|undefined]>={planned:['Table booked','warn'],seated:['At the table','good'],done:['Guests left',undefined],missed:['Guests did not come','bad'],cancelled:['Table cancelled','bad']}
// How many tables of this size a party needs.
export const tablesFor=(guests:number,seats:number)=>Math.ceil(guests/seats)
export const foodMarks:[string,string,'good'|'warn'|'bad'][]=[['veg','Veg','good'],['egg','With egg','warn'],['nonveg','Non-veg','bad']]
// What a state is called: word and its key for sayAs. pickup is unknown in rules, which are for both.
const kitchen=(pickup?:boolean):Record<string,string>=>({confirmed:'Accepted by the kitchen',packed:'Being cooked',shipped:pickup===undefined?'On the way or ready':pickup?'Ready to pick up':'Out for delivery',delivered:pickup===undefined?'Delivered or picked up':pickup?'Picked up by the guest':'Reached the guest'})
export function stateWord(state:string,food:boolean,pickup?:boolean):[string,string]{
 const own=food?kitchen(pickup)[state]:undefined,s=orderStates.find(x=>x[0]===state)
 return own?[own,own]:s?[s[1],s[2]]:[state,state]
}
export const kitchenMoves=(pickup:boolean):Record<string,string>=>({confirmed:'Accept order',packed:'Start cooking',shipped:pickup?'Ready to pick up':'Out for delivery',delivered:pickup?'Picked up by the guest':'Reached the guest'})
