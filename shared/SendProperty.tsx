import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {useTyped} from './Order'
import {UnitFinder,placeOf} from './Units'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {useUnsaved} from './leave'
import {projects} from './property'
import {fill,say} from './say'
import {Body,Field,Muted,Notice,Row,Search,Tap,color} from './ui'

type Pick={id:string,what:'unit'|'brochure'|'prices',title:string}
const refused:Record<string,string>={blocked:'Replies to this contact are blocked. Nothing was sent.',conflict:'This message could not be matched. Check the chat before sending again.',disabled:'Sending is turned off for now.',
 tenant_limit:'This workspace reached its daily limit, which resets at midnight UTC.',global_limit:'Shared sending capacity is full. Try again later.'}
// A flat with its price, or the brochure or price list of a project, as one message.
export default function SendProperty({client,workspace,thread,close,changed}:Place & {close:()=>void,changed:()=>void}){
 const {busy,problem,act,warn}=useAction(changed),[tab,turn]=useState<'project'|'unit'>('project'),[picked,pick]=useState<Pick|null>(null),[words,write]=useState(''),[note,tell]=useState(''),[unconfirmed,hold]=useState(false)
 useUnsaved(!!words.trim())
 // Kept until the server gives a definite answer, so retrying cannot send twice.
 const request=useRef(requestId()),choose=(p:Pick)=>{pick(p);request.current=requestId();tell('');warn('')}
 const send=async()=>{
   if(!picked)return
   let lost=false,result='';tell('')
   const done=await act(async()=>{
     try{result=z.string().parse((await client.rpc('send_property',{workspace,thread,request:request.current,item:picked.id,what:picked.what,words:words.trim()}).throwOnError()).data)}
     catch(error){lost=!(error instanceof Object&&'code' in error&&error.code);throw error}
   },{changed:'This property just changed. Choose it again.'})
   hold(lost)
   if(lost)return warn('No confirmation received. Check again safely. The same message will not be sent twice.')
   if(!done)return pick(null)
   if(refused[result]||result==='cancelled')return tell(refused[result]??'This message was not sent.')
   close();changed()
 }
 const locked=busy||unconfirmed
 return <View style={{paddingHorizontal:16,gap:12}}>{!picked?<><Row><Tap label="Brochure or price list" selected={tab==='project'} press={()=>turn('project')}/><Tap label="One property" selected={tab==='unit'} press={()=>turn('unit')}/></Row>
 {tab==='unit'?<UnitFinder client={client} workspace={workspace}>{u=><Row><Tap label="Choose" hint={'Choose '+placeOf(u)} press={()=>choose({id:u.id,what:'unit',title:placeOf(u)})}/></Row>}</UnitFinder>:<Projects client={client} workspace={workspace} choose={choose}/>}</>:<>
 <Body strong raw>{picked.title}</Body><Muted>{picked.what==='unit'?'Sends its size, price, address and map.':picked.what==='brochure'?'Sends the link to the brochure.':'Sends the lowest price of each type and how many are available.'}</Muted>
 <Field label="Add a few words (optional)" multiline maxLength={1000} editable={!locked} value={words} onChangeText={write}/>
 <Row><Tap tone="primary" label={busy?'Sending…':unconfirmed?'Check again':'Send now'} disabled={busy} press={()=>void send()}/><Tap label="Choose another" disabled={locked} press={()=>pick(null)}/></Row></>}
 {[note,problem].filter(Boolean).map(t=><Notice key={t}>{t}</Notice>)}</View>
}
function Projects({client,workspace,choose}:Omit<Place,'thread'> & {choose:(p:Pick)=>void}){
 const {text,type,search}=useTyped(),list=useLoad(async()=>projects.parse((await client.rpc('list_projects',{workspace,search,skip:0}).throwOnError()).data),workspace+search)
 return <><Search label="Search projects" placeholder="Name or area" maxLength={60} value={text} onChangeText={type}/>
 {list.failed?<Notice>Could not load projects.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>{search?'No matches':'No projects yet. An owner or manager adds them in More, Properties.'}</Muted>:
 list.data.slice(0,20).map(p=><View key={p.id} style={{gap:6,borderTopWidth:1,borderColor:color.line,paddingTop:12}}><Body strong raw>{p.name}</Body><Row>
 {p.brochure&&<Tap label="Brochure" hint={'Choose brochure of '+p.name} press={()=>choose({id:p.id,what:'brochure',title:fill('* · *',say('Brochure'),p.name)})}/>}{p.from_price!==null&&<Tap label="Price list" hint={'Choose price list of '+p.name} press={()=>choose({id:p.id,what:'prices',title:fill('* · *',say('Price list'),p.name)})}/>}
 {!p.brochure&&p.from_price===null&&<Muted>No brochure and no prices yet.</Muted>}</Row></View>)}</>
}
