import React,{useState,useEffect,useRef} from 'react'
import {Platform,Pressable,ScrollView,Text,TextInput,View,type ScrollViewInstance} from 'react-native'
import Icon from './Icon'
import Wallpaper from './Wallpaper'
import {Screen,useWide} from './Shell'
import {useSafe} from './safe'
import {marks} from './receipts'
import {Avatar,IconTap,Muted,Notice,Pill,Row,Tap,cleared,color} from './ui'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {useAction} from './data'
import {NoteBubble,NoteComposer,inOrder,notes,notesBefore} from './Notes'

const thread=z.object({
 notes,more:z.boolean().default(false),can_settle:z.boolean().default(false),
 reply:z.enum(['open','opted_out','disabled','window_closed']),
 items:z.array(z.object({id:z.uuid(),direction:z.enum(['in','out']),body:z.string(),bot:z.boolean().default(false),at:z.iso.datetime({offset:true}),
   state:z.enum(['queued','sending','unknown','sent','cancelled']).nullable()}))
})
const outcomes=z.enum(['queued','sending','unknown','sent','cancelled','blocked','conflict','disabled','tenant_limit','global_limit'])
type Data=z.infer<typeof thread>
const closed={
 opted_out:'This contact opted out. Replies are blocked.',
 disabled:'This number is disabled. Replies are blocked.',
 window_closed:'The 24-hour reply window has closed. An approved template is needed, which is not available yet.'
}
const refused:Partial<Record<z.infer<typeof outcomes>,string>>={
 blocked:'Replies to this contact are blocked. Your draft was not sent.',
 conflict:'This reply could not be matched to your draft. Check the conversation before sending again.',
 disabled:'Replies are turned off for now. Your draft was not sent.',
 tenant_limit:'This workspace reached its daily reply limit, which resets at midnight UTC. Your draft was not sent.',
 global_limit:'Shared reply capacity is full. Try again later. Your draft was not sent.'
}
const POLLS=20,CALM=10000
// Correlation only, never a credential. Math.random is adequate for a retry key.
function requestId(){
 return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g,()=>Math.floor(Math.random()*16).toString(16))
}
const key=(m:Data['items'][number])=>m.direction+m.id
// Older pages stay on screen, unless so much arrived that a gap would be hidden.
function join(old:Data|null,next:Data):Data{
 const fresh=new Set(next.items.map(key))
 if(!old||!old.items.some(m=>fresh.has(key(m))))return next
 const before=old.items.filter(m=>!fresh.has(key(m)))
 return {...next,items:[...before,...next.items],notes:before.length?[...notesBefore(old.notes,next.items[0].at),...next.notes]:next.notes,more:before.length?old.more:next.more}
}
const dayName=(at:string)=>{const d=new Date(at),n=Math.round((new Date().setHours(0,0,0,0)-new Date(at).setHours(0,0,0,0))/864e5);return n===0?'Today':n===1?'Yesterday':d.toLocaleDateString([],{day:'numeric',month:'long',year:'numeric'})}
type Props={client:SupabaseClient,workspace:string,id:string,title:string,back:()=>void,seen:()=>void,view?:()=>void,status?:React.ReactNode,trouble:string}
export default function Thread({client,workspace,id,title,back,seen,view,status,trouble}:Props){
 const [data,setData]=useState<Data|null>(null)
 const [draft,edit]=useState(''),[notice,warn]=useState(''),[sending,lock]=useState(false)
 const [round,reload]=useState(0)
 // Kept until the server gives a definite answer, so retrying cannot queue twice.
 const pending=useRef<{id:string,body:string}|null>(null)
 const [unconfirmed,hold]=useState(false)
 const polls=useRef(0),alive=useRef(true),anew=useRef(false),read=useRef<string|null>(null),tail=useRef<string|null>(null),onSeen=useRef(seen)
 onSeen.current=seen
 const side=useWide(),edge=useSafe()
 const scroller=useRef<ScrollViewInstance>(null),place=useRef({height:0,y:0,view:0,follow:true,older:false}),[tall,grow]=useState(24)
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
 useEffect(()=>{
   let active=true,timer:ReturnType<typeof setTimeout>|undefined
   async function load(){
     try{
       const result=await client.rpc('demo_thread',{workspace,thread:id}).throwOnError()
       if(!active)return
       const next=thread.parse(result.data)
       const again=anew.current;anew.current=false;setData(old=>join(again?null:old,next))
       const moving=next.items.some(i=>i.state==='queued'||i.state==='sending')
       timer=setTimeout(()=>void load(),moving&&polls.current++<POLLS?3000:CALM)
       // The chat list shows the latest message and its status, so it follows along.
       const end=next.items.at(-1),state=end?key(end)+end.state:''
       if(state!==tail.current){if(tail.current!==null)onSeen.current();tail.current=state}
       // Opening a chat, or a new message arriving while it is open, counts as reading it.
       const latest=next.items.filter(i=>i.direction==='in').at(-1)?.id??''
       if(latest!==read.current){
         read.current=latest
         void client.rpc('mark_seen',{workspace,thread:id}).then(({error})=>{if(!error)onSeen.current()})
       }
     }catch{
       // Hide messages when access can no longer be confirmed.
       if(active){setData(null);warn('Could not load this conversation. Refresh to check your access.')}
     }
   }
   void load()
   return ()=>{active=false;clearTimeout(timer)}
 },[client,workspace,id,round])
 const {busy,problem,act}=useAction(refresh)
 const [asking,ask]=useState('')
 const older=()=>void act(async()=>{
   const first=data?.items[0]
   if(!first)return
   const page=thread.parse((await client.rpc('demo_thread',{workspace,thread:id,before:first.at,before_id:first.id}).throwOnError()).data)
   place.current.older=true
   if(alive.current)setData(now=>now&&now.items[0]?.id===first.id?{...now,items:[...page.items,...now.items],notes:[...page.notes,...now.notes],more:page.more}:now)
 })
 const settle=async(reply:string,sent:boolean)=>{
   await act(async()=>{await client.rpc('settle_reply',{workspace,thread:id,reply,was_sent:sent}).throwOnError()})
   if(alive.current){ask('');polls.current=0;reload(n=>n+1)}
 }
 function refresh(){polls.current=0;warn('');reload(n=>n+1)}
 async function send(){
   if(sending)return
   const attempt=pending.current??{id:requestId(),body:draft.trim()}
   if(!attempt.body)return
   pending.current=attempt
   lock(true);warn('');place.current.follow=true
   try{
     const result=await client.rpc('demo_reply',{workspace,thread:id,request:attempt.id,message:attempt.body}).throwOnError()
     const outcome=outcomes.parse(result.data)
     if(!alive.current)return
     pending.current=null;hold(false)
     const problem=refused[outcome]
     if(!problem)edit('')
     refresh()
     if(problem)warn(problem)
   }catch(error){
     if(!alive.current)return
     // A coded error is a database or API refusal, so nothing was queued.
     // Without a code the response was lost and the outcome is unknown.
     if(error instanceof Object&&'code' in error&&error.code){
       pending.current=null;hold(false)
       refresh()
       warn('Reply refused. Your access may have changed. Your draft was not sent.')
     }else{hold(true);warn('No confirmation received. Check again to retry safely. The same reply will not be queued twice.')}
   }finally{if(alive.current)lock(false)}
 }
 // Follow new messages at the bottom. Stay put when older ones are added above, or while reading further up.
 function resized(height:number){
   const p=place.current
   if(p.older){p.older=false;scroller.current?.scrollTo({y:p.y+height-p.height,animated:false})}
   else if(p.follow)scroller.current?.scrollToEnd({animated:false})
   p.height=height
 }
 const where={client,workspace,thread:id,changed:refresh},[noting,jot]=useState(false)
 const removed=(gone:string)=>{setData(now=>now&&{...now,notes:now.notes.filter(n=>n.id!==gone)});refresh()}
 const items=inOrder(data?.items??[],data?.notes??[]),ready=!!draft.trim()||unconfirmed
 const chip=(text:string)=><View style={{alignSelf:'center',paddingHorizontal:12,paddingVertical:5,borderRadius:8,marginVertical:6,backgroundColor:color.them}}><Text style={{fontSize:12,color:color.muted,textAlign:'center'}}>{text}</Text></View>
 const hero=<Pressable accessibilityRole={view?'button':undefined} accessibilityLabel={view?'View lead':undefined} disabled={!view} onPress={view} style={{flex:1,minWidth:0,flexDirection:'row',alignItems:'center',gap:10}}><Avatar name={title} size={40}/>
 <View style={{flex:1,minWidth:0}}><Text accessibilityRole="header" numberOfLines={1} style={{fontSize:17,fontWeight:'600',color:color.ink}}>{title}</Text>{data?.reply==='opted_out'?<Pill tone="bad" label="Opted out"/>:!!view&&<Text style={{fontSize:13,color:color.muted}}>Tap to view lead</Text>}</View></Pressable>
 const jotter=<IconTap icon="note" label="Add a team note" size={48} disabled={noting} press={()=>jot(true)}/>
 const again=<Tap tone="primary" label="Check again" press={()=>void send()} disabled={sending}/>
 const footer=<View style={{padding:8,paddingBottom:8+edge.bottom,gap:8,backgroundColor:color.wall}}>
 {[notice,problem,trouble].filter(Boolean).map(text=><Notice key={text}>{text}</Notice>)}
 <NoteComposer open={noting} show={jot} hidden={!data} {...where}/>
 {!data?unconfirmed&&again:data.reply!=='open'?<View style={{flexDirection:'row',alignItems:'center',gap:4}}>{view&&jotter}<View style={{flex:1,minWidth:0}}><Notice tone="warn">{closed[data.reply]}</Notice></View></View>:<View style={{flexDirection:'row',alignItems:'flex-end',gap:4}}>{view&&jotter}
 <View style={{flex:1,minWidth:0,minHeight:48,justifyContent:'center',borderRadius:24,paddingHorizontal:18,backgroundColor:color.them}}>
 <TextInput accessibilityLabel="Reply" placeholder="Message" placeholderTextColor={color.muted} multiline maxLength={4096} editable={!sending&&!unconfirmed} value={draft} onChangeText={text=>{edit(text);if(!text)grow(24)}}
   onContentSizeChange={e=>grow(Math.min(132,Math.max(24,e.nativeEvent.contentSize.height)))} onKeyPress={e=>{const key=e.nativeEvent as unknown as {key:string,shiftKey?:boolean,isComposing?:boolean};if(Platform.OS==='web'&&side&&key.key==='Enter'&&!key.shiftKey&&!key.isComposing){e.preventDefault();if(ready)void send()}}}
   style={{height:draft?tall:24,marginVertical:12,padding:0,fontSize:16,lineHeight:22,color:color.ink,outlineWidth:0,textAlignVertical:'center'}}/></View>
 {unconfirmed?again:<IconTap icon={sending?'clock':'send'} label="Send reply" size={48} tint={color.onGreen} back={color.green} disabled={sending||!ready} press={()=>void send()}/>}</View>}
 </View>
 return <Screen title={title} hero={hero} back={back} backLabel="Back to Chats" fixed actions={<>{status}<IconTap icon="refresh" label="Refresh messages" press={()=>{anew.current=true;refresh()}} disabled={sending}/></>} footer={footer}>
 <View style={{flex:1,backgroundColor:color.wall}}><Wallpaper tint={color.ink}/>
 <ScrollView ref={scroller} style={{flex:1}} keyboardShouldPersistTaps="handled" scrollEventThrottle={50} contentContainerStyle={{paddingVertical:8,paddingHorizontal:side?'7%':12}} onContentSizeChange={(_,height)=>resized(height)}
   onLayout={()=>{if(place.current.follow)scroller.current?.scrollToEnd({animated:false})}} onScroll={e=>{const {contentOffset,contentSize,layoutMeasurement}=e.nativeEvent;place.current.y=contentOffset.y;place.current.follow=contentSize.height-contentOffset.y-layoutMeasurement.height<80}}>
 {!data?!notice&&<Muted>Loading…</Muted>:<>
 {chip('Practice mode. Messages here are simulated and never reach WhatsApp.')}
 {!items.length&&chip('No messages yet.')}
 {data.more&&<View style={{alignSelf:'center',marginVertical:6}}><Tap label={busy?'Loading…':'Load older messages'} disabled={busy} press={older}/></View>}
 {items.map((m,i)=>{
   const last=items[i-1],day=dayName(m.at),fresh=!last||dayName(last.at)!==day
   if('note' in m)return <React.Fragment key={m.note.id}>{fresh&&chip(day)}<NoteBubble note={m.note} removed={removed} {...where}/></React.Fragment>
   const first=fresh||'note' in last||last.direction!==m.direction||last.bot!==m.bot
   return <React.Fragment key={key(m)}>{fresh&&chip(day)}<Bubble m={m} first={first}>
   {m.state==='unknown'&&data.can_settle&&(asking!==m.id?<Row><Tap label="Settle this reply" disabled={busy} press={()=>ask(m.id)}/></Row>:<>
   <Muted>Check with the customer first. This only records the answer and sends nothing.</Muted>
   <Row><Tap label="They got it" disabled={busy} press={()=>void settle(m.id,true)}/><Tap label="They did not" disabled={busy} press={()=>void settle(m.id,false)}/><Tap label="Cancel" tone="quiet" disabled={busy} press={()=>ask('')}/></Row></>)}
   </Bubble></React.Fragment>
 })}</>}
 </ScrollView></View></Screen>
}
function Bubble({m,first,children}:{m:Data['items'][number],first:boolean,children:React.ReactNode}){
 const mine=m.direction==='out',back=mine?color.mine:color.them,mark=m.state&&marks[m.state]
 const time=new Date(m.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})
 return <View style={{alignSelf:mine?'flex-end':'flex-start',maxWidth:'82%',marginTop:first?8:2,borderRadius:12,borderTopRightRadius:mine&&first?0:12,borderTopLeftRadius:!mine&&first?0:12,paddingHorizontal:10,paddingVertical:6,gap:4,backgroundColor:back,shadowColor:'#000',shadowOpacity:.1,shadowRadius:1,shadowOffset:{width:0,height:1},elevation:1}}>
 {first&&<View aria-hidden style={{position:'absolute',top:0,[mine?'right':'left']:-8,width:0,height:0,borderTopWidth:10,borderTopColor:back,borderLeftWidth:mine?0:8,borderRightWidth:mine?8:0,borderLeftColor:'transparent',borderRightColor:'transparent'}}/>}
 {m.bot&&first&&<Text style={{fontSize:13,fontWeight:'600',color:color.green}}>Bot</Text>}
 <View><Text selectable style={{fontSize:16,lineHeight:21,color:color.ink}}>{cleared(m.body)}<Text>{'\u00a0'.repeat(mark?23:18)}</Text></Text>
 <View style={{position:'absolute',right:0,bottom:-2,flexDirection:'row',alignItems:'center',gap:3}}><Text style={{fontSize:11,color:color.muted}}>{time}</Text>
 {mark&&<View accessible accessibilityRole="image" accessibilityLabel={mark.label}><Icon name={mark.icon} size={15} tint={mark.bad?color.red:color.muted}/></View>}</View></View>
 {mark?.bad&&<Text style={{fontSize:13,fontWeight:'600',color:color.red}}>{mark.label}</Text>}{children}</View>
}
