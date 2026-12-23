import React from 'react'
import {View,Text} from 'react-native'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {dueText,late,openTasks} from './crm'
import {say} from './say'
import {Screen,Told} from './Shell'
import {Empty,Heading,IconTap,Item,Muted,Notice,color} from './ui'

export default function Tasks({client,workspace,role,denied,open}:Scope & {open:(lead:string)=>void}){
 const {busy,problem,act}=useAction(denied)
 const list=useLoad(async()=>openTasks.parse((await client.rpc('open_tasks',{workspace}).throwOnError()).data),workspace)
 const finish=(task:string,expected:number)=>void act(async()=>{await client.rpc('finish_task',{workspace,task,expected,done:true}).throwOnError()}).then(list.reload)
 const midnight=new Date();midnight.setHours(24,0,0,0)
 // The server sends the 100 most urgent, so the last group can have more.
 const tasks=list.data??[],cut=tasks.length===100
 const groups:[string,typeof tasks][]=[['Overdue',tasks.filter(t=>late(t.due_at))],['Today',tasks.filter(t=>!late(t.due_at)&&new Date(t.due_at)<midnight)],['Upcoming',tasks.filter(t=>new Date(t.due_at)>=midnight)]]
 return <Screen plain title="Tasks" note="Follow-ups for your leads" actions={<IconTap icon="refresh" label="Refresh Tasks" press={list.reload}/>}>
 <View style={{width:'100%',maxWidth:760,alignSelf:'center'}}>{!!problem&&<Told>{problem}</Told>}
 {list.failed?<View style={{padding:16}}><Notice>Could not load tasks. Refresh to check your access.</Notice></View>:!list.data?<View style={{padding:16}}><Muted>Loading…</Muted></View>:!tasks.length?<Empty icon="tasksLine" title="Nothing to follow up" help="Open a lead and add a follow-up."/>:
 groups.filter(g=>g[1].length).map(([name,rows],i,all)=><View key={name}><View style={{paddingHorizontal:16,paddingTop:16,paddingBottom:4}}><Heading raw>{say(`${name} (${rows.length})`).replace(')',cut&&i===all.length-1?'+)':')')}</Heading></View>
 {rows.map(t=><View key={t.id} style={{flexDirection:'row',alignItems:'center',paddingLeft:6}}>{role!=='analyst'&&<IconTap icon="circle" label={'Mark done '+t.title} tint={color.green} disabled={busy} press={()=>finish(t.id,t.version)}/>}
 <View style={{flex:1,minWidth:0}}><Item raw title={t.title} label={'Open lead '+t.lead_name+' for '+t.title} press={()=>open(t.lead_id)} detail={<><Muted lines={1} raw>{t.lead_name}</Muted><Text style={{fontSize:13,color:late(t.due_at)?color.red:color.amber}}>{dueText(t.due_at)}</Text></>}/></View></View>)}</View>)}
 {cut&&<View style={{padding:16}}><Muted>Showing the 100 most urgent tasks.</Muted></View>}</View></Screen>
}
