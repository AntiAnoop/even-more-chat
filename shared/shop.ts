import {z} from 'zod'
// The states of an order, in the order they usually happen: id, word, and its own key for sayAs, because some words are also example stage names.
export const orderStates:[string,string,string][]=[['new','New','New order state'],['confirmed','Confirmed','Confirmed order state'],['packed','Packed','Packed order state'],['shipped','Shipped','Shipped order state'],['delivered','Delivered','Delivered order state'],['cancelled','Cancelled','Cancelled order state'],['returned','Returned','Returned order state']]
export const stateTone=(state:string)=>state==='cancelled'||state==='returned'?'bad' as const:state==='delivered'?'good' as const:'warn' as const
// What the button for each next state says.
export const moveWords:Record<string,string>={confirmed:'Confirm order',packed:'Mark as packed',shipped:'Mark as shipped',delivered:'Mark as delivered',cancelled:'Cancel order',returned:'Mark as returned'}
export const paidWords:[string,string][]=[['unpaid','Not paid yet'],['paid','Paid'],['cod','Cash on delivery']]
// Money is whole paise everywhere: ₹1,299 or ₹1,299.50.
export const money=(paise:number)=>'₹'+(paise/100).toLocaleString('en-IN',{minimumFractionDigits:paise%100?2:0,maximumFractionDigits:2})
// "1,299.50" and "₹1299" are accepted. Null is empty, undefined is not an amount. Counted without fractions, so nothing is rounded.
export function paiseOf(text:string){
 const clean=text.replace(/^\s*(₹|rs\.?|inr)/i,'').replace(/[,\s]/g,'')
 if(!clean)return null
 const m=/^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean)
 return m?Number(m[1])*100+Number((m[2]??'').padEnd(2,'0')):undefined
}
export const typed=(paise:number|null)=>paise===null?'':String(paise%100?(paise/100).toFixed(2):paise/100)
export const wholeOf=(text:string,most:number)=>{const clean=text.replace(/[,\s]/g,'');return !clean?null:/^\d{1,9}$/.test(clean)&&Number(clean)<=most?Number(clean):undefined}
export const goodSite=(url:string,most:number)=>!url||url.length<=most&&/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:\d{1,5})?([/?#][^\s<>"\\]*)?$/.test(url)

// One line of a file. What cannot be read is sent as it was written, so the server names the row.
export const productRow=(cells:string[],map:string[])=>Object.fromEntries(map.flatMap((to,i)=>{
 const v=cells[i]??'';if(!to)return []
 return [[to,to==='price'||to==='sale'?paiseOf(v)===undefined?v:paiseOf(v):to==='stock'?wholeOf(v,1e9)===undefined?v:wholeOf(v,1e9):to==='shown'?/^(yes|true|1|shown|हाँ|हां)$/i.test(v)?true:/^(no|false|0|hidden|नहीं)$/i.test(v)?false:v||null:v]]
}))

export const products=z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),code:z.string().nullable(),description:z.string(),price:z.number(),sale:z.number().nullable(),stock:z.number().nullable(),link:z.string().nullable(),shown:z.boolean(),photo:z.uuid().nullable()}))
export type Product=z.infer<typeof products>[number]
export const orders=z.array(z.object({id:z.uuid(),number:z.number(),lead_id:z.uuid(),lead_name:z.string(),state:z.string(),paid:z.string(),total:z.number(),items:z.string().nullable(),created_at:z.string()}))
export type OrderRow=z.infer<typeof orders>[number]
export const carts=z.array(z.object({id:z.uuid(),lead_id:z.uuid(),lead_name:z.string(),items:z.string(),total:z.number(),link:z.string().nullable(),at:z.string(),reminded:z.boolean()}))
export type Cart=z.infer<typeof carts>[number]
export const order=z.object({id:z.uuid(),number:z.number(),version:z.number(),lead_id:z.uuid(),lead_name:z.string(),state:z.string(),paid:z.string(),delivery:z.number(),discount:z.number(),subtotal:z.number(),total:z.number(),address:z.string(),note:z.string(),courier:z.string(),tracking:z.string().nullable(),external:z.string().nullable(),created_at:z.string(),moves:z.array(z.string()),
 lines:z.array(z.object({id:z.uuid(),product_id:z.uuid().nullable(),name:z.string(),code:z.string().nullable(),price:z.number(),quantity:z.number(),sum:z.number(),taken:z.boolean()})),
 events:z.array(z.object({id:z.uuid(),at:z.string(),kind:z.string(),detail:z.string().nullable(),by:z.string().nullable()}))})
export type Order=z.infer<typeof order>
export const quote=z.object({subtotal:z.number(),total:z.number(),lines:z.array(z.object({name:z.string(),price:z.number(),quantity:z.number(),sum:z.number()}))})
