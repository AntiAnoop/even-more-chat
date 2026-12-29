import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {weekdays} from './automation'
import {useLoad,type Session} from './data'
import {fill,say} from './say'
import {money} from './shop'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const group=z.array(z.object({name:z.string(),booked:z.number(),came:z.number(),missed:z.number(),cancelled:z.number()}))
const totals=z.object({booked:z.number(),came:z.number(),missed:z.number(),cancelled:z.number(),unmarked:z.number(),fees:z.number(),ahead:z.number(),due_back:z.number(),people:group,services:group,days:group})
const rate=(g:{came:number,missed:number})=>g.came+g.missed?` · ${Math.round(g.missed/(g.came+g.missed)*100)}%`:''
export default function AppointmentReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('appointment_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Bookings and no-shows</Heading>{t.failed?<Notice>Could not load the appointment report.</Notice>:!d?<Muted>Loading…</Muted>:<>
 {d.booked?<><Body strong raw>{fill('* came, * did not come',String(d.came),String(d.missed))+rate(d)}</Body><Body raw>{fill('Appointments: *',String(d.booked))+' · '+fill('Cancelled: *',String(d.cancelled))}</Body><Body raw>{fill('Fees of those who came: *',money(d.fees))}</Body></>:<Muted>No appointments in this time.</Muted>}
 {d.unmarked>0&&<Notice tone="warn">{fill('Appointments that are over but not marked: *',String(d.unmarked))}</Notice>}
 <Body raw>{fill('Appointments ahead: *',String(d.ahead))}</Body>{d.due_back>0&&<Body raw>{fill('Should have come back, nothing booked: *',String(d.due_back))}</Body>}
 {([['By person',d.people],['By service',d.services],['By weekday',d.days]] as const).filter(([,rows])=>rows.length>0).map(([title,rows])=><View key={title} style={{gap:4,paddingTop:8}}><Body strong>{title}</Body>
 {rows.map(r=><Row between key={r.name}><View style={{flex:1}}><Body raw>{title==='By weekday'?say(weekdays[Number(r.name)-1]):r.name}</Body></View><Body raw>{fill('* came, * did not come',String(r.came),String(r.missed))+rate(r)}</Body></Row>)}</View>)}
 {d.booked>0&&<Muted>The percentage is the share who did not come. Fees are what customers were told, not money received.</Muted>}</>}</Card>
}
