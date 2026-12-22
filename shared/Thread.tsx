import React,{useState,useEffect,useRef} from 'react'
import {View,Text,TextInput,Pressable} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'

const thread=z.object({
 reply:z.enum(['open','opted_out','disabled','window_closed']),
 items:z.array(z.object({id:z.uuid(),direction:z.enum(['in','out']),body:z.string(),at:z.iso.datetime({offset:true}),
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
function Tap({label,press,disabled=false,strong=false}:{label:string,press:()=>void,disabled?:boolean,strong?:boolean}){
 return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={press}
   style={{minHeight:48,justifyContent:'center',alignItems:'center',paddingHorizontal:16,borderRadius:12,opacity:disabled?.45:1,backgroundColor:strong?'#086653':'#e6f0ed'}}>
 <Text style={{color:strong?'white':'#153631',fontWeight:'600'}}>{label}</Text></Pressable>
}
type Props={client:SupabaseClient,workspace:string,id:string,title:string,back:()=>void}
export default function Thread({client,workspace,id,title,back}:Props){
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
       setData(next)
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
 <View style={{flexDirection:'row',justifyContent:'space-between',gap:8}}>
 <Tap label="Back to Inbox" press={back}/>
 <Tap label="Refresh messages" press={refresh} disabled={sending}/>
 </View>
 <Text accessibilityRole="header" style={{fontSize:22,fontWeight:'700',color:'#153631'}}>{title}</Text>
 <Text style={{color:'#4d6660'}}>Synthetic conversation · nothing is sent to WhatsApp</Text>
 {!!notice&&<Text accessibilityRole="alert" style={{color:'#942d20'}}>{notice}</Text>}
 {!data?!notice&&<Text>Loading…</Text>:<>
 {!data.items.length&&<Text>No messages yet.</Text>}
 {data.items.map(m=>{
   const mine=m.direction==='out'
   const alert=m.state==='unknown'||m.state==='cancelled'
   return <View key={m.direction+m.id} style={{alignSelf:mine?'flex-end':'flex-start',maxWidth:'88%',padding:12,borderRadius:14,gap:4,backgroundColor:mine?'#dff1ea':'white',borderWidth:1,borderColor:mine?'#b5dccd':'#d6e2de'}}>
   <Text style={{fontSize:12,color:'#4d6660'}}>{mine?'Team':title} · {new Date(m.at).toLocaleString()}</Text>
   <Text style={{fontSize:16,color:'#153631'}}>{m.body}</Text>
   {m.state&&<Text style={{fontSize:12,fontWeight:'600',color:alert?'#942d20':'#086653'}}>{labels[m.state]}</Text>}
   </View>
 })}
 {data.reply!=='open'?<Text style={{padding:14,borderRadius:12,backgroundColor:'#fbeeea',color:'#7c2519'}}>{closed[data.reply]}</Text>:<>
 <TextInput accessibilityLabel="Reply" placeholder="Write a reply" multiline maxLength={4096} editable={!sending&&!unconfirmed} value={draft} onChangeText={edit}
   style={{minHeight:88,borderWidth:1,borderColor:'#abc5c0',borderRadius:12,padding:14,fontSize:16,textAlignVertical:'top',backgroundColor:'white',color:'#153631'}}/>
 <Tap strong label={sending?'Sending request…':unconfirmed?'Check again':'Send reply'} press={()=>void send()} disabled={sending||(!unconfirmed&&!draft.trim())}/>
 </>}
 </>}
 {!data&&unconfirmed&&<Tap strong label="Check again" press={()=>void send()} disabled={sending}/>}
 </View>
}
