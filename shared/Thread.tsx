import React,{useState,useEffect,useRef} from 'react'
import {View,Text} from 'react-native'
import {Body,Field,Muted,Notice,Pill,Row,Tap,Title,cleared,color} from './ui'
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
const labels={
 queued:'Queued',
 sending:'Sending',
 sent:'Accepted by simulator · delivery not reported',
 unknown:'Not confirmed · do not resend',
 cancelled:'Not sent'
}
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
const POLLS=20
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
type Props={client:SupabaseClient,workspace:string,id:string,title:string,back:()=>void,status?:React.ReactNode}
export default function Thread({client,workspace,id,title,back,status}:Props){
 const [data,setData]=useState<Data|null>(null)
 const [draft,edit]=useState(''),[notice,warn]=useState(''),[sending,lock]=useState(false)
 const [round,reload]=useState(0)
 // Kept until the server gives a definite answer, so retrying cannot queue twice.
 const pending=useRef<{id:string,body:string}|null>(null)
 const [unconfirmed,hold]=useState(false)
 const polls=useRef(0),alive=useRef(true)
 useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
 useEffect(()=>{
   let active=true,timer:ReturnType<typeof setTimeout>|undefined
   async function load(){
     try{
       const result=await client.rpc('demo_thread',{workspace,thread:id}).throwOnError()
       if(!active)return
       const next=thread.parse(result.data)
       setData(old=>join(old,next))
       const moving=next.items.some(i=>i.state==='queued'||i.state==='sending')
       if(moving&&polls.current++<POLLS)timer=setTimeout(()=>void load(),3000)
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
   if(alive.current)setData(now=>now&&now.items[0]?.id===first.id?{...now,items:[...page.items,...now.items],notes:[...page.notes,...now.notes],more:page.more}:now)
 })
 const settle=async(reply:string,sent:boolean)=>{
   await act(async()=>{await client.rpc('settle_reply',{workspace,thread:id,reply,was_sent:sent}).throwOnError()})
   if(alive.current){ask('');polls.current=0;reload(n=>n+1)}
 }
 const place={client,workspace,thread:id,changed:refresh}
 const removed=(gone:string)=>{setData(now=>now&&{...now,notes:now.notes.filter(n=>n.id!==gone)});refresh()}
 function refresh(){polls.current=0;warn('');reload(n=>n+1)}
 async function send(){
   if(sending)return
   const attempt=pending.current??{id:requestId(),body:draft.trim()}
   if(!attempt.body)return
   pending.current=attempt
   lock(true);warn('')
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
 return <View style={{gap:12}}>
 <Row between><Tap label="Back to Chats" press={back}/><Tap label="Refresh messages" tone="quiet" press={refresh} disabled={sending}/></Row>
 <Row><Title>{title}</Title>{data?.reply==='opted_out'&&<Pill tone="bad" label="Opted out"/>}</Row>
 {status}
 {!!notice&&<Notice>{notice}</Notice>}
 {!!problem&&<Notice>{problem}</Notice>}
 {!data?!notice&&<Muted>Loading…</Muted>:<>
 {!data.items.length&&<Body>No messages yet.</Body>}
 {data.more&&<Tap label={busy?'Loading…':'Load older messages'} disabled={busy} press={older}/>}
 {inOrder(data.items,data.notes).map(m=>{
   if('note' in m)return <NoteBubble key={m.note.id} note={m.note} removed={removed} {...place}/>
   const mine=m.direction==='out'
   return <View key={m.direction+m.id} style={{alignSelf:mine?'flex-end':'flex-start',maxWidth:'86%',padding:12,borderRadius:16,borderBottomRightRadius:mine?4:16,borderBottomLeftRadius:mine?16:4,gap:4,backgroundColor:mine?color.mine:color.white,borderWidth:1,borderColor:color.line}}>
   <Body>{cleared(m.body)}</Body>
   <Text style={{fontSize:12,color:color.muted}}>{(m.bot?'Bot':mine?'Team':title)+' · '+new Date(m.at).toLocaleString([],{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})}</Text>
   {m.state&&<Text style={{fontSize:13,fontWeight:'600',color:m.state==='unknown'||m.state==='cancelled'?color.red:color.green}}>{labels[m.state]}</Text>}
   {m.state==='unknown'&&data.can_settle&&(asking!==m.id?<Row><Tap label="Settle this reply" disabled={busy} press={()=>ask(m.id)}/></Row>:<>
   <Muted>Check with the customer first. This only records the answer and sends nothing.</Muted>
   <Row><Tap label="They got it" disabled={busy} press={()=>void settle(m.id,true)}/><Tap label="They did not" disabled={busy} press={()=>void settle(m.id,false)}/><Tap label="Cancel" tone="quiet" disabled={busy} press={()=>ask('')}/></Row></>)}
   </View>
 })}
 {data.reply!=='open'?<Notice>{closed[data.reply]}</Notice>:<>
 <Field label="Reply" placeholder="Write a reply" multiline maxLength={4096} editable={!sending&&!unconfirmed} value={draft} onChangeText={edit} style={{minHeight:88,textAlignVertical:'top'}}/>
 <Tap tone="primary" label={sending?'Sending request…':unconfirmed?'Check again':'Send reply'} press={()=>void send()} disabled={sending||(!unconfirmed&&!draft.trim())}/>
 </>}
 </>}
 <NoteComposer hidden={!data} {...place}/>
 {!data&&unconfirmed&&<Tap tone="primary" label="Check again" press={()=>void send()} disabled={sending}/>}
 </View>
}
