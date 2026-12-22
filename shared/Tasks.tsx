import React from 'react'
import {View,Text,Pressable} from 'react-native'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {dueText,late,openTasks} from './crm'
import {Card,Empty,Heading,Muted,Notice,Row,Tap,Title,color} from './ui'

export default function Tasks({client,workspace,role,denied,open}:Scope & {open:(lead:string)=>void}){
 const {busy,problem,act}=useAction(denied)
 const list=useLoad(async()=>openTasks.parse((await client.rpc('open_tasks',{workspace}).throwOnError()).data),workspace)
 const finish=(task:string,expected:number)=>void act(async()=>{await client.rpc('finish_task',{workspace,task,expected,done:true}).throwOnError()}).then(list.reload)
 const midnight=new Date();midnight.setHours(24,0,0,0)
 const tasks=list.data??[]
 const groups:[string,typeof tasks][]=[['Overdue',tasks.filter(t=>late(t.due_at))],['Today',tasks.filter(t=>!late(t.due_at)&&new Date(t.due_at)<midnight)],['Upcoming',tasks.filter(t=>new Date(t.due_at)>=midnight)]]
 return <><Row between><Title>Tasks</Title><Tap label="Refresh" hint="Refresh Tasks" tone="quiet" press={list.reload}/></Row>
 {!!problem&&<Notice>{problem}</Notice>}
 {list.failed?<Notice>Could not load tasks. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!tasks.length?<Empty title="Nothing to follow up" help="Open a lead and add a follow-up."/>:
 groups.filter(g=>g[1].length).map(([name,rows])=><View key={name} style={{gap:8}}><Heading>{`${name} (${rows.length})`}</Heading>
 <Card style={{padding:0,gap:0,overflow:'hidden'}}>{rows.map((t,i)=><View key={t.id} style={{flexDirection:'row',alignItems:'center',gap:10,padding:12,borderTopWidth:i?1:0,borderColor:color.line}}>
 <Pressable accessibilityRole="button" accessibilityLabel={'Open lead '+t.lead_name+' for '+t.title} onPress={()=>open(t.lead_id)} style={{flex:1,gap:2,minHeight:44,justifyContent:'center'}}>
 <Text style={{fontSize:16,fontWeight:'600',color:color.ink}}>{t.title}</Text><Muted lines={1}>{t.lead_name}</Muted><Text style={{fontSize:13,color:late(t.due_at)?color.red:color.amber}}>{dueText(t.due_at)}</Text></Pressable>
 {role!=='analyst'&&<Tap label="Done" hint={'Mark done '+t.title} disabled={busy} press={()=>finish(t.id,t.version)}/>}</View>)}</Card></View>)}
 {tasks.length===100&&<Muted>Showing the 100 most urgent tasks.</Muted>}</>
}
