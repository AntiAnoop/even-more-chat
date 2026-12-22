import React,{useState} from 'react'
import {View,Text,Pressable,useWindowDimensions} from 'react-native'
import {z} from 'zod'
import Thread from './Thread'
import {wide} from './Shell'
import {useAction,useLoad,type Session} from './data'
import {Avatar,Card,Empty,Field,Muted,Notice,Pill,Row,Tap,Title,cleared,color,when} from './ui'

const inbox=z.array(z.object({thread_id:z.uuid(),lead_name:z.string().nullable(),last_inbound:z.iso.datetime({offset:true}),preview:z.string().nullable(),opted_out:z.boolean(),done:z.boolean().default(false)}))
export default function Inbox({client,workspace,open,show}:Session & {open:string,show:(id:string)=>void}){
 const split=useWindowDimensions().width>=wide+200
 const [search,find]=useState(''),[finished,pick]=useState(false)
 const list=useLoad(async()=>inbox.parse((await client.rpc('demo_inbox',{workspace}).throwOnError()).data),workspace+(split?'':open))
 const {busy,problem,act}=useAction(()=>list.reload())
 const threads=list.data??[]
 const current=threads.find(t=>t.thread_id===open)
 const mark=async(done:boolean)=>{
   if(await act(async()=>{await client.rpc('finish_conversation',{workspace,thread:open,seen:current?.last_inbound,done}).throwOnError()}))show('')
   list.reload()
 }
 const status=current&&<>{!!problem&&<Notice>{problem}</Notice>}<Row>{current.done&&<Pill label="Done"/>}<Tap label={current.done?'Reopen conversation':'Mark as done'} disabled={busy} press={()=>void mark(!current.done)}/></Row></>
 const detail=open?<Thread key={open} client={client} workspace={workspace} id={open} title={current?.lead_name??'Unlinked conversation'} back={()=>show('')} status={status}/>:null
 if(detail&&!split)return detail
 const words=search.trim().toLowerCase()
 const shown=threads.filter(t=>t.done===finished&&(!words||(t.lead_name??'').toLowerCase().includes(words)||(t.preview??'').toLowerCase().includes(words)))
 const column=<View style={{gap:12,flex:split?2:undefined}}>
 <Row between><Title>Inbox</Title><Tap label="Refresh" hint="Refresh Inbox" tone="quiet" press={list.reload}/></Row>
 {list.failed?<Notice>Could not load conversations. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!threads.length?<Empty title="No conversations yet" help="Messages from leads you can access appear here."/>:<>
 <Field label="Search conversations" value={search} onChangeText={find} placeholder="Name or latest message" autoCapitalize="none"/>
 <Row><Tap label="Open" hint="Show open conversations" selected={!finished} press={()=>pick(false)}/><Tap label="Done" hint="Show done conversations" selected={finished} press={()=>pick(true)}/></Row>
 {!shown.length&&(words?<Empty title="No matches" help="Search covers the latest 50 conversations."/>:<Empty title={finished?'Nothing marked as done':'All caught up'}/>)}
 {!!shown.length&&<Card style={{padding:0,gap:0,overflow:'hidden'}}>{shown.map((t,i)=>{
   const name=t.lead_name??'Unlinked conversation'
   return <Pressable key={t.thread_id} accessibilityRole="button" accessibilityLabel={'Open conversation with '+(t.lead_name??'unlinked contact')} onPress={()=>show(t.thread_id)}
     style={({pressed})=>({flexDirection:'row',gap:12,padding:14,alignItems:'center',borderTopWidth:i?1:0,borderColor:color.line,backgroundColor:pressed||t.thread_id===open?color.soft:color.white})}>
   <Avatar name={name}/>
   <View style={{flex:1,gap:3}}>
   <View style={{flexDirection:'row',gap:8,justifyContent:'space-between'}}><Text numberOfLines={1} style={{flex:1,fontSize:16,fontWeight:'600',color:color.ink}}>{name}</Text><Muted>{when(t.last_inbound)}</Muted></View>
   <Muted lines={1}>{cleared(t.preview??'No message preview')}</Muted>
   {t.opted_out&&<Pill tone="bad" label="Opted out"/>}
   </View></Pressable>
 })}</Card>}
 <Muted>Latest 50 synthetic conversations you can access</Muted></>}
 </View>
 if(!split)return column
 return <View style={{flexDirection:'row',gap:24,alignItems:'flex-start'}}>{column}<View style={{flex:3}}>{detail??<Empty title="Choose a conversation"/>}</View></View>
}
