import React,{useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {useLoad} from './data'
import {useLayout} from './layout'
import {LeadWait} from './FrontDesk'
import {dayIn,visitRow,visitSetup} from './visit'
import BookTime from './BookTime'
import {VisitLine} from './Visits'
import {Card,Heading,Muted,Notice,Row,Tap} from './ui'

export function useLeadVisits(client:SupabaseClient,workspace:string,lead:string){
 const key=workspace+lead
 const list=useLoad(async()=>{
   const [rules,rows]=await Promise.all([client.rpc('visit_setup',{workspace}).throwOnError(),client.rpc('lead_visits',{workspace,lead}).throwOnError()])
   return {zone:visitSetup.parse(rules.data).time_zone,items:z.array(visitRow).parse(rows.data)}
 },key)
 return {...list,data:list.of===key?list.data:null}
}

export default function LeadVisits(props:{client:SupabaseClient,workspace:string,lead:string,name:string,writer:boolean,denied:()=>void,changed:()=>void}){
 const {on}=useLayout()
 return on('visits')?<LeadCalendar key={props.workspace+props.lead} {...props}/>:null
}
function LeadCalendar({client,workspace,lead,writer,denied,changed}:React.ComponentProps<typeof LeadVisits>){
 const {calls,care,on}=useLayout(),[booking,book]=useState(false),list=useLeadVisits(client,workspace,lead)
 const refresh=()=>{book(false);list.reload();changed()}
 return <>
 <Card><Row between><Heading>{care?'Appointments':calls?'Calls and visits':'Site visits'}</Heading>
 {writer&&!booking&&<Tap label={care?'Book an appointment':calls?'Book a call or visit':'Book a visit'} press={()=>book(true)}/>}</Row>
 {booking&&writer?<BookTime {...{client,workspace,lead,denied}} close={()=>book(false)} done={refresh}/>:
 list.failed?<><Notice>Could not load visits.</Notice><Tap label="Try again" press={list.reload}/></>:!list.data?<Muted>Loading…</Muted>:!list.data.items.length?<Muted>{care?'No appointments yet.':'No visits yet.'}</Muted>:null}
 {!booking&&care&&on('people')&&list.data&&<LeadWait key={list.data.items.length} {...{client,workspace,lead,writer,denied}} today={dayIn(list.data.zone)}/>}</Card>
 {!booking&&list.data?.items.map(item=><VisitLine key={item.id+':'+item.version} {...{client,workspace,denied,item,writer}} zone={list.data!.zone} changed={refresh}/>)}
 </>
}
