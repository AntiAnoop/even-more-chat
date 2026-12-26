import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {dayOf} from './DueLine'
import {useLoad,type Session} from './data'
import {money} from './shop'
import {Body,Card,Heading,Muted,Row} from './ui'

const summary=z.object({day:z.string(),leads:z.number(),wrote:z.number(),replies:z.number(),money:z.number().nullable(),visits:z.number().nullable()})
// What happened yesterday, for owners and managers. When it cannot load, Home simply goes without it.
export default function DaySummary({client,workspace,round}:Pick<Session,'client'|'workspace'>&{round:unknown}){
 const s=useLoad(async()=>summary.parse((await client.rpc('day_summary',{workspace}).throwOnError()).data),workspace+String(round)).data
 if(!s)return null
 const lines:[string,string][]=[['New leads',String(s.leads)],['Customers who wrote',String(s.wrote)],['Replies from your team',String(s.replies)],...s.money===null?[]:[['Money recorded',money(s.money)] as [string,string]]]
 return <Card><Row between><Heading>Yesterday</Heading><Muted raw>{dayOf(s.day)}</Muted></Row>
 {lines.map(([label,n])=><Row key={label} between><Body>{label}</Body><Body strong raw>{n}</Body></Row>)}
 {!!s.visits&&<View style={{paddingTop:6}}><Row between><Body>Visits and appointments today</Body><Body strong raw>{String(s.visits)}</Body></Row></View>}</Card>
}
