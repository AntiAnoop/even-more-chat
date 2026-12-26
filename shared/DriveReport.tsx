import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,say} from './say'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const group=z.array(z.object({name:z.string(),people:z.number(),bought:z.number()})),totals=z.object({people:z.number(),bought:z.number(),missed:z.number(),services:z.number(),models:group,staff:group})
const share=(g:{people:number,bought:number})=>g.people?` · ${Math.round(g.bought/g.people*100)}%`:''
export default function DriveReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('drive_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 const part=(title:string,rows:z.infer<typeof group>)=>rows.length>0&&<View style={{gap:4,paddingTop:8}}><Body strong>{title}</Body>{rows.map(r=><Row between key={r.name}><View style={{flex:1,minWidth:0}}><Body raw>{r.name==='Former teammate'?say(r.name):r.name}</Body></View><Body raw>{fill('* of * bought',String(r.bought),String(r.people))+share(r)}</Body></Row>)}</View>
 return <Card><Heading>Test drives to sales</Heading>{t.failed?<Notice>Could not load the test drive report.</Notice>:!d?<Muted>Loading…</Muted>:<>
 <Body strong raw>{fill('* of * people bought after a test drive',String(d.bought),String(d.people))+share(d)}</Body><Body raw>{fill('Did not come for a test drive: *',String(d.missed))}</Body><Body raw>{fill('Services done: *',String(d.services))}</Body><Muted>Bought means the lead is won or accepted a quote.</Muted>
 {part('By model',d.models)}{part('By team member',d.staff)}</>}</Card>
}
