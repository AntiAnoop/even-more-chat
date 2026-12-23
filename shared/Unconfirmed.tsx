import React,{useState} from 'react'
import {z} from 'zod'
import type {Session} from './data'
import {useAction,useLoad} from './data'
import {Body,Card,Heading,Muted,Notice,Row,Tap,when} from './ui'
import {say} from './say'
import {Told} from './Shell'

const list=z.array(z.object({kind:z.enum(['campaign','message']),id:z.uuid(),person:z.string().nullable(),phone:z.string().nullable(),source:z.string(),at:z.string()}))
// Shown only when something is waiting. Replies in a chat are settled there.
export default function Unconfirmed({client,workspace,settled}:Session & {settled:()=>void}){
 const page=useLoad(async()=>list.parse((await client.rpc('list_unconfirmed',{workspace}).throwOnError()).data),workspace)
 const [asking,ask]=useState(''),{busy,problem,act}=useAction(page.reload)
 const settle=async(kind:string,item:string,was_sent:boolean)=>{
   await act(async()=>{await client.rpc('settle_unconfirmed',{workspace,kind,item,was_sent}).throwOnError()})
   ask('');page.reload();settled()
 }
 if(page.failed)return <Notice>Could not load unconfirmed messages. Refresh to try again.</Notice>
 if(!page.data?.length)return problem?<Told>{problem}</Told>:null
 return <Card><Heading>Not confirmed</Heading><Muted>We never learned if these were sent, so they are not repeated and stay on hold. Ask the person, then record the answer. This sends nothing.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {page.data.map(m=>{const who=m.person??m.phone??say('Removed lead');return <React.Fragment key={m.id}><Body strong raw>{who}</Body><Muted>{[m.source,m.phone,when(m.at)].filter(Boolean).join(' · ')}</Muted>
 <Row>{asking!==m.id?<Tap label="Settle" hint={'Settle message to '+who} disabled={busy} press={()=>ask(m.id)}/>:<><Tap label="They got it" disabled={busy} press={()=>void settle(m.kind,m.id,true)}/><Tap label="They did not" disabled={busy} press={()=>void settle(m.kind,m.id,false)}/><Tap label="Cancel" tone="quiet" disabled={busy} press={()=>ask('')}/></>}</Row></React.Fragment>})}</Card>
}
