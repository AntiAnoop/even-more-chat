import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,say} from './say'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const group=z.array(z.object({name:z.string(),came:z.number(),booked:z.number()}))
const totals=z.object({came:z.number(),booked:z.number(),missed:z.number(),places:group,hosts:group,sources:group})
const ours=(name:string)=>['Not set','Former teammate'].includes(name)?say(name):name
const share=(g:{came:number,booked:number})=>g.came?` · ${Math.round(g.booked/g.came*100)}%`:''
export default function VisitReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('visit_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Site visits to bookings</Heading>{t.failed?<Notice>Could not load the visit report.</Notice>:!d?<Muted>Loading…</Muted>:!d.came&&!d.missed?<Muted>No visit was marked done or missed in this time.</Muted>:<>
 <Body strong raw>{fill('* of * people booked after their visit',String(d.booked),String(d.came))+share(d)}</Body>{d.missed>0&&<Body raw>{fill('Visits where nobody came: *',String(d.missed))}</Body>}
 {([['By project or place',d.places],['By team member',d.hosts],['By source',d.sources]] as const).filter(([,rows])=>rows.length>0).map(([title,rows])=><View key={title} style={{gap:4,paddingTop:8}}><Body strong>{title}</Body>
 {rows.map(r=><Row between key={r.name}><View style={{flex:1}}><Body raw>{ours(r.name)}</Body></View><Body raw>{fill('* came, * booked',String(r.came),String(r.booked))+share(r)}</Body></Row>)}</View>)}
 <Muted>Counts visits your team marked as done. A booking counts when a flat was booked for that person after the visit. Recent visits may still turn into bookings.</Muted></>}</Card>
}
