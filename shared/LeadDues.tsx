import React,{useRef,useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import DueLine,{DayField,DueForm,MoneyField,refusal,type Scope} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {goodDate} from './deal'
import {inMonths,leadDues,paySetup,shares,stages} from './due'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {priceOf} from './property'
import {fill,say} from './say'
import {money} from './shop'
import {addDays} from './visit'
import {Body,Card,Field,Heading,Muted,Notice,Row,Tap} from './ui'

const bookings=z.array(z.object({id:z.uuid(),title:z.string(),kind:z.string().default('deal'),state:z.string()}))
export function useLeadDues(client:SupabaseClient,workspace:string,lead:string){
 return useLoad(async()=>{
   const [setup,rows,deals]=await Promise.all([client.rpc('pay_setup',{workspace}).throwOnError(),client.rpc('lead_dues',{workspace,lead}).throwOnError(),client.rpc('lead_deals',{workspace,lead}).throwOnError()])
   return {setup:paySetup.parse(setup.data),dues:leadDues.parse(rows.data),bookings:bookings.parse(deals.data).filter(d=>d.kind==='booking'&&d.state!=='lost')}
 },workspace+lead,true)
}
// What one person owes, paid and gets back.
export default function LeadDues({client,workspace,lead,role,denied,changed}:Scope & {lead:string,role:string,changed:()=>void}){
 const {on}=useLayout(),used=on('payments'),list=useLeadDues(client,workspace,lead),[adding,add]=useState<''|'one'|'plan'>('')
 const refresh=()=>{add('');list.reload();changed()},writer=role!=='analyst',data=list.data
 if(list.failed)return used?<Card><Heading>Payments</Heading><Notice>Could not load payments.</Notice><Row><Tap label="Try again" hint="Load payments again" press={list.reload}/></Row></Card>:null
 if(!data||!used&&!data.dues.length)return null
 const owed=data.dues.filter(d=>d.kind==='collect'&&d.state!=='cancelled').reduce((n,d)=>n+Math.max(0,d.amount-d.paid),0)
 return <><Card><Row between><Heading>Payments</Heading>{owed>0&&<Muted raw>{fill('* left to pay',money(owed))}</Muted>}</Row>
 {!data.dues.length&&!adding&&<Muted>Nothing to pay yet.</Muted>}
 {writer&&used&&(adding?<New {...{client,workspace,denied,lead}} plan={adding==='plan'} today={data.setup.today} bookings={data.bookings} close={()=>add('')} done={refresh}/>:<Row><Tap label="Add a payment" press={()=>add('one')}/><Tap label="Payment plan" press={()=>add('plan')}/></Row>)}</Card>
 {data.dues.map(d=><DueLine key={d.id+':'+d.version+':'+d.paid+':'+d.refunds} {...{client,workspace,denied}} item={d} today={data.setup.today} writer={writer} recorder={data.setup.may_record} boss={role==='owner'||role==='manager'} changed={refresh}/>)}</>
}
type Stage={id:string,title:string,percent:string,day:string}
export function New({client,workspace,denied,lead,plan,today,bookings,close,done}:Scope & {lead:string,plan:boolean,today:string,bookings:{id:string,title:string}[],close:()=>void,done:()=>void}){
 const {busy,problem,act,warn}=useAction(denied),[deal,link]=useState(bookings.length===1?bookings[0].id:''),one=useRef(requestId())
 const [price,type]=useState(''),[rows,set]=useState<Stage[]>(()=>stages.map(([title,percent],i)=>({id:requestId(),title:say(title),percent:String(percent),day:addDays(today,i*90)})))
 // Monthly parts are all the same, so nobody has to work out percentages.
 const [equal,even]=useState(false),monthly=(n:number)=>{even(true);set(Array.from({length:n},(_,i)=>({id:requestId(),title:fill('Part * of *',String(i+1),String(n)),percent:'',day:inMonths(today,i)})))}
 useUnsaved(plan&&!!price)
 const total=priceOf(price),percents=equal?rows.map(()=>100/rows.length):rows.map(r=>/^\d{1,3}(\.\d{1,2})?$/.test(r.percent)?Number(r.percent):NaN),sum=Math.round(percents.reduce((a,b)=>a+b,0)*100)/100,parts=total&&sum===100?shares(total,percents):[]
 const send=async(list:{id:string,title:unknown,amount:unknown,due_on:unknown}[])=>{
   let why='';const ok=await act(async()=>{try{await client.rpc('add_dues',{workspace,lead,deal:deal||null,plan:list}).throwOnError()}catch(error){why=refusal(error);throw error}})
   if(ok)done();else if(why)warn(why)
   return ok
 }
 const put=(id:string,part:Partial<Stage>)=>set(all=>all.map(r=>r.id===id?{...r,...part}:r))
 return <>{!!problem&&<Notice>{problem}</Notice>}
 {!!bookings.length&&<><Muted>For which booking?</Muted><Row>{bookings.map(b=><Tap key={b.id} raw label={b.title} selected={deal===b.id} disabled={busy} press={()=>link(deal===b.id?'':b.id)}/>)}</Row></>}
 {!plan?<DueForm day={today} busy={busy} close={close} save={v=>send([{id:one.current,title:v.title,amount:v.amount,due_on:v.due_on}])}/>:<>
 <Muted>Split the full price into stages. Change the names, shares and dates as you like.</Muted>
 <Row>{[3,6,12].map(n=><Tap key={n} label={fill('* monthly parts',String(n))} selected={equal&&rows.length===n} disabled={busy} press={()=>monthly(n)}/>)}</Row><MoneyField label="Full price" text={price} type={type} busy={busy}/>
 {rows.map((r,i)=><Card key={r.id}><Field label={fill('Stage *',String(i+1))} maxLength={80} editable={!busy} value={r.title} onChangeText={title=>put(r.id,{title})}/>{!equal&&<Field label={fill('Share of stage * in %',String(i+1))} keyboardType="decimal-pad" maxLength={6} editable={!busy} value={r.percent} onChangeText={percent=>put(r.id,{percent})}/>}
 {!!parts[i]&&<Body strong raw>{money(parts[i])}</Body>}<DayField label={fill('Due date of stage *',String(i+1))} text={r.day} type={day=>put(r.id,{day})} busy={busy}/>{rows.length>1&&<Row><Tap label="Remove stage" hint={fill('Remove stage *',String(i+1))} tone="quiet" disabled={busy} press={()=>set(all=>all.filter(x=>x.id!==r.id))}/></Row>}</Card>)}
 {rows.length<24&&<Row><Tap label="Add a stage" disabled={busy} press={()=>set(all=>[...all,{id:requestId(),title:'',percent:'',day:addDays(goodDate(all.at(-1)!.day)?all.at(-1)!.day:today,90)}])}/></Row>}
 {equal?<Muted>Every part is the same. The last one takes what rounding leaves over.</Muted>:sum===100?<Muted>The shares add up to 100%.</Muted>:<Notice tone="warn">{Number.isNaN(sum)?'Write a share for every stage.':fill('The shares add up to *%. They must make 100%.',String(sum))}</Notice>}
 <Row><Tap label="Save plan" tone="primary" disabled={busy||!parts.length||parts.some(p=>p<100)||rows.some(r=>!r.title.trim()||!goodDate(r.day))} press={()=>void send(rows.map((r,i)=>({id:r.id,title:r.title.trim(),amount:parts[i],due_on:r.day})))}/><Tap label="Close" disabled={busy} press={close}/></Row></>}</>
}
