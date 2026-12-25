import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {application} from './application'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {Body,Card,Muted,Notice,Tap} from './ui'

// Asks the person in this chat for the papers that are still missing.
export default function AskPapers({workspace,client,thread,close,changed}:Place & {close:()=>void,changed:()=>void}){
 const list=useLoad(async()=>{
   const who=z.object({id:z.uuid()}).nullable().parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data)
   return who?z.array(application).parse((await client.rpc('lead_applications',{workspace,lead:who.id}).throwOnError()).data):[]
 },workspace+thread),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>())
 const send=async(id:string)=>{
   const request=requests.current.get(id)??requestId();requests.current.set(id,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('ask_papers',{workspace,thread,request,application:id}).throwOnError()).data)},{changed:'This application has just changed.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 const open=list.data?.filter(a=>a.state!=='refused'&&a.state!=='withdrawn'&&a.papers.some(p=>!p.got))
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load applications.</Notice>:!open?<Muted>Loading…</Muted>:!open.length?<Muted>No paper is missing for this person.</Muted>:open.map(a=><Card key={a.id}><Body strong raw>{a.student+' · '+a.course_name}</Body><Muted raw>{a.papers.filter(p=>!p.got).map(p=>p.name).join(', ')}</Muted>
 <Tap label="Ask for these" hint={'Ask papers of '+a.student} tone="primary" disabled={busy} press={()=>void send(a.id)}/></Card>)}</>
}
