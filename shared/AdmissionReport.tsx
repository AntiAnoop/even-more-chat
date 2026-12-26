import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,say} from './say'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const group=z.array(z.object({name:z.string(),came:z.number().nullable(),applied:z.number(),enrolled:z.number()}))
const totals=z.object({came:z.number(),applied:z.number(),seat:z.number(),enrolled:z.number(),courses:group,sources:group,people:group})
// These names come from the database when it has none. Everything else there is somebody's own word.
const ours=(name:string)=>['Not set','Former teammate','Nobody yet'].includes(name)?say(name):name
const share=(part:number,all:number)=>all?` · ${Math.round(part/all*100)}%`:''
// From enquiry to admission (090_admission_report.sql).
export default function AdmissionReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('admission_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Enquiry to admission</Heading>{t.failed?<Notice>Could not load the admission report.</Notice>:!d?<Muted>Loading…</Muted>:!d.came?<Muted>No new leads in this period.</Muted>:<>
 {([['New enquiries',d.came],['Applied for a course',d.applied],['Have a seat',d.seat],['Got admission',d.enrolled]] as const).map(([label,n],i)=><Row between key={label}><Body>{label}</Body><Body strong raw>{n+(i?share(n,d.came):'')}</Body></Row>)}
 {([['By course',d.courses],['By source',d.sources],['By team member',d.people]] as const).filter(([,rows])=>rows.length>0).map(([title,rows])=><View key={title} style={{gap:4,paddingTop:8}}><Body strong>{title}</Body>
 {rows.map((r,i)=><Row between key={r.name+i}><View style={{flex:1}}><Body raw>{ours(r.name)}</Body></View><Body raw>{r.came===null?fill('* applied, * admitted',String(r.applied),String(r.enrolled))+share(r.enrolled,r.applied):fill('* came, * applied, * admitted',String(r.came),String(r.applied),String(r.enrolled))}</Body></Row>)}</View>)}
 <Muted>Counts people who first came in this time, and where they are now. New enquiries may still apply.</Muted></>}</Card>
}
