import React from 'react'
import {Text,View} from 'react-native'
import {z} from 'zod'
import Icon from './Icon'
import {Bar,meter} from './Usage'
import {useLoad,type Session} from './data'
import HomeDay from './HomeDay'
import DaySummary from './DaySummary'
import {useBar} from './Shell'
import {Body,Card,Heading,Item,Muted,Notice,Row,Tap,color} from './ui'
import {say} from './say'

const count=z.number().int().nonnegative()
const steps=['fields','team','lead','template','automation','approved'] as const
const overview=z.object({waiting:count.nullable(),overdue:count,due:count,fresh:count,setup:z.record(z.enum(steps),z.boolean()).nullable(),sending:meter.nullable()})
const guide:Record<typeof steps[number],[string,string,string]>={
 fields:['Set your pipeline and fields','Stages and what you store about leads','Pipeline and fields'],team:['Invite your team','Agents, managers and analysts','Team'],
 lead:['Add your first lead','Use made-up details','Leads'],template:['Get a message template approved','Approval is simulated','Templates'],
 automation:['Turn on an automation','Answer and follow up by itself','Automations'],approved:['Get your workspace approved','Ask under Account in More','More']}
const list={padding:0,paddingVertical:8,gap:0},inset={paddingHorizontal:16,paddingVertical:8}
export default function Home({client,workspace,role,go}:Session & {go:(page:string)=>void}){
 const page=useLoad(async()=>overview.parse((await client.rpc('home_overview',{workspace}).throwOnError()).data),workspace),h=page.data
 useBar({refresh:page.reload,refreshLabel:'Refresh Home'})
 if(page.failed)return <Notice>Could not load Home. Refresh to check your access.</Notice>
 if(!h)return <Muted>Loading…</Muted>
 const today:[string,number|null,string][]=[['Chats waiting for a reply',h.waiting,'Chats'],['Overdue follow-ups',h.overdue,'Tasks'],['Follow-ups due today',h.due,'Tasks'],['New leads today',h.fresh,'Leads']]
 const setup=h.setup,done=setup?steps.filter(s=>setup[s]).length:0
 return <><HomeDay client={client} workspace={workspace} round={h.fresh+' '+h.waiting+' '+h.due} go={go}/><Card style={list}><View style={inset}><Heading>Chats and leads</Heading></View>
 {today.map(([label,n,to])=>n!==null&&<Item key={label} title={label} label={`${label}: ${n}`} press={()=>go(to)} end={<Text style={{fontSize:22,lineHeight:28,fontWeight:'600',color:!n?color.muted:label.startsWith('Overdue')?color.red:color.ink}}>{n}</Text>}/>)}</Card>
 {(role==='owner'||role==='manager')&&<DaySummary client={client} workspace={workspace} round={h.fresh+' '+h.waiting}/>}
 {h.sending&&<Card><Row between><Heading>Messages today</Heading><Body strong>{h.sending.left+' left'}</Body></Row>
 {h.sending.limit!==null&&<Bar used={h.sending.used} held={h.sending.held} limit={h.sending.limit}/>}
 <Muted>{`${h.sending.used} used · ${h.sending.held} on hold · ${h.sending.limit===null?'limit not set':'limit '+h.sending.limit}`}</Muted><Row><Tap label="See usage" press={()=>go('Usage')}/></Row></Card>}
 {setup&&done<steps.length&&<Card style={list}><View style={inset}><Row between><Heading>Get started</Heading><Muted>{`${done} of ${steps.length} done`}</Muted></Row></View>
 {steps.map(s=><Item key={s} icon={setup[s]?'tasks':'circle'} title={guide[s][0]} label={say(guide[s][0])+', '+say(setup[s]?'done':'to do')} detail={setup[s]?'Done':guide[s][1]} press={()=>go(guide[s][2])}/>)}
 <View style={[inset,{flexDirection:'row',gap:20,alignItems:'center',minHeight:60}]}><Icon name="clock" tint={color.muted}/><View style={{flex:1,minWidth:0}}><Body>Connect WhatsApp</Body><Muted>Later, not needed for practice</Muted></View></View></Card>}</>
}
