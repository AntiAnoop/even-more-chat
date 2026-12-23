import React,{useState,useEffect,useRef} from 'react'
import {draftOf,keepDraft,place as slotOf} from './drafts'
import {say,when} from './say'
import {Platform,Pressable,ScrollView,Text,TextInput,View,type ScrollViewInstance} from 'react-native'
import Icon from './Icon'
import Wallpaper from './Wallpaper'
import {Screen,useWide} from './Shell'
import {useSafe} from './safe'
import {markOf} from './receipts'
import {Enter} from './motion'
import {Avatar,Body,IconTap,Muted,Notice,Pill,Row,Tap,cleared,color} from './ui'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {lost,useAction} from './data'
import ChatTools,{type Panel} from './ChatTools'
import {FileView,fileInfo} from './ChatFiles'
import {ProductView,productFrame} from './ChatShop'
import {Buttons} from './Templates'
import {Picture} from './TemplateHeader'
import {button,header} from './marketing'
import {NoteBubble,NoteComposer,inOrder,notes,notesBefore} from './Notes'

const thread=z.object({
 notes,more:z.boolean().default(false),can_settle:z.boolean().default(false),tools:z.object({shop:z.boolean(),assistant:z.boolean()}).default({shop:false,assistant:false}),
 reply:z.enum(['open','opted_out','disabled','window_closed']),
 items:z.array(z.object({id:z.uuid(),direction:z.enum(['in','out']),body:z.string(),file:fileInfo.nullable().default(null),frame:z.object({header,footer:z.string().nullable(),buttons:z.array(button)}).nullable().default(null),bot:z.boolean().default(false),assistant:z.boolean().default(false),product:productFrame.nullable().default(null),progress:z.enum(['failed','delivered','read']).nullable().default(null),at:z.iso.datetime({offset:true}),
   state:z.enum(['queued','sending','unknown','sent','cancelled']).nullable()}))
})
const outcomes=z.enum(['queued','sending','unknown','sent','cancelled','blocked','conflict','disabled','tenant_limit','global_limit'])
type Data=z.infer<typeof thread>
const closed={
 opted_out:'This contact opted out. Replies are blocked.',
 disabled:'This number is disabled. Replies are blocked.',
 window_closed:'The 24-hour reply window has closed. To write now, send an approved template.'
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
const dayName=(at:string)=>{const d=new Date(at),n=Math.round((new Date().setHours(0,0,0,0)-new Date(at).setHours(0,0,0,0))/864e5);return n===0?'Today':n===1?'Yesterday':when(d.getTime(),{day:'numeric',month:'long',year:'numeric'})}
const away='No connection. Trying again…'
const lostReply='No confirmation received. Check again to retry safely. The same reply will not be queued twice.'
type Props={role:string,client:SupabaseClient,workspace:string,id:string,title:string,named:string|null,back:()=>void,seen:()=>void,view?:()=>void,status?:React.ReactNode,trouble:string}
export default function Thread({role,client,workspace,id,title,named,back,seen,view,status,trouble}:Props){
 const [data,setData]=useState<Data|null>(null)
 const slot=slotOf(workspace,id),[saved]=useState(()=>draftOf(slot))
 const [draft,type]=useState(saved?.text??''),[notice,warn]=useState(saved?.pending?lostReply:''),[sending,lock]=useState(false)
 const [round,reload]=useState(0)
 // Kept until the server gives a definite answer, so retrying cannot queue twice.
 const pending=useRef(saved?.pending??null)
 const [unconfirmed,hold]=useState(!!saved?.pending)
 const edit=(text:string)=>{type(text);keepDraft(slot,{text,pending:pending.current})}
 const polls=useRef(0),missed=useRef(0),anew=useRef(false),read=useRef<string|null>(null),tail=useRef<string|null>(null),onSeen=useRef(seen)
 onSeen.current=seen
 const side=useWide(),edge=useSafe()
 const scroller=useRef<ScrollViewInstance>(null),place=useRef({height:0,y:0,view:0,follow:true,older:false}),[tall,grow]=useState(24)
 useEffect(()=>{
   let active=true,timer:ReturnType<typeof setTimeout>|undefined
   async function load(){
     try{
       const result=await client.rpc('demo_thread',{workspace,thread:id}).throwOnError()
       if(!active)return
       const next=thread.parse(result.data)
       const again=anew.current;anew.current=false;missed.current=0;warn(old=>old===away?'':old);setData(old=>join(again?null:old,next))
       const moving=next.items.some(i=>i.state==='queued'||i.state==='sending')||(next.items.at(-1)?.state==='sent'&&!['read','failed'].includes(next.items.at(-1)?.progress??''))
       timer=setTimeout(()=>void load(),moving&&polls.current++<POLLS?3000:CALM)
       // The chat list shows the latest message and its status, so it follows along.
       const end=next.items.at(-1),state=end?key(end)+end.state+end.progress:''
       if(state!==tail.current){if(tail.current!==null)onSeen.current();tail.current=state}
       // Opening a chat, or a new message arriving while it is open, counts as reading it.
       const latest=next.items.filter(i=>i.direction==='in').at(-1)?.id??''
       if(latest!==read.current){
         read.current=latest
         void client.rpc('mark_seen',{workspace,thread:id}).then(({error})=>{if(!error)onSeen.current()})
       }
     }catch(error){
       if(!active)return
       // One lost request is normal on a phone. Only an answer that refuses hides the messages.
       if(lost(error)){
         if(!read.current||missed.current++)warn(old=>old||away)
         timer=setTimeout(()=>void load(),3000)
       }else{setData(null);warn('Could not load this conversation. Refresh to check your access.')}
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
   setData(now=>now&&now.items[0]?.id===first.id?{...now,items:[...page.items,...now.items],notes:[...page.notes,...now.notes],more:page.more}:now)
 })
 const settle=async(reply:string,sent:boolean)=>{
   await act(async()=>{await client.rpc('settle_reply',{workspace,thread:id,reply,was_sent:sent}).throwOnError()})
   ask('');polls.current=0;reload(n=>n+1)
 }
 function refresh(){polls.current=0;warn('');reload(n=>n+1)}
 async function send(){
   if(sending)return
   const attempt=pending.current??{id:requestId(),body:draft.trim()}
   if(!attempt.body)return
   pending.current=attempt;keepDraft(slot,{text:attempt.body,pending:attempt})
   lock(true);warn('');place.current.follow=true
   try{
     const result=await client.rpc('demo_reply',{workspace,thread:id,request:attempt.id,message:attempt.body}).throwOnError()
     const outcome=outcomes.parse(result.data)
     pending.current=null;hold(false)
     const problem=refused[outcome]
     // Signing out meanwhile has already dropped it.
     if(!problem)edit('');else if(draftOf(slot))edit(attempt.body)
     refresh()
     if(problem)warn(problem)
   }catch(error){
     // A coded error is a database or API refusal, so nothing was queued.
     // Without a code the response was lost and the outcome is unknown.
     if(error instanceof Object&&'code' in error&&error.code){
       pending.current=null;hold(false)
       if(draftOf(slot))edit(attempt.body)
       refresh()
       warn('Reply refused. Your access may have changed. Your draft was not sent.')
     }else{hold(true);warn(lostReply)}
   }finally{lock(false)}
 }
 // Follow new messages at the bottom. Stay put when older ones are added above, or while reading further up.
 function resized(height:number){
   const p=place.current
   if(p.older){p.older=false;scroller.current?.scrollTo({y:p.y+height-p.height,animated:false})}
   else if(p.follow)scroller.current?.scrollToEnd({animated:false})
   p.height=height
 }
 const where={client,workspace,thread:id,changed:refresh},[noting,jot]=useState(false),[tool,pickTool]=useState<Panel>('')
 const removed=(gone:string)=>{setData(now=>now&&{...now,notes:now.notes.filter(n=>n.id!==gone)});refresh()}
 const started=useRef(false)
 useEffect(()=>{if(data)started.current=true},[data])
 const items=inOrder(data?.items??[],data?.notes??[]),ready=!!draft.trim()||unconfirmed
 const chip=(text:string,info=false)=><View style={[{alignSelf:'center',maxWidth:'92%',paddingHorizontal:12,paddingVertical:6,borderRadius:8,marginVertical:6,backgroundColor:info?color.amberSoft:color.them},lift]}><Text style={{fontSize:12.5,lineHeight:17,color:info?color.amber:color.muted,textAlign:'center'}}>{say(text)}</Text></View>
 const hero=<Pressable accessibilityRole={view?'button':undefined} accessibilityLabel={view?say('View lead'):undefined} disabled={!view} onPress={view} style={{flex:1,minWidth:0,flexDirection:'row',alignItems:'center',gap:10}}><Avatar name={title} size={40}/>
 <View style={{flex:1,minWidth:0}}><Text accessibilityRole="header" numberOfLines={1} style={{fontSize:16,lineHeight:21,fontWeight:'500',color:color.ink}}>{title}</Text>{data?.reply==='opted_out'?<Pill tone="bad" label="Opted out"/>:!!view&&<Text style={{fontSize:13,color:color.muted}}>{say('Tap to view lead')}</Text>}</View></Pressable>
 // On the web the keyboard moves into an opened menu or panel, and back to the button afterwards.
 const foot=useRef<React.ComponentRef<typeof View>>(null),used=useRef(false)
 useEffect(()=>{
   if(Platform.OS!=='web')return
   const inside=!!tool||noting,el=foot.current as unknown as HTMLElement|null
   if(inside||used.current)el?.querySelector<HTMLElement>(inside?'[data-testid="panel"] :is([role="button"],input,textarea)':'[data-testid="plus"] [role="button"]')?.focus()
   used.current=inside
   if(!tool||tool==='template'||tool==='file')return
   const key=(e:KeyboardEvent)=>{if(e.key==='Escape')pickTool('')}
   document.addEventListener('keydown',key)
   return ()=>document.removeEventListener('keydown',key)
 },[tool,noting])
 const plus=(!!view||data?.reply==='open'||data?.reply==='window_closed')&&<View testID="plus"><IconTap icon={tool==='menu'?'close':'add'} label={tool==='menu'?'Close menu':'Attach and more'} size={side?40:44} disabled={noting||sending||unconfirmed||!['','menu'].includes(tool)} press={()=>pickTool(tool?'':'menu')}/></View>
 const again=<Tap tone="primary" label="Check again" press={()=>void send()} disabled={sending}/>
 const go=unconfirmed?again:<IconTap icon={sending?'clock':'send'} label="Send reply" size={side?40:48} tint={side&&!ready?color.ink:color.onGreen} back={side&&!ready?'transparent':color.accent} disabled={sending||!ready} press={()=>void send()}/>
 const footer=<View ref={foot} style={{paddingHorizontal:side?16:8,paddingTop:4,paddingBottom:(side?12:8)+edge.bottom,gap:8}}>
 {[notice,problem,trouble].filter(Boolean).map(text=><Notice key={text}>{text}</Notice>)}
 <NoteComposer open={noting} show={jot} hidden={!data} {...where}/>
 <ChatTools {...where} role={role} name={named??''} linked={!!view} tools={data?.tools??{shop:false,assistant:false}} reply={data?.reply} panel={tool} open={pickTool} note={()=>jot(true)} draft={draft} write={edit} lead={view}/>
 {!data?unconfirmed&&again:data.reply!=='open'?<View style={{flexDirection:'row',alignItems:'center',gap:4}}>{plus}<View style={{flex:1,minWidth:0}}><Notice tone="warn">{closed[data.reply]}</Notice></View></View>:<View style={{flexDirection:'row',alignItems:'flex-end',gap:6}}>
 <View style={[{flex:1,minWidth:0,minHeight:side?52:48,flexDirection:'row',alignItems:'flex-end',gap:4,borderRadius:26,padding:side?6:4,paddingLeft:side?6:4,backgroundColor:color.them},lift]}>{plus}
 <TextInput accessibilityLabel={say('Reply')} placeholder={say('Message')} onFocus={()=>{if(tool==='menu')pickTool('')}} placeholderTextColor={color.muted} multiline maxLength={4096} editable={!sending&&!unconfirmed} value={draft} onChangeText={text=>{edit(text);if(!text)grow(24)}}
   onContentSizeChange={e=>grow(Math.min(132,Math.max(24,e.nativeEvent.contentSize.height)))} onKeyPress={e=>{const key=e.nativeEvent as unknown as {key:string,shiftKey?:boolean,isComposing?:boolean};if(Platform.OS==='web'&&side&&key.key==='Enter'&&!key.shiftKey&&!key.isComposing){e.preventDefault();if(ready)void send()}}}
   style={{flex:1,minWidth:0,height:draft?tall:24,marginVertical:8,padding:0,fontSize:side?15:16,lineHeight:22,color:color.ink,outlineWidth:0,textAlignVertical:'center'}}/>{side&&go}</View>
 {!side&&go}</View>}
 </View>
 return <Screen title={title} hero={hero} back={back} backLabel="Back to Chats" fixed actions={<>{status}<IconTap icon="refresh" label="Refresh messages" press={()=>{anew.current=true;refresh()}} disabled={sending}/></>}>
 <View style={{flex:1,backgroundColor:color.wall}}><Wallpaper tint={color.doodle}/>
 <ScrollView ref={scroller} style={{flex:1}} keyboardShouldPersistTaps="handled" scrollEventThrottle={50} contentContainerStyle={{paddingVertical:8,paddingHorizontal:side?'7%':12}} onContentSizeChange={(_,height)=>resized(height)}
   onLayout={()=>{if(place.current.follow)scroller.current?.scrollToEnd({animated:false})}} onScroll={e=>{const {contentOffset,contentSize,layoutMeasurement}=e.nativeEvent;place.current.y=contentOffset.y;place.current.follow=contentSize.height-contentOffset.y-layoutMeasurement.height<80}}>
 {!data?(!notice||notice===away)&&<Muted>Loading…</Muted>:<>
 {chip('Practice mode. Messages here are simulated and never reach WhatsApp.',true)}
 {!items.length&&chip('No messages yet.')}
 {data.more&&<View style={{alignSelf:'center',marginVertical:6}}><Tap label={busy?'Loading…':'Load older messages'} disabled={busy} press={older}/></View>}
 {items.map((m,i)=>{
   const last=items[i-1],day=dayName(m.at),fresh=!last||dayName(last.at)!==day
   if('note' in m)return <React.Fragment key={m.note.id}>{fresh&&chip(day)}<NoteBubble note={m.note} removed={removed} {...where}/></React.Fragment>
   const first=fresh||'note' in last||last.direction!==m.direction||last.bot!==m.bot||last.assistant!==m.assistant
   return <React.Fragment key={key(m)}>{fresh&&chip(day)}<Enter y={12} run={started.current&&i===items.length-1}><Bubble m={m} first={first} top={m.product?<ProductView client={client} workspace={workspace} thread={id} message={m.id} product={m.product}/>:m.frame?.header.type==='image'?<View style={{width:260,maxWidth:'100%'}}><Picture client={client} workspace={workspace} image={m.frame.header.image} from={{thread:id,message:m.id}}/></View>:m.frame?.header.type==='text'?<Body strong>{m.frame.header.text}</Body>:null} file={m.file&&<FileView client={client} workspace={workspace} thread={id} message={m.id} file={m.file}/>}>
   {m.state==='unknown'&&data.can_settle&&(asking!==m.id?<Row><Tap label="Settle this reply" disabled={busy} press={()=>ask(m.id)}/></Row>:<>
   <Muted>Check with the customer first. This only records the answer and sends nothing.</Muted>
   <Row><Tap label="They got it" disabled={busy} press={()=>void settle(m.id,true)}/><Tap label="They did not" disabled={busy} press={()=>void settle(m.id,false)}/><Tap label="Cancel" tone="quiet" disabled={busy} press={()=>ask('')}/></Row></>)}
   </Bubble></Enter></React.Fragment>
 })}</>}
 </ScrollView>{tool==='menu'&&<Pressable aria-hidden focusable={false} onPress={()=>pickTool('')} style={{position:'absolute',top:0,right:0,bottom:0,left:0}}/>}{footer}</View></Screen>
}
const lift={shadowColor:'#0b141a',shadowOpacity:.13,shadowRadius:.5,shadowOffset:{width:0,height:1},elevation:1}
// The stored text holds the heading and footer too. They are drawn around it, so they are left out here.
function bare({body,frame}:Data['items'][number]){
 if(!frame)return body
 const top=(frame.header.type==='image'?'[Picture]':frame.header.type==='text'?frame.header.text:'')+'\n\n',end='\n\n'+frame.footer
 if(top.length>2&&body.startsWith(top))body=body.slice(top.length)
 return frame.footer&&body.endsWith(end)?body.slice(0,-end.length):body
}
function Bubble({m,first,top,file,children}:{top?:React.ReactNode,file?:React.ReactNode,m:Data['items'][number],first:boolean,children:React.ReactNode}){
 const side=useWide(),round=side?7.5:12,mine=m.direction==='out',back=mine?color.mine:color.them,mark=m.state&&markOf(m.state,m.progress)
 const time=when(m.at,{hour:'numeric',minute:'2-digit'})
 return <View style={{alignSelf:mine?'flex-end':'flex-start',maxWidth:side?'65%':'82%',marginTop:first?12:2,borderRadius:round,borderTopRightRadius:mine&&first?0:round,borderTopLeftRadius:!mine&&first?0:round,paddingHorizontal:9,paddingTop:6,paddingBottom:8,gap:4,backgroundColor:back,...lift}}>
 {first&&<View aria-hidden style={{position:'absolute',top:0,[mine?'right':'left']:-8,width:0,height:0,borderTopWidth:12,borderTopColor:back,borderLeftWidth:mine?0:8,borderRightWidth:mine?8:0,borderLeftColor:'transparent',borderRightColor:'transparent'}}/>}
 {m.bot&&first&&<Text style={{fontSize:13,lineHeight:18,fontWeight:'500',color:color.green}}>{say(m.assistant?'AI assistant':'Bot')}</Text>}
 {top}{file}
 <View><Text selectable style={{fontSize:side?14.5:16,lineHeight:side?20:21,color:color.ink}}>{file&&/^(📷 Photo$|📄 )/u.test(m.body)?'':cleared(bare(m))}<Text>{'\u00a0'.repeat(mark?23:18)}</Text></Text>
 <View style={{position:'absolute',right:0,bottom:-4,flexDirection:'row',alignItems:'center',gap:3}}><Text style={{fontSize:11,color:color.muted}}>{time}</Text>
 {mark&&<View accessible accessibilityRole="image" accessibilityLabel={say(mark.label)}><Icon name={mark.icon} size={15} tint={mark.bad?color.red:mark.seen?color.seen:color.muted}/></View>}</View></View>
 {mark?.bad&&<Text style={{fontSize:13,fontWeight:'600',color:color.red}}>{say(mark.label)}</Text>}{!!m.frame?.footer&&<Muted>{m.frame.footer}</Muted>}{!!m.frame?.buttons.length&&<Buttons list={m.frame.buttons}/>}{children}</View>
}
