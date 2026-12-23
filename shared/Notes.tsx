import React,{useRef,useState} from 'react'
import {say} from './say'
import {draftOf,keepDraft,place} from './drafts'
import {View,Text} from 'react-native'
import {z} from 'zod'
import {requestId} from './crm'
import {useAction} from './data'
import {Body,Field,Heading,Muted,Notice,Row,Tap,color} from './ui'
import type {SupabaseClient} from '@supabase/supabase-js'

// Notes arrive beside the messages, never among them, so a note cannot be mistaken for a reply.
export const notes=z.array(z.object({id:z.uuid(),body:z.string(),author:z.string(),at:z.iso.datetime({offset:true}),can_remove:z.boolean()})).default([])
export type Note=z.infer<typeof notes>[number]
// The server keeps microseconds and a Date does not, so equal milliseconds compare as text.
const order=(a:string,b:string)=>Date.parse(a)-Date.parse(b)||(a<b?-1:a>b?1:0)
export const notesBefore=(list:Note[],at:string)=>list.filter(n=>order(n.at,at)<0)
export const inOrder=<T extends {at:string}>(items:T[],list:Note[])=>[...items,...list.map(note=>({note,at:note.at}))].sort((a,b)=>order(a.at,b.at))

type Place={client:SupabaseClient,workspace:string,thread:string,changed:()=>void}
export function NoteBubble({note,client,workspace,thread,changed,removed}:Place & {note:Note,removed:(id:string)=>void}){
 const {busy,problem,act}=useAction(changed),[asking,ask]=useState(false)
 const remove=async()=>{if(await act(async()=>{await client.rpc('remove_conversation_note',{workspace,thread,note:note.id}).throwOnError()}))removed(note.id)}
 const start=note.body.length>40?note.body.slice(0,40)+'…':note.body
 return <View style={{alignSelf:'center',width:'92%',marginVertical:6,padding:12,borderRadius:12,borderWidth:1,borderStyle:'dashed',borderColor:color.amber,backgroundColor:color.amberSoft,gap:4}}>
 <Text style={{fontSize:13,fontWeight:'700',color:color.amber}}>{say('Note · only your team sees this')}</Text>
 <Body raw>{note.body}</Body>
 <Text style={{fontSize:12,color:color.amber}}>{note.author+' · '+new Date(note.at).toLocaleString([],{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})}</Text>
 {!!problem&&<Notice>{problem}</Notice>}
 {note.can_remove&&(!asking?<Row><Tap label="Remove" hint={'Remove note: '+start} tone="quiet" press={()=>ask(true)}/></Row>:<>
 <Muted>Remove this note for everyone? This cannot be undone.</Muted>
 <Row><Tap tone="danger" label="Remove note" disabled={busy} press={()=>void remove()}/><Tap label="Keep note" disabled={busy} press={()=>ask(false)}/></Row></>)}
 </View>
}
// Stays mounted while the conversation reloads, so a draft or an unconfirmed note is not lost.
export function NoteComposer({client,workspace,thread,changed,hidden,open,show}:Place & {hidden:boolean,open:boolean,show:(open:boolean)=>void}){
 const {busy,problem,act,warn}=useAction(changed)
 const slot=place(workspace,thread,'note'),[saved]=useState(()=>draftOf(slot))
 const [text,type]=useState(saved?.text??''),[unconfirmed,hold]=useState(!!saved?.pending)
 // Kept until the server gives a definite answer, so retrying cannot add the note twice.
 const pending=useRef(saved?.pending??null)
 const edit=(text:string)=>{type(text);keepDraft(slot,{text,pending:pending.current})}
 const save=async()=>{
   const attempt=pending.current??={id:requestId(),body:text.trim()}
   keepDraft(slot,{text:attempt.body,pending:attempt})
   let lost=false
   const done=await act(async()=>{
     try{await client.rpc('add_conversation_note',{workspace,thread,request:attempt.id,note:attempt.body}).throwOnError()}
     catch(error){lost=!(error instanceof Object&&'code' in error&&error.code);throw error}
   })
   hold(lost)
   if(lost)return warn('No confirmation received. Try again safely. The same note will not be saved twice.')
   pending.current=null
   if(!done&&draftOf(slot))edit(attempt.body)
   if(done){edit('');show(false);changed()}
 }
 if(hidden||!open)return null
 return <View style={{padding:12,gap:10,borderRadius:12,borderWidth:1,borderStyle:'dashed',borderColor:color.amber,backgroundColor:color.amberSoft}}>
 <Heading>Team note</Heading><Muted>Only your team sees this. It is never sent to the customer.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 <Field label="Note for your team" placeholder="Write a note" multiline maxLength={2000} editable={!busy&&!unconfirmed} value={text} onChangeText={edit} style={{minHeight:72,textAlignVertical:'top'}}/>
 <Row><Tap label={busy?'Saving note…':unconfirmed?'Try saving note again':'Save note'} disabled={busy||!text.trim()} press={()=>void save()}/>
 <Tap tone="quiet" label="Cancel note" disabled={busy||unconfirmed} press={()=>{edit('');warn('');show(false)}}/></Row></View>
}
