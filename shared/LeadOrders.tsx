import React,{useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {OrderForm,OrderView,StatePill,day} from './Order'
import {useLoad} from './data'
import {useLayout} from './layout'
import {leaving} from './leave'
import {fill} from './say'
import {carts,money,orders} from './shop'
import {Body,Card,Heading,Item,Muted,Notice,Pill,Row,Tap} from './ui'
import {View} from 'react-native'

const found=z.object({orders,carts,on:z.boolean(),name:z.string()})
// The orders of one person, on the lead page. A workspace without products or orders sees nothing here.
export default function LeadOrders({client,workspace,lead,writer,denied}:{client:SupabaseClient,workspace:string,lead:string,writer:boolean,denied:()=>void}){
 const {on}=useLayout(),[open,show]=useState(''),[told,tell]=useState(''),list=useLoad(async()=>found.parse((await client.rpc('lead_orders',{workspace,lead}).throwOnError()).data),workspace+lead,true),d=list.data
 if(list.failed)return <Card><Heading>Orders</Heading><Notice>Could not load orders.</Notice><Row><Tap label="Try again" hint="Load orders again" press={list.reload}/></Row></Card>
 if(!d||!(d.on&&on('orders'))&&!d.orders.length&&!d.carts.length)return null
 if(open&&open!=='new')return <><Row><Tap label="Back to orders" press={()=>leaving(()=>{show('');tell('');list.reload()})}/></Row><OrderView client={client} workspace={workspace} id={open} writer={writer} denied={denied} changed={list.reload} first={told}/></>
 return <Card style={{paddingHorizontal:0}}><View style={{paddingHorizontal:16}}><Heading>Orders</Heading></View>
 {open==='new'?<View style={{paddingHorizontal:16}}><OrderForm client={client} workspace={workspace} lead={lead} name={d.name} denied={denied} close={()=>show('')} saved={(id,again='')=>{tell(again);show(again?id:'');list.reload()}}/></View>:<>
 {!d.orders.length&&!d.carts.length&&<View style={{paddingHorizontal:16}}><Muted>No orders yet.</Muted></View>}
 {d.orders.map(o=><Item raw key={o.id} title={`#${o.number} · ${money(o.total)}`} label={'Open order '+o.number} beside={<StatePill state={o.state} pickup={o.pickup}/>} detail={[o.items,day(o.created_at)].filter(Boolean).join(' · ')} press={()=>show(o.id)}/>)}
 {d.carts.map(c=><View key={c.id} style={{paddingHorizontal:16,gap:2}}><Row between><Body strong raw>{fill('Left cart · *',money(c.total))}</Body>{c.reminded&&<Pill label="Reminder sent"/>}</Row><Muted raw>{c.items+' · '+day(c.at)}</Muted></View>)}
 {writer&&d.on&&on('orders')&&<View style={{paddingHorizontal:16}}><Row><Tap label="New order" press={()=>show('new')}/></Row></View>}</>}</Card>
}
