import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,say} from './say'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const totals=z.object({planned:z.number(),done:z.number(),late:z.number(),cancelled:z.number(),nobody:z.number(),workers:z.array(z.object({name:z.string(),planned:z.number(),done:z.number(),late:z.number()}))})
export default function JobReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('job_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Jobs done and late</Heading>{t.failed?<Notice>Could not load the job report.</Notice>:!d?<Muted>Loading…</Muted>:!d.planned&&!d.cancelled?<Muted>No jobs were planned in this time.</Muted>:<>
 <Body strong raw>{fill('* of * jobs done',String(d.done),String(d.planned))}</Body><Body raw>{fill('Late jobs: *',String(d.late))}</Body><Body raw>{fill('Cancelled jobs: *',String(d.cancelled))}</Body>{d.nobody>0&&<Body raw>{fill('Jobs with nobody chosen: *',String(d.nobody))}</Body>}<Muted>Late means not done by the end of its day.</Muted>
 {d.workers.length>0&&<View style={{gap:4,paddingTop:8}}><Body strong>By team member</Body>{d.workers.map(m=><Row between key={m.name}><View style={{flex:1}}><Body raw>{m.name==='Former teammate'?say(m.name):m.name}</Body></View><Body raw>{fill('* of * done, * late',String(m.done),String(m.planned),String(m.late))}</Body></Row>)}</View>}</>}</Card>
}
