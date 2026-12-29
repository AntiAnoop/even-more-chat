import React,{useRef,useState} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {useAction,useLoad} from './data'
import {requestId} from './crm'
import {useLeadVisits} from './LeadVisits'
import {useLayout} from './layout'
import {say} from './say'
import BookTime from './BookTime'
import {whenWord} from './VisitTime'
import {Body,Card,Muted,Notice,Tap} from './ui'

type Props=Place & {close:()=>void,changed:()=>void}
const buyer=z.object({id:z.uuid(),name:z.string()}).nullable()
export default function SendVisit(props:Props){
 const {workspace,client,thread}=props,key=workspace+thread
 const who=useLoad(async()=>buyer.parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data),key)
 if(who.failed)return <Notice>Could not load this lead. You may no longer have access.</Notice>
 if(who.of!==key||who.loading)return <Muted>Loading…</Muted>
 return who.data?<Options key={key+who.data.id} {...props} lead={who.data.id} name={who.data.name}/>:<Muted>This chat is not linked to a lead yet.</Muted>
}
function Options({client,workspace,thread,lead,name,changed,close}:Props & {lead:string,name:string}){
 const {calls,care}=useLayout(),[booking,book]=useState(false),list=useLeadVisits(client,workspace,lead)
 const {act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>())
 const send=async(visit:string)=>{
   const request=requests.current.get(visit)??requestId()
   requests.current.set(visit,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_visit',{workspace,thread,request,visit}).throwOnError()).data)})){
     if(['queued','sent','sending','unknown'].includes(state)){close();changed()}
     else warn('Check the chat before trying again.')
   }
 }
 if(booking)return <BookTime {...{client,workspace,lead}} denied={changed} done={()=>{book(false);list.reload()}} close={()=>book(false)}/>
 const next=list.data?.items.filter(v=>v.state==='planned'&&Date.parse(v.starts)>Date.now()).reverse()
 return <Card><Body strong raw>{name}</Body>
 <Tap label={care?'Book an appointment':calls?'Book a call or visit':'Book a visit'} disabled={busy} press={()=>book(true)}/>
 {!!problem&&<Notice>{problem}</Notice>}
 {list.failed?<Notice>Could not load visits.</Notice>:!next?<Muted>Loading…</Muted>:!next.length?<Muted>{care?'No upcoming appointments.':'No upcoming visits.'}</Muted>:next.map(v=>
 <Card key={v.id}><Body raw>{v.kind==='call'?say('Phone call'):v.kind==='appointment'?[v.host_name,v.service].filter(Boolean).join(' · '):v.place}</Body><Muted raw>{whenWord(list.data!.zone,v.starts)}</Muted>
 <Tap label={v.kind==='call'?'Send call details':v.kind==='appointment'?'Send appointment details':'Send visit details'} disabled={busy} press={()=>void send(v.id)}/></Card>)}
 </Card>
}
