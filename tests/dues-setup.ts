import {randomUUID} from 'node:crypto'
import {demoDatabase,people} from '../server/demo.ts'

const {owner}=people
export type Row={id:string,version:number,state:string,paid:number,amount:number,entries:{id:string,undone:boolean}[]}
export const dot='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
export async function setup(){
 const d=await demoDatabase(),{db,call,workspace:w}=d
 const {version}=await call<{version:number}>(owner,'workspace_setup($1)',[w]);await call(owner,'save_sections($1,$2,$3)',[w,version,JSON.stringify([{key:'payments',shown:true}])])
 const {id:thread,lead_id:lead}=(await db.query<{id:string,lead_id:string}>("select id,lead_id from crm_fake.threads where tenant_id=$1 and lead_id=(select id from public.leads where name='Mira Example')",[w])).rows[0]
 await call(owner,"save_pay_setup($1,null,'Green Park Homes','greenpark@practice',true)",[w])
 const add=(who:string,id:string,amount=5000000,due='2027-01-05',title='Booking amount')=>call(who,'add_dues($1,$2,null,$3)',[w,lead,JSON.stringify([{id,title,amount,due_on:due}])])
 const pay=(who:string,due:string,amount:number,ref:string|null,o:{entry?:string,method?:string,extra?:boolean,day?:string}={})=>call(who,'record_payment($1,$2,$3,$4,$5,$6,$7,$8)',[w,o.entry??randomUUID(),due,amount,o.method??'upi',ref,o.day??'2026-01-05',o.extra??false])
 const rows=(who=owner)=>call<Row[]>(who,'lead_dues($1,$2)',[w,lead]),row=async(id:string)=>(await rows()).find(r=>r.id===id)!
 return {...d,w,lead,thread,add,pay,rows,row}
}
