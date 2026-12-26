import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import DayBars from './DayBars'
import {useLoad,type Session} from './data'
import {methods} from './due'
import {fill,say} from './say'
import {money} from './shop'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const report=z.object({received:z.number(),count:z.number(),refunded:z.number(),late:z.object({week:z.number(),month:z.number(),older:z.number()}),soon:z.object({week:z.number(),month:z.number(),later:z.number()}),
 daily:z.array(z.object({day:z.string(),n:z.number()})),methods:z.array(z.object({id:z.string(),n:z.number()})),people:z.array(z.object({name:z.string().nullable(),count:z.number(),n:z.number()})).nullable()})
export default function CollectionReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>report.parse((await client.rpc('collection_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 const line=(label:string,n:number)=><Row key={label} between><Body>{label}</Body><Body strong raw>{money(n)}</Body></Row>,group=(title:string,rows:[string,number][])=>rows.some(r=>r[1]>0)&&<View style={{gap:4,paddingTop:10}}><Body strong>{title}</Body>{rows.filter(r=>r[1]>0).map(([label,n])=>line(label,n))}</View>
 return <Card><Heading>Money received and still to come</Heading>{t.failed?<Notice>Could not load the money report.</Notice>:!d?<Muted>Loading…</Muted>:<>
 {line('Received in this time',d.received)}{d.refunded>0&&line('Refunds sent in this time',d.refunded)}
 {d.received>0&&<DayBars key={days} rows={d.daily} show={money}/>}
 {group('How it was paid',d.methods.map(m=>[methods.find(x=>x[0]===m.id)?.[1]??m.id,m.n]))}
 {!!d.people?.length&&<View style={{gap:4,paddingTop:10}}><Body strong>Who recorded it</Body>{d.people.map((p,i)=><View key={i} style={{gap:2}}><Body raw>{p.name??say('Former member')}</Body><Muted raw>{fill('Payments: *, *',String(p.count),money(p.n))}</Muted></View>)}</View>}
 {group('Overdue today',[['Up to 7 days late',d.late.week],['8 to 30 days late',d.late.month],['More than 30 days late',d.late.older]])}
 {group('Still to come',[['In the next 7 days',d.soon.week],['In 8 to 30 days',d.soon.month],['After 30 days',d.soon.later]])}
 <Muted>Only money that was recorded in Payments. An entry that was taken back is not counted.</Muted></>}</Card>
}
