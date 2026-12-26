import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {couponText} from './coupon'
import {offerList} from './offer'
import {rewardSetup} from './reward'
import {fill} from './say'
import {Body,Card,Muted,Notice,Tap} from './ui'

export default function SendOffer({workspace,client,thread,linked,close,changed}:Place & {linked:boolean,close:()=>void,changed:()=>void}){
 const list=useLoad(async()=>offerList.parse((await client.rpc('list_offers',{workspace}).throwOnError()).data),workspace),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>())
 const send=async(offer:string)=>{
   const request=requests.current.get(offer)??requestId();requests.current.set(offer,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_offer',{workspace,thread,request,offer}).throwOnError()).data)},{changed:'This offer has just ended or changed.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 const points=useLoad(async()=>rewardSetup.parse((await client.rpc('reward_setup',{workspace}).throwOnError()).data),workspace),mine=useRef(requestId())
 const tell=async()=>{let state='';if(await act(async()=>{state=z.string().parse((await client.rpc('send_points',{workspace,thread,request:mine.current}).throwOnError()).data)},{changed:'Points are switched off, or this chat has no lead.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}}
 const live=list.data?.offers.filter(o=>o.state==='live')
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load offers.</Notice>:!live?<Muted>Loading…</Muted>:!live.length?<Muted>No offer is running today. An owner or manager adds one in Offers.</Muted>:live.map(o=><Card key={o.id}><Body strong raw>{o.title}</Body>{!!o.details&&<Body raw>{o.details}</Body>}{!!o.coupon&&<Muted raw>{couponText(o.coupon)}</Muted>}{!!o.project_name&&<Muted raw>{o.project_name}</Muted>}<Muted raw>{fill('Last date: *',dayOf(o.ends_on))}</Muted>
 <Tap label="Send this offer" hint={'Send offer '+o.title} tone="primary" disabled={busy} press={()=>void send(o.id)}/></Card>)}{linked&&!!points.data?.on&&<Card><Body strong>Points</Body><Muted>Sends how many points they have, what they are worth, and their code to bring a friend.</Muted><Tap label="Send their points" disabled={busy} press={()=>void tell()}/></Card>}</>
}
