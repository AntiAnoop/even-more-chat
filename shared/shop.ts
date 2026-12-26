import {z} from 'zod'
import {dueRow} from './due.ts'
import {tier} from './trade.ts'
// The states of an order, in the order they usually happen: id, word, and its own key for sayAs, because some words are also example stage names.
export const orderStates:[string,string,string][]=[['new','New','New order state'],['confirmed','Confirmed','Confirmed order state'],['packed','Packed','Packed order state'],['shipped','Shipped','Shipped order state'],['delivered','Delivered','Delivered order state'],['cancelled','Cancelled','Cancelled order state'],['returned','Returned','Returned order state']]
export const stateTone=(state:string)=>state==='cancelled'||state==='returned'?'bad' as const:state==='delivered'?'good' as const:'warn' as const
// What the button for each next state says.
export const moveWords:Record<string,string>={confirmed:'Confirm order',packed:'Mark as packed',shipped:'Mark as shipped',delivered:'Mark as delivered',cancelled:'Cancel order',returned:'Mark as returned'}
export const paidWords:[string,string][]=[['unpaid','Not paid yet'],['paid','Paid'],['cod','Cash on delivery']]
// Money is whole paise everywhere: ₹1,299 or ₹1,299.50.
export const money=(paise:number)=>'₹'+(paise/100).toLocaleString('en-IN',{minimumFractionDigits:paise%100?2:0,maximumFractionDigits:2})
// Takes out spaces and commas. Undefined when the commas are in odd places: 12,50 may mean 12.50 or 1250. 1,20,000 and 120,000 are both fine.
const grouped=(text:string)=>{const t=text.replace(/\s/g,''),whole=t.split('.')[0];return !t.includes(',')||/^(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})$/.test(whole)&&!t.slice(whole.length).includes(',')?t.replace(/,/g,''):undefined}
// "1,299.50", "₹1299", "Rs. 1,299" and "1,299/-" are accepted. Null is empty, undefined is not an amount. Counted without fractions, so nothing is rounded.
export function paiseOf(text:string){
 const clean=grouped(text.replace(/^\s*(₹|rs\.?|inr)/i,'').replace(/\/[-–=]\s*$/,''))
 if(clean==='')return null
 if(!clean)return undefined
 const m=/^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean)
 return m?Number(m[1])*100+Number((m[2]??'').padEnd(2,'0')):undefined
}
export const typed=(paise:number|null)=>paise===null?'':String(paise%100?(paise/100).toFixed(2):paise/100)
export const wholeOf=(text:string,most:number)=>{const clean=grouped(text);return clean===''?null:!clean?undefined:/^\d{1,9}$/.test(clean)&&Number(clean)<=most?Number(clean):undefined}
export const goodSite=(url:string,most:number)=>!url||url.length<=most&&/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:\d{1,5})?([/?#][^\s<>"\\]*)?$/.test(url)

// One line of a file. What cannot be read is sent as it was written, so the server names the row.
export const productRow=(cells:string[],map:string[])=>sold(Object.fromEntries(map.flatMap((to,i)=>{
 const v=cells[i]??'';if(!to)return []
 return [[to,to==='price'||to==='sale'?paiseOf(v)===undefined?v:paiseOf(v):to==='stock'?wholeOf(v,1e9)===undefined?v:wholeOf(v,1e9):to==='shown'?/^(yes|true|1|shown|हाँ|हां)$/i.test(v)?true:/^(no|false|0|hidden|नहीं)$/i.test(v)?false:v||null:v]]
})))
// The same price twice, as in files with an MRP for everything, is no sale.
const sold=(row:Record<string,unknown>)=>typeof row.sale==='number'&&row.sale===row.price?{...row,sale:null}:row
// What each column holds, from its heading. The price printed on the pack (MRP) is the price, and what customers really pay the sale price.
export function guessColumns(headers:string[]){
 const amount=(h:string)=>/cost|purchase|buying|wholesale|delivery|shipping|percent|%|(gst|tax) rate|qty|quantity|stock|date/.test(h)?0:/\bmrp\b|m\.r\.p|(list|regular|original|full|old) price|compare/.test(h)?1:/sell/.test(h)?3:/\b(sale|offer|discounted|(discount|special|deal) price)\b/.test(h)?4:/price|rate\b/.test(h)?2:0
 const heads=headers.map(h=>h.toLowerCase().trim().replace(/[_-]+/g,' ')),ranked=heads.map((h,i)=>({i,rank:amount(h)})).filter(x=>x.rank).sort((a,b)=>a.rank-b.rank||a.i-b.i),price=ranked[0],sale=ranked.at(-1)
 const used=new Set<string>()
 return heads.map((h,i)=>{
   const t=i===price?.i?'price':sale&&sale.rank>price!.rank&&i===sale.i?'sale':amount(h)?'':/^((product|item) )?(code|sku)$|^sku (code|id)$/.test(h)?'code':/^((product|item)( name| title)?|name|title)$/.test(h)?'name':/stock|quantity|\bqty\b|inventory/.test(h)?'stock':/desc/.test(h)?'description':/link|url/.test(h)&&!/image|photo|picture/.test(h)?'link':/^(shown|visible|active)$/.test(h)?'shown':''
   if(!t||used.has(t))return '';used.add(t);return t
 })
}

export const products=z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),code:z.string().nullable(),description:z.string(),price:z.number(),sale:z.number().nullable(),stock:z.number().nullable(),link:z.string().nullable(),shown:z.boolean(),photo:z.uuid().nullable(),
 // How many sizes and colours it has. One of them has a size, a colour or both (093_choices.sql).
 food:z.string().nullish(),pack:z.string().nullish(),minimum:z.number().nullish(),tiers:z.array(tier).default([]),choices:z.number().default(0),size:z.string().nullish(),colour:z.string().nullish()}))
