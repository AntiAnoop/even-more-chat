import React,{useRef,useState} from 'react'
import {Image,Pressable,View} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import Icon from './Icon'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {TOO_BIG,pickFile,saveFile,type Picked} from './files'
import {cleanBase64} from './picture'
import {Body,Field,Muted,Notice,Row,Tap,color} from './ui'
import {say,sayName} from './say'

export type Place={client:SupabaseClient,workspace:string,thread:string}
export const fileInfo=z.object({type:z.string(),name:z.string(),size:z.number()})
const content=z.object({type:z.string(),name:z.string(),data:z.string()}).nullable()
const size=(n:number)=>n<1024*1024?Math.max(1,Math.round(n/1024))+' KB':(n/1024/1024).toFixed(1)+' MB'
const bytes=(data:string)=>{const raw=atob(data),b=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)b[i]=raw.charCodeAt(i);return b}
const address=(type:string,data:string)=>`data:${type};base64,${data}`
// Shown inside a message. Pictures load by themselves; a PDF is fetched when it is opened.
export function FileView({client,workspace,thread,message,file}:Place & {message:string,file:z.infer<typeof fileInfo>}){
 const fetch=async()=>{const found=content.parse((await client.rpc('read_file',{workspace,thread,message}).throwOnError()).data);if(!found)throw Error('missing');return found}
 const photo=file.type!=='application/pdf'
 const seen=useLoad(async()=>photo?fetch():null,message),{busy,problem,act}=useAction(()=>{})
 const keep=()=>void act(async()=>{const f=seen.data??await fetch();await saveFile(f.name,f.type,bytes(f.data))})
 const failed=<Notice>Could not open this file. It may have been removed.</Notice>
 if(photo)return <View style={{width:260,maxWidth:'100%'}}>{seen.failed?failed:!seen.data?<View style={{height:180,borderRadius:8,backgroundColor:color.soft,alignItems:'center',justifyContent:'center'}}><Muted>Loading picture…</Muted></View>:
 <Pressable accessibilityRole="button" accessibilityLabel={sayName('Save picture '+file.name)} disabled={busy} onPress={keep}><Image source={{uri:address(seen.data.type,seen.data.data)}} accessible accessibilityLabel={sayName('Picture '+file.name)} resizeMode="cover" style={{width:'100%',aspectRatio:1.3,borderRadius:8,backgroundColor:color.soft}}/></Pressable>}{!!problem&&failed}</View>
 return <View style={{width:260,maxWidth:'100%',gap:6}}><Pressable accessibilityRole="button" accessibilityLabel={sayName('Open file '+file.name)} disabled={busy} onPress={keep} style={({pressed})=>({flexDirection:'row',alignItems:'center',gap:10,padding:10,borderRadius:8,backgroundColor:pressed?color.press:color.hover})}>
 <Icon name="templates" size={28} tint={color.red}/><View style={{flex:1,minWidth:0}}><Muted lines={1} raw>{file.name}</Muted><Muted>{busy?'Opening…':'PDF · '+size(file.size)}</Muted></View></Pressable>{!!problem&&failed}</View>
}
const refused:Record<string,string>={blocked:'Files to this contact are blocked. Nothing was sent.',conflict:'This file could not be matched. Check the chat before sending again.',disabled:'Sending is turned off for now.',
 tenant_limit:'This workspace reached its daily limit, which resets at midnight UTC.',global_limit:'Shared sending capacity is full. Try again later.'}
// Choose, look, add a few words, send.
export default function Attach({client,workspace,thread,close,changed}:Place & {close:()=>void,changed:()=>void}){
 const {busy,problem,act,warn}=useAction(changed)
 const [file,put]=useState<Picked|null>(null),[words,write]=useState(''),[note,tell]=useState(''),[unconfirmed,hold]=useState(false)
 // Kept until the server gives a definite answer, so retrying cannot send twice.
 const request=useRef(requestId())
 const choose=async()=>{
   tell('');warn('')
   try{
     const next=await pickFile('attachment',1024*1024)
     if(!next)return
     // Place, time and camera are taken out of photos before they leave this device.
     const pdf=next.data.startsWith('JVBERi')
     put({...next,type:pdf?'application/pdf':next.data.startsWith('/9j/')?'image/jpeg':'image/png',data:pdf?next.data:cleanBase64(next.data)});request.current=requestId()
   }catch(error){put(null);tell(error instanceof Error&&error.message===TOO_BIG?'This file is larger than 1 MB. Choose a smaller one.':'Use a JPEG or PNG picture, or a PDF. This one may be damaged.')}
 }
 const send=async()=>{
   if(!file)return
   let lost=false,result='',full=false
   const done=await act(async()=>{
     try{result=z.string().parse((await client.rpc('send_file',{workspace,thread,request:request.current,data:file.data,title:file.name,caption:words}).throwOnError()).data)}
     catch(error){const code=error instanceof Object&&'code' in error?String(error.code):'';lost=!code;full=code==='54000';throw error}
   })
   hold(lost)
   if(lost)return warn('No confirmation received. Check again safely. The same file will not be sent twice.')
   if(full){warn('');return tell('The 40 MB for files in chats is used up. Old files are removed with old messages.')}
   if(!done)return
   if(refused[result]||result==='cancelled')return tell(refused[result]??'This file was not sent.')
   close();changed()
 }
 const locked=busy||unconfirmed
 return <View style={{paddingHorizontal:16,paddingBottom:12,gap:10}}>
 {!file?<><Muted>A picture (JPEG or PNG), or a PDF of up to 1 MB. Large photos are made smaller.</Muted><Row><Tap tone="primary" label="Choose file" disabled={locked} press={()=>void choose()}/></Row></>:<>
 {file.type==='application/pdf'?<Row><Icon name="templates" size={28} tint={color.red}/><Body raw>{file.name}</Body></Row>:<Image source={{uri:address(file.type,file.data)}} accessible accessibilityLabel={say('Chosen picture')} resizeMode="contain" style={{width:'100%',height:180,borderRadius:8,backgroundColor:color.soft}}/>}
 <Field label="Caption (optional)" maxLength={1000} editable={!locked} value={words} onChangeText={write}/>
 <Row><Tap tone="primary" label={busy?'Sending…':unconfirmed?'Check again':'Send file'} disabled={busy} press={()=>void send()}/><Tap label="Choose another" disabled={locked} press={()=>void choose()}/></Row></>}
 {[note,problem].filter(Boolean).map(t=><Notice key={t}>{t}</Notice>)}</View>
}
