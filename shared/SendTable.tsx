import React,{useRef} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {fill} from './say'
import {TableFacts,useLeadTables} from './Tables'
import {Body,Card,Muted,Notice,Row,Tap} from './ui'

type Props=Place & {close:()=>void,changed:()=>void}
export default function SendTable(props:Props){
 const {client,workspace,thread}=props,who=useLoad(async()=>z.object({id:z.uuid()}).nullable().parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data),workspace+thread)
 if(who.failed)return <Notice>Could not load this lead. You may no longer have access.</Notice>
 if(who.loading)return <Muted>Loading…</Muted>
 return who.data?<Options key={who.data.id} {...props} lead={who.data.id}/>:<Muted>This chat is not linked to a lead yet.</Muted>
}
const sentStates=['queued','sent','sending','unknown']
function Options({client,workspace,thread,lead,close,changed}:Props & {lead:string}){
 const list=useLeadTables(client,workspace,lead),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>()),open=list.data?.filter(b=>b.state==='planned'&&b.day>=b.today)
 const send=async(id:string,expected:number)=>{
   const key=id+expected,request=requests.current.get(key)??requestId();requests.current.set(key,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_table_booking',{workspace,thread,request,table_booking:id,expected}).throwOnError()).data)},{changed:'This booking just changed. Check it and try again.'})){if(sentStates.includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load table bookings.</Notice>:!open?<Muted>Loading…</Muted>:!open.length?<Muted>No open table booking for this person. Make one on the lead page.</Muted>:open.map(b=><Card key={b.id}><Body strong raw>{'#'+b.number}</Body><TableFacts item={b}/>
 <Tap label="Send this booking" hint={fill('Send table booking #*',String(b.number))} tone="primary" disabled={busy} press={()=>void send(b.id,b.version)}/></Card>)}</>
}
// Every shown dish with its price, as one message.
export function SendMenu({client,workspace,thread,close,changed}:Props){
 const {act,busy,problem,warn}=useAction(changed),request=useRef(requestId())
 const send=async()=>{let state='';if(await act(async()=>{state=z.string().parse((await client.rpc('send_menu',{workspace,thread,request:request.current}).throwOnError()).data)},{changed:'There is no dish to show yet. Add one in Menu.'})){if(sentStates.includes(state)){close();changed()}else warn('Check the chat before trying again.')}}
 return <View style={{paddingHorizontal:16,gap:12}}>{!!problem&&<Notice>{problem}</Notice>}<Body>Sends the shown dishes with their prices in one message: veg first, then egg and non-veg. Dishes that are out of stock are left out.</Body><Muted>With more than 60 dishes, only the first 60 are sent.</Muted><Row><Tap label="Send menu now" tone="primary" disabled={busy} press={()=>void send()}/></Row></View>
}
