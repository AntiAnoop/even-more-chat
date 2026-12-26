import React,{useRef} from 'react'
import DueLine,{type Scope} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {paySetup} from './due'
import type {Visit} from './visit'
import {Muted,Notice,Row,Tap} from './ui'

// The fee of an appointment. Only recorded money counts as paid.
export default function VisitFee({v,writer,client,workspace,denied,changed}:Pick<Scope,'client'|'workspace'|'denied'> & {v:Visit,writer:boolean,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(requestId())
 const setup=useLoad(async()=>v.due?paySetup.parse((await client.rpc('pay_setup',{workspace}).throwOnError()).data):null,workspace+!!v.due,true)
 const ask=async()=>{await act(async()=>{await client.rpc('visit_due',{workspace,visit:v.id,expected:v.version,entry:id.current,title:[v.service,v.host_name].filter(Boolean).join(' · ').slice(0,80)}).throwOnError()},{changed:'This appointment just changed. Check it and try again.'});id.current=requestId();changed()}
 return <>{!!problem&&<Notice>{problem}</Notice>}
 {v.due?setup.data?<><DueLine key={v.due.id+':'+v.due.version+':'+v.due.paid+':'+v.due.claimed} {...{client,workspace,denied,writer,changed}} item={v.due} today={setup.data.today} recorder={setup.data.may_record} boss={false}/>
  {writer&&v.due.paid<v.due.amount&&<Muted>To send the QR code, open the chat, tap plus and choose the payment.</Muted>}{v.state==='cancelled'&&v.due.paid>0&&<Notice tone="warn">This appointment was cancelled, but money is recorded. Send it back if you need to.</Notice>}</>:<Muted>Loading…</Muted>:
  writer&&v.can_ask&&<Row><Tap label="Ask for the fee by UPI" disabled={busy} press={()=>void ask()}/></Row>}</>
}
