import {z} from 'zod'
import type {CustomField} from './crm'
import {fill} from './say'
import {money,paiseOf} from './shop'
// The states of a flat: id, word, and its own key for sayAs, because some words are also example stage names.
export const unitStates:[string,string,string][]=[['open','Available','Available property state'],['hold','On hold','On hold property state'],['booked','Booked','Booked property state'],['sold','Sold','Sold property state']]
export const unitRow=z.object({id:z.uuid(),version:z.number(),tower:z.uuid(),name:z.string(),price:z.number().nullable(),type:z.string().nullable(),size:z.number().nullable(),facing:z.string().nullable(),floor:z.number().nullable(),state:z.string(),until:z.string().nullable(),lead_id:z.uuid().nullable(),lead_name:z.string().nullable()})
export type Unit=z.infer<typeof unitRow>
export const placed=unitRow.extend({project:z.string(),tower_name:z.string(),area:z.string().nullable()})
export type Placed=z.infer<typeof placed>
export const found=z.object({types:z.array(z.string()),units:z.array(placed)})
export const project=z.object({id:z.uuid(),version:z.number(),name:z.string(),area:z.string().nullable(),address:z.string().nullable(),map:z.string().nullable(),brochure:z.string().nullable(),prices:z.string().nullable(),
 towers:z.array(z.object({id:z.uuid(),version:z.number(),name:z.string()})),units:z.array(unitRow)})
export type Project=z.infer<typeof project>
export const projects=z.array(z.object({id:z.uuid(),name:z.string(),area:z.string().nullable(),available:z.number(),held:z.number(),booked:z.number(),sold:z.number(),from_price:z.number().nullable(),brochure:z.boolean()}))
export const past=z.array(z.object({id:z.uuid(),state:z.string(),at:z.string(),ended:z.string().nullable(),lead_name:z.string().nullable()}))
export const most=1e12
// "65 lakh", "65L", "1.2 cr" and everything paiseOf reads. Null is empty, undefined is not an amount.
export function priceOf(text:string){
 const m=/^\s*(?:₹|rs\.?|inr)?\s*(\d{1,4}(?:\.\d{1,5})?)\s*(l|lac|lacs|lakh|lakhs|लाख|c|cr|crore|crores|करोड़|करोड़)\.?\s*$/i.exec(text)
 const paise=m?Math.round(Number(m[1])*(/^(l|लाख)/i.test(m[2])?1e7:1e9)):paiseOf(text)
 return typeof paise==='number'&&paise>most?undefined:paise
}
// Short enough for a small box: ₹65 L, ₹1.25 Cr.
export const short=(paise:number)=>{
 const of=(by:number)=>(paise/by).toLocaleString('en-IN',{maximumFractionDigits:2})
 return paise>=1e9?fill('₹* Cr',of(1e9)):paise>=1e7?fill('₹* L',of(1e7)):money(paise)
}
// Floors from the top down, as a building stands. Plots have none and come as one row.
export function floorsOf(units:Unit[]){
 const rows=new Map<number|null,Unit[]>()
 for(const u of units)rows.set(u.floor,[...rows.get(u.floor)??[],u])
 return [...rows].sort(([a],[b])=>(b??-99)-(a??-99))
}
export const floorName=(floor:number)=>floor===0?'G':floor<0?'B'+-floor:String(floor)
// What a lead wants, read from the details the owner's team fills in.
export function wishOf(details:Record<string,unknown>,fields:CustomField[]){
 const of=(like:RegExp)=>{const f=fields.find(x=>like.test(x.label)&&details[x.id]!==undefined&&details[x.id]!=='');return f?String(details[f.id]):''}
 return {budget:of(/budget|बजट/i),type:of(/looking for|property type|flat type|bhk|configuration/i),area:of(/area|location|locality/i).slice(0,60)}
}
