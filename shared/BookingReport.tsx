import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,say,when} from './say'
import {money} from './shop'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const group=z.array(z.object({name:z.string(),sent:z.number(),booked:z.number()})),totals=z.object({sent:z.number(),booked:z.number(),worth:z.number(),places:group,makers:group,months:group})
export default function BookingReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('booking_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 const part=(title:string,rows:z.infer<typeof group>,name:(n:string)=>string=n=>n)=>rows.length>0&&<View style={{gap:4,paddingTop:8}}><Body strong>{title}</Body>{rows.map(r=><Row between key={r.name}><View style={{flex:1,minWidth:0}}><Body raw>{name(r.name)}</Body></View><Body raw>{fill('* of * booked',String(r.booked),String(r.sent))}</Body></Row>)}</View>
 return <Card><Heading>Trips and events booked</Heading>{t.failed?<Notice>Could not load the booking report.</Notice>:!d?<Muted>Loading…</Muted>:!d.sent?<Muted>No quote was sent in this time.</Muted>:<>
 <Body strong raw>{fill('* of * quotes became bookings',String(d.booked),String(d.sent))}</Body><Body raw>{fill('Worth of these bookings: *',money(d.worth))}</Body>
 {part('By place',d.places)}{part('By month',d.months,m=>when(m+'-01T00:00:00Z',{timeZone:'UTC',month:'long',year:'numeric'}))}{part('Who made the quote',d.makers,n=>n==='Former teammate'?say(n):n)}</>}</Card>
}
