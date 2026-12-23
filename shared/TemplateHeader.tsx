import React,{useState} from 'react'
import {cleanBase64} from './picture'
import {Image,View} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {requestId} from './crm'
import {TOO_BIG,pickFile} from './files'
import {picture,type Header} from './marketing'
import {Body,Field,Muted,Notice,Row,Tap,color} from './ui'
import {say} from './say'

export type Place=Pick<Scope,'client'|'workspace'>
const limit=1024*1024
export const line=(text:string)=>text.replace(/\s+/g,' ').trim()
export const badHeader=(h:Header)=>h.type==='text'?!h.text.trim()||/[{}]/.test(h.text):h.type==='image'&&!h.image
// Only the last picture is remembered, so several previews of one message download it once.
let last:{client:SupabaseClient,key:string,load:Promise<string>}|undefined
type From={thread:string,message:string}
function address(client:SupabaseClient,workspace:string,image:string,from?:From){
 const key=workspace+image
 if(last?.client===client&&last.key===key)return last.load
 const load=(async()=>{
   const found=picture.parse((await (from?client.rpc('read_frame',{workspace,...from}):client.rpc('read_image',{workspace,image})).throwOnError()).data)
   if(!found)throw Error('missing')
   return `data:${found.type};base64,${found.data}`
 })()
 last={client,key,load}
 load.catch(()=>{if(last?.load===load)last=undefined})
 return load
}
// `from` names the chat message it belongs to, for people who cannot open templates.
export function Picture({client,workspace,image,from}:Place & {image:string,from?:From}){
 const seen=useLoad(()=>address(client,workspace,image,from),workspace+image)
 return seen.failed?<><Notice>Could not load the picture.</Notice><Row><Tap label="Try again" hint="Load the picture again" press={seen.reload}/></Row></>:!seen.data?<Muted>Loading picture…</Muted>:
 <Image source={{uri:seen.data}} accessible accessibilityLabel="Picture at the top of the message" resizeMode="contain" style={{width:'100%',maxWidth:360,aspectRatio:1.91,borderRadius:10,backgroundColor:color.soft}}/>
}
// The message text with its header above and footer below. With `ask` (the template name), a picture is downloaded only on request.
export function Framed({client,workspace,of,ask,children}:Place & {of?:{header:Header,footer:string},ask?:string,children:React.ReactNode}){
 const [open,show]=useState(!ask)
 const h=of?.header
 return <>{h?.type==='text'&&!!h.text.trim()&&<Body strong raw>{h.text}</Body>}
 {h?.type==='image'&&!!h.image&&(open?<Picture client={client} workspace={workspace} image={h.image}/>:<Row><Tap label="Show picture" hint={'Show picture of '+ask} press={()=>show(true)}/></Row>)}
 {children}{!!of?.footer.trim()&&<Muted raw>{of.footer}</Muted>}</>
}
export function HeaderChoice({client,workspace,denied,header,busy,change}:Place & {denied:()=>void,header:Header,busy:boolean,change:(next:Header)=>void}){
 const {busy:sending,problem,act}=useAction(denied)
 const [note,tell]=useState('')
 const off=busy||sending
 const choose=async()=>{
   tell('')
   let file
   try{file=await pickFile('image',limit)}catch(error){
     tell(error instanceof Error&&error.message===TOO_BIG?'This picture is larger than 1 MB. Choose a smaller one.':'Could not open this picture. Choose another one.');return
   }
   if(!file)return
   let data=''
   try{data=cleanBase64(file.data)}catch{tell('Use a JPEG or PNG picture of up to 1 MB. This one may be damaged.');return}
   let saved=''
   // Empty while it uploads, so the draft cannot be saved with the old picture.
   change({type:'image',image:''})
   await act(async()=>{
     const {data:id,error}=await client.rpc('save_image',{workspace,request:requestId(),data})
     if(error?.code==='54000')tell('The 10 MB for pictures is used up. Unused pictures are removed after a day.')
     else if(error?.code==='22023')tell('Use a JPEG or PNG picture of up to 1 MB.')
     else if(error)throw error
     else saved=String(id)
   })
   change(saved?{type:'image',image:saved}:header)
 }
 return <View style={{gap:8}}><Body strong>Header (optional)</Body>
 <Row>{([['No header',{type:'none'}],['Text',{type:'text',text:''}],['Picture',{type:'image',image:''}]] as [string,Header][]).map(([label,next])=><Tap key={next.type} label={label} hint={'Header: '+say(label)} selected={header.type===next.type} disabled={off} press={()=>{tell('');if(header.type!==next.type)change(next)}}/>)}</Row>
 {header.type==='text'&&<Field label="Header text" maxLength={60} editable={!busy} value={header.text} onChangeText={text=>change({type:'text',text})}/>}
 {header.type==='image'&&<><Row><Tap label={sending?'Saving picture…':header.image?'Change picture':'Choose picture'} disabled={off} press={()=>void choose()}/></Row><Muted>JPEG or PNG. Large photos are made smaller.</Muted></>}
 {header.type==='text'&&/[{}]/.test(header.text)&&<Notice>The header cannot have changing words or braces.</Notice>}
 {!!(note||problem)&&<Notice>{note||problem}</Notice>}</View>
}
export function FooterField({value,busy,change}:{value:string,busy:boolean,change:(text:string)=>void}){
 return <><Field label="Footer (optional)" maxLength={60} editable={!busy} value={value} onChangeText={change}/>
 {/[{}]/.test(value)&&<Notice>The footer cannot have changing words or braces.</Notice>}</>
}
