import React from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {fill,say} from './say'
import {money} from './shop'
import {Body,Card,Heading,Muted,Notice,Row} from './ui'

const totals=z.object({sent:z.number(),accepted:z.number(),refused:z.number(),won:z.number(),waiting:z.number(),makers:z.array(z.object({name:z.string(),sent:z.number(),accepted:z.number()})),reasons:z.array(z.object({name:z.string(),n:z.number()}))})
const share=(g:{sent:number,accepted:number})=>g.sent?` · ${Math.round(g.accepted/g.sent*100)}%`:''
export default function QuoteReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('quote_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Quotes to bookings</Heading>{t.failed?<Notice>Could not load the quote report.</Notice>:!d?<Muted>Loading…</Muted>:!d.sent?<Muted>No quote was sent in this time.</Muted>:<>
 <Body strong raw>{fill('* of * quotes accepted',String(d.accepted),String(d.sent))+share(d)}</Body><Body raw>{fill('Worth of accepted quotes: *',money(d.won))}</Body><Body raw>{fill('Still waiting: *',money(d.waiting))}</Body><Body raw>{fill('Quotes refused: *',String(d.refused))}</Body>
 {d.makers.length>0&&<View style={{gap:4,paddingTop:8}}><Body strong>By team member</Body>{d.makers.map(m=><Row between key={m.name}><View style={{flex:1}}><Body raw>{m.name==='Former teammate'?say(m.name):m.name}</Body></View><Body raw>{fill('* of * accepted',String(m.accepted),String(m.sent))+share(m)}</Body></Row>)}</View>}
 {d.reasons.length>0&&<View style={{gap:4,paddingTop:8}}><Body strong>Why customers refused</Body>{d.reasons.map(r=><Row between key={r.name}><View style={{flex:1}}><Body raw>{r.name}</Body></View><Body raw>{String(r.n)}</Body></Row>)}</View>}</>}</Card>
}
