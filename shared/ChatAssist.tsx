import React,{useEffect,useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {askAssistant,why,type Found} from './assist'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {Body,Muted,Notice,Row,Switch,Tap,color,when} from './ui'
import {fill,say} from './say'

const Inset=({children}:{children:React.ReactNode})=><View style={{paddingHorizontal:16,paddingVertical:4,gap:10}}>{children}</View>
export const Quote=({children}:{children:string})=><View testID="answer" style={{borderRadius:12,padding:12,backgroundColor:color.mine}}><Body raw>{children}</Body></View>
export const From=({list}:{list:Found['sources']})=>list.length?<Muted raw>{say('Source')+': '+list.map(s=>s.title).join(', ')}</Muted>:null
// Asks as soon as it opens, and stops waiting when it closes.
function useQuestion({client,workspace,thread}:Place,kind:'suggest'|'summary'){
 const [ask,next]=useState<{request:string,instead:string|null}>(()=>({request:requestId(),instead:null})),open=useRef(false)
 useEffect(()=>{open.current=true;return ()=>{open.current=false}},[])
 const page=useLoad(()=>askAssistant(client,{workspace,thread,kind,words:null,...ask},()=>open.current),ask.request)
 return {...page,request:ask.request,again:(instead:string|null)=>next({request:requestId(),instead})}
}
const chat=z.object({answers:z.boolean(),quiet:z.string().nullable(),until:z.string().optional()})
// A quote of the team's own words must not pass for a thinking machine.
const Honest=()=><Muted>This is a practice assistant. It only quotes and counts words. It is not real AI.</Muted>
// Suggests an answer. write puts words in the message box; only a person sends them.
export function Suggest({close,write,...place}:Place & {close:()=>void,write:(text:string)=>void}){
 const {client,workspace,thread}=place,q=useQuestion(place,'suggest'),{busy,problem,act}=useAction(close)
 const now=q.data,use=async(text:string)=>{
   // The words are used even if counting them fails.
   await client.rpc('use_suggestion',{workspace,request:q.request}).then(()=>{},()=>{})
   write(text);close()
 }
 const self=useLoad(async()=>chat.parse((await client.rpc('chat_assistant',{workspace,thread}).throwOnError()).data),workspace+thread)
 const set=async(active:boolean)=>{await act(async()=>{await client.rpc('set_chat_assistant',{workspace,thread,active}).throwOnError()});self.reload()}
 return <Inset>
 {q.failed?<><Notice>Could not get a suggestion. Check the connection and try again.</Notice><Row><Tap label="Try again" press={q.reload}/></Row></>:
 !now||q.loading?<View accessibilityLiveRegion="polite"><Muted>Looking for an answer…</Muted></View>:
 now.state==='done'&&now.answer?<><Quote>{now.answer}</Quote><From list={now.sources}/>
 <Row><Tap tone="primary" label="Use this" disabled={busy} press={()=>void use(now.answer??'')}/>{now.other&&<Tap label="Another way" disabled={busy} press={()=>q.again(q.request)}/>}</Row><Muted>You can change it before you send it.</Muted><Honest/></>:
 <View accessibilityLiveRegion="polite" style={{gap:10}}><Body strong>No suggestion this time</Body><Muted>{why(now.reason)}</Muted>{now.state==='failed'&&<Row><Tap label="Try again" press={()=>now.reason==='slow'?q.reload():q.again(null)}/></Row>}<Honest/></View>}
 {self.data?.answers&&<View style={{borderTopWidth:1,borderColor:color.line,paddingTop:12,gap:10}}><Switch label="Assistant answers in this chat" help={self.data.quiet?self.data.quiet==='by_hand'?undefined:say('Waiting for a person')+': '+say(why(self.data.quiet)):self.data.until?fill('A person took over. It stays quiet until *.',when(self.data.until)):'After someone in your team replies, it stays quiet here for 24 hours.'} on={!self.data.quiet} disabled={busy} set={on=>void set(on)}/></View>}
 {!!problem&&<Notice>{problem}</Notice>}</Inset>
}
export function Summary({close,linked,changed,...place}:Place & {close:()=>void,linked:boolean,changed:()=>void}){
 const {client,workspace,thread}=place,q=useQuestion(place,'summary'),{busy,problem,act}=useAction(close),now=q.data,note=useRef(requestId())
 // The note keeps its request, so pressing twice saves it once.
 const save=async(text:string)=>{if(await act(async()=>{await client.rpc('add_conversation_note',{workspace,thread,request:note.current,note:text}).throwOnError()})){close();changed()}}
 return <Inset>
 {q.failed?<><Notice>Could not sum up this chat. Check the connection and try again.</Notice><Row><Tap label="Try again" press={q.reload}/></Row></>:
 !now||q.loading?<View accessibilityLiveRegion="polite"><Muted>Reading the chat…</Muted></View>:
 now.state==='done'&&now.answer?<><View testID="answer" style={{gap:6}}>{now.answer.split('\n').map((line,i)=><Body key={i} raw>{line}</Body>)}</View>
 {linked&&<Row><Tap label="Save as team note" disabled={busy} press={()=>void save(now.answer??'')}/></Row>}<Muted>Made from the last messages. Read the chat before you rely on it.</Muted><Honest/></>:
 <View accessibilityLiveRegion="polite" style={{gap:10}}><Body strong>Nothing to sum up</Body><Muted>{why(now.reason)}</Muted>{now.state==='failed'&&<Row><Tap label="Try again" press={()=>now.reason==='slow'?q.reload():q.again(null)}/></Row>}</View>}
 {!!problem&&<Notice>{problem}</Notice>}</Inset>
}
