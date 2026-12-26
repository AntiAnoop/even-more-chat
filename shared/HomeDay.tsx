import React from 'react'
import {Text,View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {sections,pageName} from './packs'
import {useLayout} from './layout'
import {say} from './say'
import {money} from './shop'
import {Card,Heading,Item,Muted,Row,color} from './ui'

const keys=['visits','jobs','drives','tables','rooms','bookings','orders'] as const
const day=z.object({work:z.array(z.object({key:z.enum(keys),n:z.number()})),money:z.object({today:z.number(),month:z.number(),late:z.number()}).nullable()})
const words:Record<typeof keys[number],string>={visits:'Visits and calls today',jobs:'Jobs today',drives:'Drives and services today',tables:'Tables today',rooms:'Guests arriving today',bookings:'Trips and events on today',orders:'Orders to send'}
const list={padding:0,paddingVertical:8,gap:0},inset={paddingHorizontal:16,paddingVertical:8}
// Owners and managers read the money first. Everybody else starts with the work of today.
export default function HomeDay({client,workspace,round,go}:Pick<Session,'client'|'workspace'>&{round:unknown,go:(page:string)=>void}){
 const {care,food}=useLayout(),d=useLoad(async()=>day.parse((await client.rpc('home_day',{workspace}).throwOnError()).data),workspace+String(round)).data
 if(!d)return null
 const word=(key:typeof keys[number])=>key==='visits'&&care?'Appointments today':key==='orders'&&food?'Food orders to finish':words[key]
 const cash=d.money&&<Card key="money" style={list}><View style={inset}><Heading>Money</Heading></View>{([['Received today',d.money.today],['Received this month',d.money.month],['Overdue payments',d.money.late]] as [string,number][]).map(([label,n])=><Item key={label} title={label} label={`${say(label)}: ${money(n)}`} press={()=>go('Payments')} end={<Text style={{fontSize:18,lineHeight:26,fontWeight:'600',color:!n?color.muted:label==='Overdue payments'?color.red:color.ink}}>{money(n)}</Text>}/>)}</Card>
 const work=d.work.length>0&&<Card key="work" style={list}><View style={inset}><Row between><Heading>{d.money?'Work today':'Your work today'}</Heading></Row></View>{d.work.map(w=><Item key={w.key} title={word(w.key)} label={`${say(word(w.key))}: ${w.n}`} press={()=>go(sections[w.key].page)} end={<Text style={{fontSize:22,lineHeight:28,fontWeight:'600',color:w.n?color.ink:color.muted}}>{w.n}</Text>}/>)}</Card>
 return <>{cash}{work}</>
}
