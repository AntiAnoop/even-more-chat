import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {windowWord} from './job'
import {fill,when} from './say'
import {money} from './shop'
import {clockOf} from './vehicle'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const times=z.array(z.object({at:z.number(),n:z.number()})),totals=z.object({orders:z.number(),pickup:z.number(),dishes:z.array(z.object({name:z.string(),n:z.number(),worth:z.number()})),hours:times,weekdays:times})
export default function FoodReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('food_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 const top=(rows:z.infer<typeof times>)=>[...rows].sort((a,b)=>b.n-a.n||a.at-b.at),line=(key:string|number,name:string,value:string)=><Row between key={key}><View style={{flex:1,minWidth:0}}><Body raw>{name}</Body></View><Body raw>{value}</Body></Row>
 const hour=(h:number)=>windowWord(clockOf(h*60),clockOf((h+1)%24*60)),weekday=(n:number)=>when(`2024-01-0${n}T12:00:00Z`,{weekday:'long'})
 const part=(title:string,rows:React.ReactNode)=><View style={{gap:4,paddingTop:8}}><Body strong>{title}</Body>{rows}</View>
 return <Card><Heading>What sells, and when</Heading>{t.failed?<Notice>Could not load the food report.</Notice>:!d?<Muted>Loading…</Muted>:!d.orders?<Muted>No food orders in this time.</Muted>:<>
 <Body raw>{fill('Picked up: * of * orders',String(d.pickup),String(d.orders))}</Body>{part('Top dishes',d.dishes.map(x=>line(x.name,x.name,`${x.n} · ${money(x.worth)}`)))}
 {part('Busiest hours',top(d.hours).slice(0,5).map(x=>line(x.at,hour(x.at),String(x.n))))}{part('Busiest days',top(d.weekdays).map(x=>line(x.at,weekday(x.at),String(x.n))))}<Muted>Cancelled orders are left out.</Muted></>}</Card>
}
