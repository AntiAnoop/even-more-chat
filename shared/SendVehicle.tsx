import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {VehicleFacts,useVehicles} from './Vehicles'
import {nameOf} from './vehicle'
import {requestId} from './crm'
import {useAction} from './data'
import {fill} from './say'
import {Body,Card,Muted,Notice,Tap} from './ui'

export default function SendVehicle({workspace,client,thread,close,changed}:Place & {close:()=>void,changed:()=>void}){
 const list=useVehicles(client,workspace),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>())
 const send=async(id:string)=>{
   const request=requests.current.get(id)??requestId();requests.current.set(id,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_vehicle',{workspace,thread,request,vehicle:id}).throwOnError()).data)},{changed:'This vehicle has just changed.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load vehicles.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>There are no vehicles yet. An owner or manager adds them in Vehicles.</Muted>:list.data.map(c=><Card key={c.id}><Body strong raw>{nameOf(c)}</Body><VehicleFacts item={c}/>
 <Tap label="Send this vehicle" hint={fill('Send vehicle *',nameOf(c))} tone="primary" disabled={busy} press={()=>void send(c.id)}/></Card>)}</>
}
