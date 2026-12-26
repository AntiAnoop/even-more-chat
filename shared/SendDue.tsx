import React,{useRef,useState} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {Code,dayOf,useAsk} from './DueLine'
import {New,useLeadDues} from './LeadDues'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {fill} from './say'
import {money} from './shop'
import {Body,Card,Muted,Notice,Row,Tap} from './ui'

type Props=Place & {close:()=>void,changed:()=>void}
const refused:Record<string,string>={blocked:'Replies to this contact are blocked. Nothing was sent.',conflict:'This message could not be matched. Check the chat before sending again.',disabled:'Sending is turned off for now.',
 tenant_limit:'This workspace reached its daily limit, which resets at midnight UTC.',global_limit:'Shared sending capacity is full. Try again later.'}
export default function SendDue(props:Props){
 const {workspace,client,thread}=props,key=workspace+thread
 const who=useLoad(async()=>z.object({id:z.uuid()}).nullable().parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data),key)
 if(who.failed)return <Notice>Could not load this lead. You may no longer have access.</Notice>
 if(who.of!==key||who.loading)return <Muted>Loading…</Muted>
 return who.data?<Ready key={key+who.data.id} {...props} lead={who.data.id}/>:<Muted>This chat is not linked to a lead yet.</Muted>
}
// The amount, the reference and the QR code as one message.
export function useSend({client,workspace,thread,close,changed}:Props,reload:()=>void){
 const {busy,problem,act,warn}=useAction(changed),code=useAsk({client,workspace,denied:changed},reload)
 // Kept until the server gives a definite answer, so retrying cannot send twice.
 const request=useRef(requestId()),[unconfirmed,hold]=useState(false)
 const send=async()=>{
   if(!code.ask)return
   let gone=false,state='';const ask=code.ask
   const ok=await act(async()=>{try{state=z.string().parse((await client.rpc('send_due',{workspace,thread,request:request.current,ask:ask.id,picture:ask.picture}).throwOnError()).data)}catch(error){gone=!(error instanceof Object&&'code' in error&&error.code);throw error}},{changed:'This payment just changed. Choose it again.'})
   hold(gone)
   if(!ok){if(!gone){code.hide();reload()}return}
   if(refused[state])warn(refused[state]);else{close();changed()}
 }
 return {busy:busy||code.busy,problem:problem||code.problem,ask:code.ask,choose:(due:string)=>{request.current=requestId();void code.load(due)},
  view:code.ask&&<>{unconfirmed&&<Notice tone="warn">No answer came back. Press send again. It will not be sent twice.</Notice>}<Code ask={code.ask}/><Row><Tap label="Send request" tone="primary" disabled={busy} press={()=>void send()}/>{!unconfirmed&&<Tap label="Back" hint="Choose another payment" disabled={busy} press={code.hide}/>}</Row></>}
}
function Ready({lead,...props}:Props & {lead:string}){
 const {client,workspace,changed}=props,list=useLeadDues(client,workspace,lead),[adding,add]=useState(false),code=useSend(props,list.reload)
 if(list.failed)return <Notice>Could not load payments.</Notice>
 if(!list.data)return <Muted>Loading…</Muted>
 const {setup,bookings}=list.data,open=list.data.dues.filter(d=>d.kind==='collect'&&d.state!=='cancelled'&&d.paid<d.amount)
 if(!setup.enabled)return <Muted>Payments are not set up yet. The owner adds the UPI ID in Payments, under More.</Muted>
 if(adding)return <Card><New {...{client,workspace,lead,bookings}} denied={changed} plan={false} today={setup.today} close={()=>add(false)} done={()=>{add(false);list.reload()}}/></Card>
 return <Card>{!!code.problem&&<Notice>{code.problem}</Notice>}
 {code.view||<>
 {!open.length&&<Muted>Nothing to pay yet.</Muted>}
 {open.map(d=><Row between key={d.id}><Body raw>{d.title+' · '+money(d.amount-d.paid)+'\n'+fill('Due on *',dayOf(d.due_on))}</Body><Tap label="Choose" hint={fill('Ask for *',d.title)} disabled={code.busy} press={()=>code.choose(d.id)}/></Row>)}
 <Row><Tap label="Add a payment" press={()=>add(true)}/></Row></>}</Card>
}
