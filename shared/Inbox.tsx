import React,{useEffect,useRef,useState} from 'react'
import {draftOf,place} from './drafts'
import {say} from './say'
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
const chat=z.object({thread_id:z.uuid(),lead_name:z.string().nullable(),last_inbound:at,preview:z.string().nullable(),opted_out:z.boolean(),done:z.boolean().default(false),
 lead_id:z.uuid().nullable().default(null),unread:z.number().default(0),last_at:at.optional(),mine:z.boolean().default(false),bot:z.boolean().default(false),progress:z.enum(['failed','delivered','read']).nullable().default(null),state:z.enum(['queued','sending','unknown','sent','cancelled']).nullable().default(null)})
const inbox=z.object({any:z.boolean(),unread:z.number(),more:z.boolean(),chats:z.array(chat),chosen:chat.nullable(),found:z.uuid().nullable()})
const every=15000
type Props=Session & {name:string,open:string,show:(id:string)=>void,lead:string,view:(lead:string)=>void,tell:(unread:number)=>void}
export default function Inbox({client,workspace,role,name,open,show,lead,view,tell}:Props){
 const [search,find]=useState(''),[wanted,pick]=useState<'open'|'unread'|'done'|'free'>('open'),[taken,took]=useState({id:'',name:''})
 const [amount,extend]=useState(50),[words,ask]=useState('')
 // Search shortly after typing stops, so not every letter is a request.
 useEffect(()=>{const timer=setTimeout(()=>ask(search.trim().toLowerCase()),300);return ()=>clearTimeout(timer)},[search])
 const free=useWaiting({client,workspace,role},every),filter=wanted==='free'&&!free.allowed?'open':wanted
 const view_=filter==='free'?'open':filter
 const list=useLoad(async()=>({asked:view_+' '+words,...inbox.parse((await client.rpc('chat_list',{workspace,show:view_,words,amount,chosen:open||null,person:lead||null}).throwOnError()).data)}),[workspace,open,lead,view_,amount,words].join(' '))
 const {busy,problem,act}=useAction(()=>list.reload())
 // Rows of an earlier filter or search are not shown under the new one.
 const fresh=list.data?.asked===view_+' '+words,shown=fresh?list.data!.chats:[]
 // The row that was pressed has the name already, before the server answers.
 const current=[list.data?.chosen,...list.data?.chats??[]].find(c=>c?.thread_id===open)??null,spot=useRef(0)
 const unread=(list.data?.unread??0)-(current?.unread&&!current.done?1:0)
 useEffect(()=>{const timer=setInterval(list.reload,every);return ()=>clearInterval(timer)},[list.reload])
 useEffect(()=>{if(list.data)tell(unread)},[list.data,unread,tell])
 // Coming from a lead: open its conversation once the list is here.
 const found=lead&&list.data?.chats?list.data.found??undefined:undefined
 useEffect(()=>{if(found)show(found)},[found,show])
 const mark=async(done:boolean)=>{
   if(await act(async()=>{await client.rpc('finish_conversation',{workspace,thread:open,seen:current?.last_inbound,done}).throwOnError()}))show('')
   list.reload()
 }
 const chip=(label:string,hint:string,value:typeof filter)=><Tap style={chipSize} label={label} hint={hint} selected={filter===value} press={()=>{pick(value);extend(50)}}/>
 const column=<Screen plain place={spot} top={view_+' '+words} title="Chats" note={name+' · Practice mode'} actions={<IconTap icon="refresh" label="Refresh Chats" press={()=>{list.reload();free.reload()}}/>}>
 {list.failed?<View style={{padding:16}}><Notice>Could not load conversations. Refresh to check your access.</Notice></View>:!list.data?<View style={{padding:16}}><Muted>Loading…</Muted></View>:!list.data.any&&!free.allowed?<Empty title="No conversations yet" help="Messages from leads you can access appear here."/>:<>
 {!!lead&&!found&&<View style={{paddingHorizontal:16,paddingTop:4}}><Notice tone="warn">No recent conversation with this lead. It starts when they message you.</Notice></View>}
 <View style={{paddingHorizontal:16,paddingTop:4}}><Search label="Search conversations" maxLength={100} value={search} onChangeText={text=>{find(text);extend(50)}}/></View>
 <Chips>{chip('All','Show open conversations','open')}{chip(unread?'Unread '+unread:'Unread','Show unread conversations','unread')}{chip('Done','Show done conversations','done')}{free.allowed&&chip(free.items.length?'Unassigned '+free.items.length:'Unassigned','Show chats without an agent','free')}</Chips>
 {filter==='free'?<Waiting client={client} workspace={workspace} role={role} {...free} words={search.trim().toLowerCase()} opened={(id,name)=>{took({id,name});pick('open');show(id)}}/>:<>{!fresh?<View style={{padding:16}}><Muted>Loading…</Muted></View>:!shown.length&&(words?<Empty icon="search" title="No matches" help="Search looks at names, phone numbers and messages."/>:<Empty icon="tasksLine" title={filter==='done'?'Nothing marked as done':'All caught up'}/>)}
 {shown.map(t=>{
   const mark=t.mine&&t.state?markOf(t.state,t.progress):null,unseen=t.unread>0&&t.thread_id!==open,draft=t.thread_id===open?'':draftOf(place(workspace,t.thread_id))?.text.trim()??''
   return <Item key={t.thread_id} avatar title={t.lead_name??'Unlinked conversation'} label={'Open conversation with '+(t.lead_name??say('unlinked contact'))} selected={t.thread_id===open} fresh={unseen} press={()=>show(t.thread_id)}
     detail={draft?<View style={{flexDirection:'row',alignItems:'center',gap:4}}><Text style={{fontSize:14,lineHeight:20,color:color.green}}>{say('Draft:')}</Text><View style={{flex:1,minWidth:0}}><Muted raw lines={1}>{draft}</Muted></View></View>:<View style={{flexDirection:'row',alignItems:'center',gap:4}}>{t.opted_out&&<Text style={{fontSize:14,lineHeight:20,color:color.red}}>{say('Opted out')}</Text>}{mark&&<Icon name={mark.icon} size={17} tint={mark.bad?color.red:mark.seen?color.seen:color.muted}/>}{t.bot&&<Icon name="bot" size={16} tint={color.muted}/>}
       <View style={{flex:1,minWidth:0}}><Muted raw lines={1}>{cleared((t.preview??say('No message preview')).replace(/^\[Picture\]\s*/,'📷 '))}</Muted></View></View>}
     end={<View style={{alignItems:'flex-end',gap:4,alignSelf:'flex-start',paddingTop:4}}><Text style={{fontSize:12,lineHeight:16,color:unseen?color.green:color.muted,fontWeight:unseen?'500':'400'}}>{when(t.last_at??t.last_inbound)}</Text>{unseen&&<Badge count={t.unread}/>}</View>}/>
 })}
 {fresh&&list.data.more&&<View style={{padding:20,alignItems:'center'}}>{amount<500?<Tap label={list.loading?'Loading…':'Load more'} hint="Load more conversations" disabled={list.loading} press={()=>extend(n=>n+50)}/>:<Muted>Showing 500. Use search to find older ones.</Muted>}</View>}</>}</>}
 </Screen>
 const detail=open?<Thread key={open} client={client} workspace={workspace} role={role} id={open} named={current?.lead_name??(taken.id===open?taken.name:null)} title={current?.lead_name??(taken.id===open?taken.name:current||!list.loading?'Unlinked conversation':say('Loading…'))} back={()=>show('')} seen={list.reload} view={current?.lead_id?()=>view(current.lead_id!):undefined} trouble={problem}
   status={current&&<IconTap icon={current.done?'reopen':'tasksLine'} label={current.done?'Reopen conversation':'Mark as done'} disabled={busy} press={()=>void mark(!current.done)}/>}/>:null
 return <Split list={column} detail={detail} empty={<Empty title="Choose a conversation" help="Practice mode. Nothing is sent to WhatsApp."/>}/>
}
