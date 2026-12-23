import React,{useState} from 'react'
import {View,Text,Pressable} from 'react-native'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {endings} from './automation'
import {DealReport} from './Deals'
import {useBar} from './Shell'
import {Body,Card,Heading,Muted,Notice,Row,Tap,color} from './ui'
import {say} from './say'

const tally=z.record(z.string(),z.number())
const report=z.object({zone:z.string(),added:z.number(),won:z.number(),total:z.number(),daily:z.array(z.object({day:z.string(),n:z.number()})),stages:z.array(z.object({name:z.string(),n:z.number()})),
 sources:z.array(z.object({name:z.string(),n:z.number(),won:z.number()})),replies:z.number(),median_minutes:z.number().nullable(),unanswered:z.number(),overdue:z.number(),
 members:z.array(z.object({name:z.string(),leads:z.number(),replies:z.number(),won:z.number()})).nullable(),campaigns:tally.nullable(),automations:tally.nullable()})
const sends:Record<string,string>={pending:'Waiting',sending:'Sending',sent:'Accepted by simulator',rejected:'Rejected',unknown:'Not confirmed',skipped:'Skipped',cancelled:'Cancelled'}
const span=(m:number)=>m<1?'Under 1 min':m<60?Math.round(m)+' min':m<1440?(m/60).toFixed(1)+' h':(m/1440).toFixed(1)+' days'
const day=(d:string)=>new Date(d.slice(0,10)+'T00:00:00').toLocaleDateString([],{day:'numeric',month:'short'})
function Stat({label,value,help}:{label:string,value:string|number,help?:string}){
 return <View style={{flexGrow:1,flexBasis:140,gap:2,padding:14,borderRadius:16,backgroundColor:color.card}}><Muted>{label}</Muted><Text style={{fontSize:26,fontWeight:'500',color:color.ink}}>{say(value)}</Text>{!!help&&<Muted>{help}</Muted>}</View>
}
// One measure, one hue. Every bar carries its own number, so nothing depends on colour or hovering.
function Bars({rows}:{rows:{name:string,n:number,note?:string}[]}){
 const top=Math.max(1,...rows.map(r=>r.n))
 return <View style={{gap:10}}>{rows.map(r=><View key={r.name} accessible accessibilityLabel={`${r.name}: ${r.n}${r.note?', '+r.note:''}`} style={{gap:4}}>
 <View style={{flexDirection:'row',justifyContent:'space-between',gap:8}}><Text style={{flex:1,fontSize:15,color:color.ink}}>{r.name}</Text><Text style={{fontSize:15,fontWeight:'600',color:color.ink}}>{r.n+(r.note?' · '+say(r.note):'')}</Text></View>
 <View style={{height:10,width:`${r.n/top*100}%`,minWidth:r.n?4:0,backgroundColor:color.accent,borderTopRightRadius:4,borderBottomRightRadius:4}}/></View>)}</View>
}
function Days({rows}:{rows:{day:string,n:number}[]}){
 const [picked,pick]=useState<number|null>(null)
 const top=Math.max(1,...rows.map(r=>r.n)),at=picked===null?null:rows[picked]
 return <View style={{gap:6}}><Body>{at?`${day(at.day)}: ${at.n}`:`Busiest day: ${Math.max(...rows.map(r=>r.n))}`}</Body>
 <View style={{height:120,flexDirection:'row',alignItems:'flex-end',gap:rows.length>31?1:2,borderBottomWidth:1,borderColor:color.line}}>
 {rows.map((r,i)=><Pressable key={r.day} accessibilityRole="button" accessibilityLabel={`${day(r.day)}: ${r.n}`} onPress={()=>pick(i)} onHoverIn={()=>pick(i)} onHoverOut={()=>pick(null)} style={{flex:1,height:'100%',justifyContent:'flex-end',alignItems:'center'}}>
 <View style={{width:'100%',maxWidth:24,height:`${r.n/top*100}%`,minHeight:r.n?3:0,backgroundColor:color.accent,opacity:picked===null||picked===i?1:.45,borderTopLeftRadius:4,borderTopRightRadius:4}}/></Pressable>)}</View>
 <Row between><Muted>{day(rows[0].day)}</Muted><Muted>{day(rows[rows.length-1].day)}</Muted></Row></View>
}
export default function Reports({client,workspace,role}:Session){
 const [days,choose]=useState(30),[round,again]=useState(0)
 const list=useLoad(async()=>report.parse((await client.rpc('workspace_report',{workspace,days}).throwOnError()).data),workspace+days)
 const r=list.data
 useBar({refresh:()=>{list.reload();again(n=>n+1)},refreshLabel:'Refresh Reports'})
 return <><Row>{[7,30,90].map(d=><Tap key={d} label={`${d} days`} selected={days===d} press={()=>choose(d)}/>)}</Row>
 <Muted raw>{say(role==='owner'?'All leads in this workspace.':'Only leads you can open.')+(r?` ${say('Days follow this time zone:')} ${r.zone.split('/').at(-1)?.replace(/_/g,' ')}`:'')}</Muted>
 {list.failed?<Notice>Could not load reports. Refresh to check your access.</Notice>:!r?<Muted>Loading…</Muted>:<>
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:10}}><Stat label="New leads" value={r.added}/><Stat label="Won from these" value={r.won} help={r.added?Math.round(r.won/r.added*100)+'% of new leads':undefined}/>
 <Stat label="Typical reply time" value={r.median_minutes===null?'No data':span(r.median_minutes)} help="Median, replies by people"/><Stat label="Waiting for a reply" value={r.unanswered} help="Now"/><Stat label="Overdue follow-ups" value={r.overdue} help="Now"/></View>
 <Card><Heading>New leads each day</Heading>{r.added?<Days key={days} rows={r.daily}/>:<Muted>No new leads in this period.</Muted>}</Card>
 <Card><Heading>All leads by stage, now</Heading><Bars rows={r.stages}/></Card>
 <DealReport client={client} workspace={workspace} days={days} round={round}/>
 {!!r.sources.length&&<Card><Heading>New leads by source</Heading><Bars rows={r.sources.map(s=>({name:s.name,n:s.n,note:s.won+' won'}))}/></Card>}
 {!!r.members?.length&&<Card><Heading>Team</Heading>{r.members.map(m=><View key={m.name} style={{gap:2}}><Body strong raw>{m.name}</Body><Muted>{`${m.leads} leads now · ${m.replies} replies · ${m.won} won from new leads`}</Muted></View>)}</Card>}
 {!!r.campaigns&&!!Object.keys(r.campaigns).length&&<Card><Heading>Campaign messages</Heading>{Object.entries(r.campaigns).map(([k,n])=><Body key={k}>{`${sends[k]??k}: ${n}`}</Body>)}<Muted>Delivered and read are not reported in practice mode.</Muted></Card>}
 {!!r.automations&&!!Object.keys(r.automations).length&&<Card><Heading>Automation runs</Heading>{Object.entries(r.automations).map(([k,n])=><Body key={k}>{`${endings[k]??k}: ${n}`}</Body>)}</Card>}</>}</>
}
