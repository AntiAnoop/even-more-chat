import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {ServiceFacts} from './Services'
import {serviceList} from './person'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {fill} from './say'
import {Body,Card,Muted,Notice,Tap} from './ui'

export default function SendService({workspace,client,thread,close,changed}:Place & {close:()=>void,changed:()=>void}){
 const list=useLoad(async()=>serviceList.parse((await client.rpc('list_services',{workspace}).throwOnError()).data),workspace),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>())
 const send=async(service:string)=>{
   const request=requests.current.get(service)??requestId();requests.current.set(service,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_service',{workspace,thread,request,service}).throwOnError()).data)},{changed:'This service has just changed.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load services.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>There are no services yet. An owner or manager adds them in Services.</Muted>:list.data.map(c=><Card key={c.id}><Body strong raw>{c.name}</Body><ServiceFacts service={c}/>
 <Tap label="Send this service" hint={fill('Send service *',c.name)} tone="primary" disabled={busy} press={()=>void send(c.id)}/></Card>)}</>
}
