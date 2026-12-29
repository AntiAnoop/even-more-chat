import {z} from 'zod'
// Dine-in (126_dine_in.sql). Amounts are whole paise. Error codes besides the usual ones: TB004 not enough of a dish, TB005 the bill was made, TB006 the table is in use, TB007 an order still waits.
const line=z.object({name:z.string(),price:z.number(),quantity:z.number()})
const tableOrder=z.object({id:z.uuid(),version:z.number(),number:z.number(),state:z.enum(['new','cooking','ready']),minutes:z.number().nullable(),guest:z.boolean(),note:z.string(),created_at:z.string(),accepted_at:z.string().nullable(),lines:z.array(line)})
export type TableOrder=z.infer<typeof tableOrder>
export const tableBill=z.object({id:z.uuid(),version:z.number(),table:z.uuid().nullable(),table_name:z.string(),number:z.number().nullable(),state:z.enum(['open','billed','paid']),gst:z.number(),gst_number:z.string().nullable(),food:z.number(),tax_half:z.number(),total:z.number(),paid_how:z.enum(['cash','upi','card']).nullable(),opened_at:z.string(),billed_at:z.string().nullable(),paid_at:z.string().nullable(),orders:z.array(tableOrder)})
export type TableBill=z.infer<typeof tableBill>
const dineTable=z.object({id:z.uuid(),version:z.number(),name:z.string(),bill:tableBill.nullable()})
export type DineTable=z.infer<typeof dineTable>
export const floor=z.object({may_record:z.boolean(),gst:z.object({rate:z.number(),number:z.string().nullable(),version:z.number().nullable()}),tables:z.array(dineTable),today:z.object({bills:z.number(),total:z.number()}),paid:z.array(tableBill)})
export type Floor=z.infer<typeof floor>
// What a table needs now, the most urgent first.
export function tableNeeds(b:TableBill|null):[string,'good'|'warn'|undefined]{
 if(!b)return ['Free',undefined]
 if(b.state==='billed')return ['Waiting to pay','warn']
 if(b.orders.some(o=>o.state==='new'))return ['New order','warn']
 return b.orders.some(o=>o.state==='cooking')?['Being cooked','good']:['Food is ready','good']
}
// The same dish at the same price is one line on the bill.
export function billLines(b:TableBill){
 const all=new Map<string,z.infer<typeof line>>()
 for(const l of b.orders.flatMap(o=>o.lines)){const key=l.name+'|'+l.price,old=all.get(key);all.set(key,old?{...old,quantity:old.quantity+l.quantity}:{...l})}
 return [...all.values()]
}
export const goodGst=(text:string)=>/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(text.replace(/\s/g,'').toUpperCase())
// "12" makes tables 1 to 12.
export const tableNames=(count:number,taken:string[])=>Array.from({length:count},(_,i)=>String(i+1)).filter(n=>!taken.includes(n))
