import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {BookingFacts,useLeadBookings} from './Bookings'
import {fill} from './say'
import {Body,Card,Muted,Notice,Tap} from './ui'

type Props=Place & {close:()=>void,changed:()=>void}
export default function SendBooking(props:Props){
 const {client,workspace,thread}=props,who=useLoad(async()=>z.object({id:z.uuid()}).nullable().parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data),workspace+thread)
 if(who.failed)return <Notice>Could not load this lead. You may no longer have access.</Notice>
 if(who.loading)return <Muted>Loading…</Muted>
 return who.data?<Options key={who.data.id} {...props} lead={who.data.id}/>:<Muted>This chat is not linked to a lead yet.</Muted>
}
function Options({client,workspace,thread,lead,close,changed}:Props & {lead:string}){
 const list=useLeadBookings(client,workspace,lead),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>()),open=list.data?.filter(b=>(b.state==='hold'&&!b.hold_over||b.state==='booked'||b.state==='running')&&b.last_day>=b.today)
 const send=async(id:string,expected:number)=>{
   const key=id+expected,request=requests.current.get(key)??requestId();requests.current.set(key,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_booking',{workspace,thread,request,booking:id,expected}).throwOnError()).data)},{changed:'This booking just changed. Check it and try again.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load bookings.</Notice>:!open?<Muted>Loading…</Muted>:!open.length?<Muted>No open booking for this person. Make one on the lead page.</Muted>:open.map(b=><Card key={b.id}><Body strong raw>{b.title}</Body><BookingFacts item={b}/>
 <Tap label="Send this booking" hint={fill('Send booking *','#'+b.number)} tone="primary" disabled={busy} press={()=>void send(b.id,b.version)}/></Card>)}</>
}
