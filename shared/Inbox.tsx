import React,{useEffect,useState} from 'react'
import {View,Text} from 'react-native'
import {z} from 'zod'
import Icon from './Icon'
import Thread from './Thread'
import {Waiting,useWaiting} from './PickUp'
import {Chips,Screen,Split,chipSize} from './Shell'
import {markOf} from './receipts'
import {useAction,useLoad,type Session} from './data'
import {Badge,Empty,IconTap,Item,Muted,Notice,Search,Tap,cleared,color,when} from './ui'

const at=z.iso.datetime({offset:true})
const inbox=z.array(z.object({thread_id:z.uuid(),lead_name:z.string().nullable(),last_inbound:at,preview:z.string().nullable(),opted_out:z.boolean(),done:z.boolean().default(false),
 lead_id:z.uuid().nullable().default(null),unread:z.number().default(0),last_at:at.optional(),mine:z.boolean().default(false),bot:z.boolean().default(false),progress:z.enum(['failed','delivered','read']).nullable().default(null),state:z.enum(['queued','sending','unknown','sent','cancelled']).nullable().default(null)}))
const every=15000
type Props=Session & {name:string,open:string,show:(id:string)=>void,lead:string,view:(lead:string)=>void,tell:(unread:number)=>void}
export default function Inbox({client,workspace,role,name,open,show,lead,view,tell}:Props){
 const [search,find]=useState(''),[wanted,pick]=useState<'open'|'unread'|'done'|'free'>('open'),[taken,took]=useState({id:'',name:''})
 const list=useLoad(async()=>inbox.parse((await client.rpc('demo_inbox',{workspace}).throwOnError()).data),workspace+open)
 const free=useWaiting({client,workspace,role},every),filter=wanted==='free'&&!free.allowed?'open':wanted
 const {busy,problem,act}=useAction(()=>list.reload())
 const threads=list.data??[]
 const current=threads.find(t=>t.thread_id===open)
 const unread=threads.filter(t=>t.unread&&t.thread_id!==open).length
 useEffect(()=>{const timer=setInterval(list.reload,every);return ()=>clearInterval(timer)},[list.reload])
 useEffect(()=>{if(list.data)tell(unread)},[list.data,unread,tell])
 // Coming from a lead: open its conversation once the list is here.
 const found=lead?threads.find(t=>t.lead_id===lead)?.thread_id:undefined
 useEffect(()=>{if(found)show(found)},[found,show])
 const mark=async(done:boolean)=>{
   if(await act(async()=>{await client.rpc('finish_conversation',{workspace,thread:open,seen:current?.last_inbound,done}).throwOnError()}))show('')
   list.reload()
 }
 const words=search.trim().toLowerCase()
 const shown=threads.filter(t=>t.done===(filter==='done')&&(filter!=='unread'||t.unread>0)&&(!words||(t.lead_name??'').toLowerCase().includes(words)||(t.preview??'').toLowerCase().includes(words)))
 const chip=(label:string,hint:string,value:typeof filter)=><Tap style={chipSize} label={label} hint={hint} selected={filter===value} press={()=>pick(value)}/>
 const column=<Screen plain title="Chats" note={name+' · Practice mode'} actions={<IconTap icon="refresh" label="Refresh Chats" press={()=>{list.reload();free.reload()}}/>}>
 {list.failed?<View style={{padding:16}}><Notice>Could not load conversations. Refresh to check your access.</Notice></View>:!list.data?<View style={{padding:16}}><Muted>Loading…</Muted></View>:!threads.length&&!free.allowed?<Empty title="No conversations yet" help="Messages from leads you can access appear here."/>:<>
 {!!lead&&!found&&<View style={{paddingHorizontal:16,paddingTop:4}}><Notice tone="warn">No recent conversation with this lead. It starts when they message you.</Notice></View>}
 <View style={{paddingHorizontal:16,paddingTop:4}}><Search label="Search conversations" value={search} onChangeText={find}/></View>
 <Chips>{chip('All','Show open conversations','open')}{chip(unread?'Unread '+unread:'Unread','Show unread conversations','unread')}{chip('Done','Show done conversations','done')}{free.allowed&&chip(free.items.length?'Unassigned '+free.items.length:'Unassigned','Show chats without an agent','free')}</Chips>
 {filter==='free'?<Waiting client={client} workspace={workspace} role={role} {...free} words={words} opened={(id,name)=>{took({id,name});pick('open');show(id)}}/>:<>{!shown.length&&(words?<Empty icon="search" title="No matches" help="Search covers the latest 50 conversations."/>:<Empty icon="tasksLine" title={filter==='done'?'Nothing marked as done':'All caught up'}/>)}
 {shown.map(t=>{
   const mark=t.mine&&t.state?markOf(t.state,t.progress):null,fresh=t.unread>0&&t.thread_id!==open
   return <Item key={t.thread_id} avatar title={t.lead_name??'Unlinked conversation'} label={'Open conversation with '+(t.lead_name??'unlinked contact')} selected={t.thread_id===open} fresh={fresh} press={()=>show(t.thread_id)}
     detail={<View style={{flexDirection:'row',alignItems:'center',gap:4}}>{t.opted_out&&<Text style={{fontSize:14,lineHeight:20,color:color.red}}>Opted out</Text>}{mark&&<Icon name={mark.icon} size={17} tint={mark.bad?color.red:mark.seen?color.seen:color.muted}/>}{t.bot&&<Icon name="bot" size={16} tint={color.muted}/>}
       <View style={{flex:1,minWidth:0}}><Muted lines={1}>{cleared(t.preview??'No message preview')}</Muted></View></View>}
     end={<View style={{alignItems:'flex-end',gap:4,alignSelf:'flex-start',paddingTop:4}}><Text style={{fontSize:12,lineHeight:16,color:fresh?color.green:color.muted,fontWeight:fresh?'500':'400'}}>{when(t.last_at??t.last_inbound)}</Text>{fresh&&<Badge count={t.unread}/>}</View>}/>
 })}
 <View style={{padding:20,alignItems:'center'}}><Muted>Latest 50 conversations you can open</Muted></View></>}</>}
 </Screen>
 const detail=open?<Thread key={open} client={client} workspace={workspace} role={role} id={open} named={current?.lead_name??(taken.id===open?taken.name:null)} title={current?.lead_name??(taken.id===open?taken.name:'Unlinked conversation')} back={()=>show('')} seen={list.reload} view={current?.lead_id?()=>view(current.lead_id!):undefined} trouble={problem}
   status={current&&<IconTap icon={current.done?'reopen':'tasksLine'} label={current.done?'Reopen conversation':'Mark as done'} disabled={busy} press={()=>void mark(!current.done)}/>}/>:null
 return <Split list={column} detail={detail} empty={<Empty title="Choose a conversation" help="Practice mode. Nothing is sent to WhatsApp."/>}/>
}
