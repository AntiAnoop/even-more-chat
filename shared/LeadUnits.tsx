import React,{useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {Decide,UnitFinder,UnitLine} from './Units'
import type {CustomField} from './crm'
import {useLoad} from './data'
import {useLayout} from './layout'
import {placed,wishOf} from './property'
import {Card,Heading,Muted,Notice,Row,Tap} from './ui'

// What one person has on hold or booked, and what is available and suits them.
export default function LeadUnits({client,workspace,lead,name,details,fields,writer,denied,changed}:{client:SupabaseClient,workspace:string,lead:string,name:string,details:Record<string,unknown>,fields:CustomField[],writer:boolean,denied:()=>void,changed:()=>void}){
 const {on}=useLayout(),[finding,find]=useState(false),used=on('properties')
 const list=useLoad(async()=>z.array(placed).parse((await client.rpc('lead_units',{workspace,lead}).throwOnError()).data),workspace+lead,true)
 const again=()=>{list.reload();find(false);changed()},shop={client,workspace,buyer:{id:lead,name},boss:false,denied}
 if(list.failed)return used?<Card><Heading>Properties</Heading><Notice>Could not load properties.</Notice><Row><Tap label="Try again" hint="Load properties again" press={list.reload}/></Row></Card>:null
 if(!list.data||!used&&!list.data.length)return null
 return <Card><Heading>Properties</Heading>
 {!list.data.length&&!finding&&<Muted>Nothing on hold or booked yet.</Muted>}
 {list.data.map(u=><UnitLine key={u.id} u={u}>{writer&&u.state==='hold'&&<Decide key={u.version} {...shop} u={u} done={again}/>}</UnitLine>)}
 {writer&&used&&(finding?<><Muted>Available now, for the budget, type and area in this lead's details. Change them as you like.</Muted><UnitFinder client={client} workspace={workspace} start={wishOf(details,fields)}>{u=><Decide key={u.version} {...shop} u={u} done={again}/>}</UnitFinder><Row><Tap label="Close" hint="Close the search" press={()=>find(false)}/></Row></>:
 <Row><Tap label="Find a property" press={()=>find(true)}/></Row>)}</Card>
}
