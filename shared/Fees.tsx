import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import type {Application} from './application'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {goodDate} from './deal'
import {DayField,MoneyField,dayOf,refusal,type Scope} from './DueLine'
import {inMonths,paySetup,shares} from './due'
import {useUnsaved} from './leave'
import {priceOf} from './property'
import {fill,say} from './say'
import {money} from './shop'
import {Body,Heading,Muted,Notice,Row,Tap} from './ui'

const parts=[1,2,3,4,6,12]
// Asks the application fee and the course fee of one student. Each becomes a payment of the lead.
export default function Fees({item:a,fees,close,done,...scope}:Scope & {item:Application,fees:NonNullable<Application['fees']>,close:()=>void,done:()=>void}){
 const setup=useLoad(async()=>paySetup.parse((await scope.client.rpc('pay_setup',{workspace:scope.workspace}).throwOnError()).data),scope.workspace)
 return setup.failed?<><Notice>Could not load payments.</Notice><Row><Tap label="Close" press={close}/></Row></>:!setup.data?<Muted>Loading…</Muted>:<Form {...scope} {...{item:a,fees,close,done}} today={setup.data.today}/>
}
function Form({client,workspace,denied,item:a,fees,today,close,done}:Scope & {item:Application,fees:NonNullable<Application['fees']>,today:string,close:()=>void,done:()=>void}){
 // The amounts of the course page, unless something was asked already.
 const start=(n:number|null)=>n&&!fees.asked?String(n/100):'',ids=useRef(Array.from({length:13},requestId))
 const {busy,problem,act,warn}=useAction(denied),[apply,setApply]=useState(start(fees.apply)),[full,setFull]=useState(start(fees.course)),[count,split]=useState(1),[first,begin]=useState(inMonths(today,1))
 useUnsaved(apply!==start(fees.apply)||full!==start(fees.course)||count>1)
 const small=priceOf(apply),whole=priceOf(full),wrong=!!apply.trim()&&!small||!!full.trim()&&!whole||!!whole&&!goodDate(first)
 const plan=wrong?[]:[...small?[{title:say('Application fee'),amount:small,due_on:today}]:[],...whole?shares(whole,Array(count).fill(100/count)).map((amount,i)=>({title:count===1?say('Course fee'):fill('Course fee * of *',String(i+1),String(count)),amount,due_on:inMonths(first,i)})):[]].map((d,i)=>({id:ids.current[i],...d}))
 const save=async()=>{
   let why='';const ok=await act(async()=>{try{await client.rpc('add_fees',{workspace,application:a.id,plan}).throwOnError()}catch(error){why=refusal(error);throw error}})
   if(ok)done();else if(why)warn(why)
 }
 return <View style={{gap:12}}><Heading raw>{fill('Fees of *',a.student)}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <MoneyField label="Application fee, to pay today" text={apply} type={setApply} busy={busy}/><MoneyField label="Course fee" text={full} type={setFull} busy={busy}/>
 {!!whole&&<><Muted>Pay the course fee in</Muted><Row>{parts.map(n=><Tap raw key={n} label={n===1?say('One payment'):fill('* instalments',String(n))} selected={count===n} disabled={busy} press={()=>split(n)}/>)}</Row>
 <DayField label={count===1?'Course fee due on':'First instalment due on'} text={first} type={begin} busy={busy}/></>}
 {plan.length>0&&<View style={{gap:4}}>{plan.map(d=><Row between key={d.id}><View style={{flex:1}}><Body raw>{d.title}</Body><Muted raw>{fill('Due on *',dayOf(d.due_on))}</Muted></View><Body strong raw>{money(d.amount)}</Body></Row>)}</View>}
 <Muted>You can change each one later and send its UPI code in the chat, under Payments.</Muted>
 <Row><Tap label="Save fees" tone="primary" disabled={busy||!plan.length||plan.some(d=>d.amount<100)} press={()=>void save()}/><Tap label="Close" hint="Close fees" disabled={busy} press={close}/></Row></View>
}
