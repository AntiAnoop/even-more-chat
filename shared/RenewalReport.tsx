import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {dayOf as day} from './DueLine'
import {fill} from './say'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const totals=z.object({running:z.number(),ending:z.number(),started:z.number(),ended:z.number(),renewed:z.number(),plans:z.array(z.object({name:z.string(),ended:z.number(),renewed:z.number()})),quiet:z.number(),quiet_list:z.array(z.object({id:z.uuid(),name:z.string(),last:z.string()}))})
const share=(g:{ended:number,renewed:number})=>g.ended?` · ${Math.round(g.renewed/g.ended*100)}%`:''
export default function RenewalReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('renewal_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Renewals and customers who stopped coming</Heading>{t.failed?<Notice>Could not load the renewal report.</Notice>:!d?<Muted>Loading…</Muted>:<>
 {d.ended?<Body strong raw>{fill('* of * ended memberships were renewed',String(d.renewed),String(d.ended))+share(d)}</Body>:<Muted>No membership ended in this time.</Muted>}
 <Body raw>{fill('Memberships running now: *',String(d.running))}</Body><Body raw>{fill('Ending in 30 days, not renewed: *',String(d.ending))}</Body><Body raw>{fill('New memberships started: *',String(d.started))}</Body>
 {d.plans.length>0&&<View style={{gap:4,paddingTop:8}}><Body strong>By plan</Body>{d.plans.map(p=><Row between key={p.name}><View style={{flex:1}}><Body raw>{p.name}</Body></View><Body raw>{fill('* of * renewed',String(p.renewed),String(p.ended))+share(p)}</Body></Row>)}</View>}
 <View style={{gap:4,paddingTop:8}}><Body strong raw>{fill('Not seen for 60 days: *',String(d.quiet))}</Body>{d.quiet_list.map(q=><Row between key={q.id}><View style={{flex:1}}><Body raw>{q.name}</Body></View><Muted raw>{fill('Last came on *',day(q.last.slice(0,10)))}</Muted></Row>)}</View>
 <Muted>Counts customers whose last appointment was 60 days to a year ago, with nothing booked and no membership running.</Muted></>}</Card>
}
