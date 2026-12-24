import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import VolumeDemo from './VolumeDemo'
import Unconfirmed from './Unconfirmed'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {Body,Card,Field,Heading,Muted,Notice,Row,Tap,color} from './ui'
import {Told} from './Shell'
import {fill,say,when} from './say'

const amount=z.number().int().nonnegative()
export const meter=z.object({resource:z.enum(['outbound','automation']),used:amount,held:amount,left:amount,limit:amount.nullable(),shared:z.boolean(),highest:z.boolean()})
type Kind=z.infer<typeof meter>['resource']
export const meterNames:Record<Kind,string>={outbound:'Messages',automation:'Automation runs'}
const overview=z.object({zone:z.string(),resets:z.string(),campaigns:amount,
 meters:z.array(meter.extend({request:z.object({state:z.enum(['open','approved','declined']),why:z.string(),answer:z.string().nullable(),granted:z.number().nullable(),at:z.string()}).nullable()})),
 counts:z.array(z.object({name:z.string(),used:z.number().nullable(),limit:z.number().nullable()}))})
type Meter=z.infer<typeof overview>['meters'][number]
const day=(at:string)=>when(at,{day:'numeric',month:'short'})
// Used, then on hold. The numbers are always written next to it.
export function Bar({used,held,limit}:{used:number,held:number,limit:number}){
 const share=(n:number)=>`${limit?Math.min(100,n/limit*100):0}%` as const
 return <View aria-hidden style={{flexDirection:'row',height:8,borderRadius:4,overflow:'hidden',backgroundColor:color.line}}>
 <View style={{width:share(used),backgroundColor:color.accent}}/><View style={{width:share(held),backgroundColor:color.amber}}/></View>
}
const counted:Record<string,string>={leads:'Leads',import:'Leads in one import file',templates:'Templates',pictures:'Template pictures',files:'Files in chats',notes:'Team notes in your busiest chat',stages:'Pipeline stages',fields:'Your own lead fields',forms:'Ad forms',keys:'API keys',webhooks:'Webhooks'}
const mb=(n:number)=>n?Math.max(.1,Math.round(n/104857.6)/10):0
const amountOf=({name,used,limit}:{name:string,used:number|null,limit:number|null})=>used===null?'up to '+limit:limit===null?used+' · no fixed limit':name==='pictures'||name==='files'?`${mb(used)} of ${mb(limit)} MB`:`${used} of ${limit}`

export default function Usage(session:Session & {denied:()=>void}){
 const {client,workspace,denied}=session
 const page=useLoad(async()=>overview.parse((await client.rpc('usage_overview',{workspace}).throwOnError()).data),workspace)
 const {busy,problem,act}=useAction(denied),u=page.data
 const ask=async(kind:Kind,request:string,reason:string)=>{
   const done=await act(async()=>{await client.rpc('ask_limit',{workspace,request,meter:kind,reason}).throwOnError()})
   page.reload();return done
 }
 return <><Muted>Practice mode: nothing is sent to WhatsApp. The CRM is free, and so is a higher limit.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {page.failed?<Notice>Could not load usage. Refresh to check your access.</Notice>:!u?<Muted>Loading…</Muted>:<>
 {u.meters.map(m=><MeterCard key={m.resource} m={m} reset={`${say('Starts again at midnight UTC. In your time zone:')} ${u.resets} (${u.zone})`} campaigns={u.campaigns} busy={busy} ask={ask}/>)}
 <Card><Heading>Other limits</Heading>{u.counts.filter(c=>counted[c.name]).map(c=><Row key={c.name} between><Body>{counted[c.name]}</Body><Muted>{amountOf(c)}</Muted></Row>)}</Card></>}
 <VolumeDemo/>
 <Unconfirmed {...session} settled={page.reload}/></>
}
function MeterCard({m,reset,campaigns,busy,ask}:{m:Meter,reset:string,campaigns:number,busy:boolean,ask:(kind:Kind,request:string,reason:string)=>Promise<boolean>}){
 const [open,show]=useState(false),[reason,write]=useState(''),request=useRef(requestId())
 const r=m.request,name=meterNames[m.resource],can=m.limit!==null&&!m.highest&&r?.state!=='open'
 const send=async()=>{if(await ask(m.resource,request.current,reason.trim())){write('');show(false)}}
 return <Card><Row between><Heading>{name}</Heading><Body strong>{m.left+' left today'}</Body></Row>
 {m.limit===null?<Muted>No limit has been set yet, so nothing can be used.</Muted>:<Bar used={m.used} held={m.held} limit={m.limit}/>}
 <Body>{`${m.used} used today · ${m.held} on hold`}</Body>
 {m.limit!==null&&<Muted raw>{say(`Limit: ${m.limit} a day.`)+' '+reset}</Muted>}
 {m.held>0&&<Muted>On hold means waiting to go, or never confirmed. It counts until it is settled.</Muted>}
 {m.shared&&<Muted>All workspaces share one limit. It is almost used up, so you have less left today.</Muted>}
 {m.resource==='outbound'&&m.limit!==null&&<Muted>{`Campaigns can use ${campaigns} more today. The rest is kept for replies.`}</Muted>}
 {r?.state==='open'&&<Notice tone="warn">{fill('You asked for a higher limit on *. Waiting for an answer.',day(r.at))}</Notice>}
 {r?.state==='approved'&&r.granted===m.limit&&<Muted>{fill(`Raised to ${r.granted} a day on *.`,day(r.at))}</Muted>}
 {r?.state==='declined'&&<Notice tone="warn">{`${fill('Not raised on *.',day(r.at))} ${say('Reason:')} ${r.answer}`}</Notice>}
 {m.limit!==null&&m.highest&&<Muted>This is the highest limit available now.</Muted>}
 {can&&(open?<><Field label="Why do you need more?" placeholder="Do not include customer details" maxLength={300} multiline editable={!busy} value={reason} onChangeText={text=>write(text.replace(/\s*\n\s*/g,' '))}/>
 <Row><Tap tone="primary" label="Send request" disabled={busy||!reason.trim()} press={()=>void send()}/><Tap label="Cancel" disabled={busy} press={()=>show(false)}/></Row></>:
 <Row><Tap label="Ask for more" hint={'Ask for more: '+say(name)} disabled={busy} press={()=>{request.current=requestId();show(true)}}/></Row>)}</Card>
}
