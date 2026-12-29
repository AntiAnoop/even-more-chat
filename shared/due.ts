import {z} from 'zod'
// Payments (078_dues.sql). Amounts are whole paise. Error codes besides the usual ones: PY001 bank reference already used, PY002 more than what is left or was paid, PY003 money is already recorded, SC001 the section is hidden.
export const dueRow=z.object({id:z.uuid(),version:z.number(),lead_id:z.uuid(),lead_name:z.string(),kind:z.enum(['collect','refund']),of_due:z.uuid().nullable(),deal:z.uuid().nullable(),
 // The order it pays for (095_order_payments.sql). Its amount is always the total of the order.
 order:z.uuid().nullish(),for:z.string().nullable(),title:z.string(),amount:z.number(),paid:z.number(),refunds:z.number(),
 due_on:z.string(),state:z.enum(['pending','part','overdue','paid','cancelled']),code:z.string().nullable(),sent_at:z.string().nullable(),claimed:z.boolean(),
 // The customer was sent an UPI ID the company has changed since.
 old_id:z.boolean()})
export type Due=z.infer<typeof dueRow>
export const leadDues=z.array(dueRow.extend({entries:z.array(z.object({id:z.uuid(),amount:z.number(),method:z.string(),reference:z.string().nullable(),received_on:z.string(),undone:z.boolean()}))}))
export type LeadDue=z.infer<typeof leadDues>[number]
export const dueList=z.object({dues:z.array(dueRow),sums:z.object({open:z.number(),overdue:z.number(),received:z.number(),refunds:z.number(),claimed:z.number()})})
export const paySetup=z.object({payee:z.string().nullable(),vpa:z.string().nullable(),enabled:z.boolean(),version:z.number().nullable(),today:z.string(),may_record:z.boolean()})
export type PaySetup=z.infer<typeof paySetup>
export const askFor=z.object({id:z.uuid(),code:z.string(),amount:z.number(),payee:z.string(),vpa:z.string(),title:z.string(),due_on:z.string()})
export type Ask=z.infer<typeof askFor>
// id, word, and its own key for sayAs.
export const dueStates:[Due['state'],string,string][]=[['pending','Not paid yet','Pending payment state'],['part','Part paid','Part payment state'],['overdue','Overdue','Overdue payment state'],['paid','Paid','Paid payment state'],['cancelled','Cancelled','Cancelled payment state']]
export const methods:[string,string][]=[['upi','UPI'],['bank','Bank transfer'],['cash','Cash'],['cheque','Cheque'],['card','Card']]
// The text inside the QR code, as the UPI linking rules write it.
// A long name is cut: a Hindi letter takes nine signs here, and the QR code has room for 287.
const brief=(name:string)=>{let out='';for(const c of name){if(encodeURIComponent(out+c).length>130)break;out+=c}return encodeURIComponent(out.trim())}
// What an automation can start from: id, words, and the key for Hindi.
export const paymentEvents:[string,string,string][]=[['soon','3 days before','Soon payment event'],['today','On the due date','Today payment event'],['overdue','The day after','Overdue payment event'],['received','Money recorded','Received payment event'],['refunded','Refund sent','Refund sent']]
export const upiLink=(a:Pick<Ask,'vpa'|'payee'|'amount'|'code'>)=>`upi://pay?pa=${a.vpa}&pn=${brief(a.payee)}&am=${(a.amount/100).toFixed(2)}&cu=INR&tn=${a.code}`
// A plan by share of the price. The last row takes what rounding leaves over, so the rows always add up.
export const stages:[string,number][]=[['Booking amount',10],['Agreement',10],['Foundation done',20],['Structure done',30],['Finishing done',20],['Possession',10]]
// The same day in later months, or the last day of a shorter month.
export const inMonths=(day:string,n:number)=>{const [y,m,d]=day.split('-').map(Number),last=new Date(Date.UTC(y,m-1+n+1,0));return new Date(Date.UTC(last.getUTCFullYear(),last.getUTCMonth(),Math.min(d,last.getUTCDate()))).toISOString().slice(0,10)}
export const shares=(total:number,percents:number[])=>{const rows=percents.map(p=>Math.round(total*p/1e4)*100);if(rows.length)rows[rows.length-1]=total-rows.slice(0,-1).reduce((a,b)=>a+b,0);return rows}
