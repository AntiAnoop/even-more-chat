import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {jobWhen,useLeadJobs} from './Jobs'
import {fill} from './say'
import {Body,Card,Muted,Notice,Tap} from './ui'

type Props=Place & {close:()=>void,changed:()=>void}
export default function SendJob(props:Props){
 const {client,workspace,thread}=props,who=useLoad(async()=>z.object({id:z.uuid()}).nullable().parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data),workspace+thread)
 if(who.failed)return <Notice>Could not load this lead. You may no longer have access.</Notice>
 if(who.loading)return <Muted>Loading…</Muted>
 return who.data?<Options key={who.data.id} {...props} lead={who.data.id}/>:<Muted>This chat is not linked to a lead yet.</Muted>
}
function Options({client,workspace,thread,lead,close,changed}:Props & {lead:string}){
 const list=useLeadJobs(client,workspace,lead),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>()),open=list.data?.filter(j=>!['done','cancelled'].includes(j.state)&&!j.late)
 const send=async(id:string,expected:number)=>{
   const key=id+expected,request=requests.current.get(key)??requestId();requests.current.set(key,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_job',{workspace,thread,request,job:id,expected}).throwOnError()).data)},{changed:'This job just changed. Check it and try again.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load jobs.</Notice>:!open?<Muted>Loading…</Muted>:!open.length?<Muted>No open job for this person. Make one on the lead page.</Muted>:open.map(j=><Card key={j.id}><Body strong raw>{j.title}</Body><Body raw>{jobWhen(j)}</Body>{!!(j.address||j.area)&&<Muted raw>{[j.address,j.area].filter(Boolean).join(', ')}</Muted>}
 <Tap label="Send these details" hint={fill('Send job *','#'+j.number)} tone="primary" disabled={busy} press={()=>void send(j.id,j.version)}/></Card>)}</>
}
