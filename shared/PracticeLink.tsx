import React,{useState,useRef} from 'react'
import {requestId} from './crm'
import {practiceEvent,transition,type LinkState} from './practice-link'
import {Body,Card,Heading,Muted,Row,Tap} from './ui'

const status={disconnected:'Practice connection off',denied:'Practice permission denied',connected:'Practice connection on',revoked:'Practice access revoked'}
type Props={busy:boolean,label:string,run:(id:string)=>Promise<string>}

// This exercise keeps one request ID through denial, revocation and retries.
export default function PracticeLink({busy,label,run}:Props){
 const [state,set]=useState<LinkState>('disconnected'),[done,mark]=useState('')
 const request=useRef('')
 const send=async()=>{
   request.current ||= requestId()
   const result=await practiceEvent(state,request.current,run)
   if(['created','updated','matched','exists'].includes(result))mark(result)
   else if(result)mark('refused')
 }
 return <Card>
   <Heading>Connection rehearsal</Heading>
   <Muted>Only this exercise changes. It adds sample data to this workspace. No external account is linked.</Muted>
   <Body strong>{status[state]}</Body>
   {state==='connected'&&!!done&&<Muted>{done==='exists'?'Duplicate ignored.':done==='refused'?'It was refused.':'Sample received.'}</Muted>}
   {state==='connected'?<Row>
     <Tap label={done?'Replay the same event':label} disabled={busy} press={()=>void send()}/>
     <Tap label="Revoke practice access" disabled={busy} press={()=>set(transition(state,'revoke'))}/>
   </Row>:<Row>
     <Tap label="Allow practice access" disabled={busy} press={()=>set(transition(state,'allow'))}/>
     <Tap label="Deny practice access" disabled={busy} press={()=>set(transition(state,'deny'))}/>
   </Row>}
 </Card>
}