export type Product=z.infer<typeof products>[number]
export type Choice={id?:string,version?:number,size:string|null,colour:string|null,stock:string,price:string,code:string}
export const mostChoices=60
// "S, M, L" as a list, each once.
export const listed=(text:string)=>text.split(/[,\n]/).map(t=>t.trim()).filter((t,i,all)=>t&&all.findIndex(o=>o.toLowerCase()===t.toLowerCase())===i)
// Every size in every colour. What is there already keeps its stock, price and code. Undefined when the list there has sizes or colours and this one has not, or the other way round.
export function combine(rows:Choice[],sizes:string[],colours:string[]):Choice[]|undefined{
 const made=(colours.length?colours:[null]).flatMap(colour=>(sizes.length?sizes:[null]).map(size=>({size,colour}))).filter(c=>c.size||c.colour)
 if(rows.length&&made.some(c=>!c.size!==!rows[0].size||!c.colour!==!rows[0].colour))return undefined
 const key=(c:{size:string|null,colour:string|null})=>JSON.stringify([c.size?.toLowerCase(),c.colour?.toLowerCase()]),there=new Set(rows.map(key))
 return [...rows,...made.filter(c=>!there.has(key(c))).map(c=>({...c,stock:'',price:'',code:''}))]
}
export const orders=z.array(z.object({id:z.uuid(),number:z.number(),lead_id:z.uuid(),lead_name:z.string(),state:z.string(),paid:z.string(),total:z.number(),items:z.string().nullable(),created_at:z.string(),pickup:z.boolean().optional()}))
export type OrderRow=z.infer<typeof orders>[number]
export const carts=z.array(z.object({id:z.uuid(),lead_id:z.uuid(),lead_name:z.string(),items:z.string(),total:z.number(),link:z.string().nullable(),at:z.string(),reminded:z.boolean()}))
export type Cart=z.infer<typeof carts>[number]
// Returns (097_returns.sql). by_hand: the money was not recorded in Payments, so somebody writes down that it was sent back.
export const returned=z.object({id:z.uuid(),version:z.number(),kind:z.enum(['refund','exchange']),reason:z.string(),note:z.string(),state:z.enum(['asked','approved','picked','received','done','refused','closed']),pickup_on:z.string().nullable(),refund:z.number(),refund_by:z.string().nullable(),method:z.string().nullable(),reference:z.string().nullable(),
 created_at:z.string(),most:z.number(),suggest:z.number(),by_hand:z.boolean(),boss:z.boolean(),today:z.string(),lines:z.array(z.object({name:z.string(),quantity:z.number(),swap:z.string().nullable()}))})
export type Returned=z.infer<typeof returned>
export const openReturns=z.array(z.object({id:z.uuid(),order:z.uuid(),number:z.number(),lead_name:z.string(),kind:z.string(),state:z.string(),items:z.string().nullable(),refund:z.number(),refund_by:z.string().nullable(),late:z.boolean().nullable()}))
export const returnReasons:[string,string][]=[['size','Wrong size or fit'],['damaged','Damaged'],['wrong','Wrong item sent'],['quality','Not as expected'],['mind','Changed their mind'],['other','Another reason']]
// What an automation can start from, and what the history says.
export const returnSteps:[string,string][]=[['return_asked','Return asked'],['return_approved','Return approved'],['return_picked','Return picked up'],['return_received','Return received'],['return_refunded','Return refunded'],['return_exchanged','Return exchanged'],['return_refused','Return refused']]
export const returnWord=(r:{kind:string,state:string})=>r.state==='closed'?'Return closed':returnSteps.find(s=>s[0]==='return_'+(r.state==='done'?r.kind==='refund'?'refunded':'exchanged':r.state))![1]
export const order=z.object({id:z.uuid(),number:z.number(),version:z.number(),lead_id:z.uuid(),lead_name:z.string(),state:z.string(),paid:z.string(),delivery:z.number(),discount:z.number(),coupon:z.string().nullish(),due:dueRow.nullish(),can_ask:z.boolean().default(false),subtotal:z.number(),total:z.number(),address:z.string(),pickup:z.boolean().default(false),note:z.string(),courier:z.string(),tracking:z.string().nullable(),external:z.string().nullable(),created_at:z.string(),moves:z.array(z.string()),
 lines:z.array(z.object({id:z.uuid(),product_id:z.uuid().nullable(),name:z.string(),code:z.string().nullable(),price:z.number(),quantity:z.number(),sum:z.number(),taken:z.boolean(),sent:z.number().default(0),back:z.number().default(0)})),
 parts:z.array(z.object({id:z.uuid(),n:z.number(),goods:z.string(),carrier:z.string().nullable(),reference:z.string().nullable(),left_on:z.string(),undone:z.boolean()})).default([]),returns:z.array(returned).default([]),can_return:z.boolean().default(false),
 events:z.array(z.object({id:z.uuid(),at:z.string(),kind:z.string(),detail:z.string().nullable(),by:z.string().nullable()}))})
export type Order=z.infer<typeof order>
export const quote=z.object({credit:z.object({limit:z.number(),used:z.number().nullable(),over:z.boolean()}).nullish(),subtotal:z.number(),total:z.number(),discount:z.number().default(0),coupon_problem:z.string().nullish(),minimum:z.number().nullish(),lines:z.array(z.object({name:z.string(),price:z.number(),quantity:z.number(),sum:z.number()}))})
