import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {FilingFacts,useLeadFilings} from './Filings'
import {fill} from './say'
import {Card,Muted,Notice,Row,Tap} from './ui'

type Props=Place & {close:()=>void,changed:()=>void}
export default function SendFiling(props:Props){
 const {client,workspace,thread}=props,who=useLoad(async()=>z.object({id:z.uuid()}).nullable().parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data),workspace+thread)
 if(who.failed)return <Notice>Could not load this lead. You may no longer have access.</Notice>
 if(who.loading)return <Muted>Loading…</Muted>
 return who.data?<Options key={who.data.id} {...props} lead={who.data.id}/>:<Muted>This chat is not linked to a lead yet.</Muted>
}
function Options({client,workspace,thread,lead,close,changed}:Props & {lead:string}){
 const list=useLeadFilings(client,workspace,lead),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>()),open=list.data?.filter(f=>f.state==='open')
 const send=async(id:string,expected:number,about_papers:boolean)=>{
   const key=id+expected+about_papers,request=requests.current.get(key)??requestId();requests.current.set(key,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_filing',{workspace,thread,request,filing:id,expected,about_papers}).throwOnError()).data)},{changed:'This application just changed. Check it and try again.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load applications.</Notice>:!open?<Muted>Loading…</Muted>:!open.length?<Muted>No open application for this person. Make one on the lead page.</Muted>:open.map(f=><Card key={f.id}><FilingFacts item={f}/><Row>
 {f.papers.some(p=>!p.got)&&<Tap label="Ask for missing papers" hint={fill('Ask for papers of #*',String(f.number))} tone="primary" disabled={busy} press={()=>void send(f.id,f.version,true)}/>}{!!f.tries.length&&<Tap label="Send the status" hint={fill('Send status of #*',String(f.number))} disabled={busy} press={()=>void send(f.id,f.version,false)}/>}</Row></Card>)}</>
}
