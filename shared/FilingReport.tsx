import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,when} from './say'
import {money} from './shop'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

type Props=Pick<Session,'client'|'workspace'> & {round:number}
const line=(key:string,name:string,value:string)=><Row between key={key}><View style={{flex:1,minWidth:0}}><Body raw>{name}</Body></View><Body raw>{value}</Body></Row>
const answers=z.object({waiting:z.number(),companies:z.array(z.object({name:z.string(),sent:z.number(),approved:z.number(),refused:z.number()}))})
export default function FilingReport({client,workspace,days,round}:Props & {days:number}){
 const t=useLoad(async()=>answers.parse((await client.rpc('filing_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Answers of the companies</Heading>{t.failed?<Notice>Could not load the application report.</Notice>:!d?<Muted>Loading…</Muted>:<><Body raw>{fill('Applications that wait for papers: *',String(d.waiting))}</Body>
 {d.companies.length?d.companies.map(c=>line(c.name,c.name,fill('* approved, * refused, * sent',String(c.approved),String(c.refused),String(c.sent)))):<Muted>Nothing was sent to a company in this time.</Muted>}</>}</Card>
}
const part=z.object({n:z.number(),worth:z.number()}),coming=z.object({months:z.array(part.extend({month:z.string()})),late:part,companies:z.array(part.extend({name:z.string()}))})
// Renewals still to come, by month and value.
export function RenewalsAhead({client,workspace,round}:Props){
 const t=useLoad(async()=>coming.parse((await client.rpc('renewals_ahead',{workspace}).throwOnError()).data),[workspace,round].join(' ')),d=t.data,worth=(x:{n:number,worth:number})=>`${x.n} · ${money(x.worth)}`
 return <Card><Heading>Renewals due by month</Heading>{t.failed?<Notice>Could not load the renewal report.</Notice>:!d?<Muted>Loading…</Muted>:<>{!!d.late.n&&<Body strong raw>{fill('Ended in the last 30 days, not renewed: *',worth(d.late))}</Body>}
 {d.months.length?d.months.map(m=>line(m.month,when(m.month+'-15T12:00:00Z',{month:'long',year:'numeric'}),worth(m))):<Muted>No policy ends in the next 12 months.</Muted>}
 {!!d.companies.length&&<View style={{gap:4,paddingTop:8}}><Body strong>By company</Body>{d.companies.map(c=>line(c.name,c.name,worth(c)))}</View>}</>}</Card>
}
