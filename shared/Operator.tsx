import React,{useState} from 'react'
import {View} from 'react-native'
import {Screen} from './Shell'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {useAction,useLoad} from './data'
import {Health,LimitRequests,RaisedLimits,Service,health,limits,raised,service} from './OperatorLimits'
import {when} from './say'
import {IconTap,Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

export const states=['demo','requested','approved','declined','restricted'] as const
type State=typeof states[number]
const looks:Record<State,[string,'good'|'warn'|'bad']>={demo:['Demo','warn'],requested:['Review requested','warn'],approved:['Approved','good'],declined:['Not approved','bad'],restricted:['Sending paused','bad']}
export function StatePill({state}:{state:State}){return <Pill label={looks[state][0]} tone={looks[state][1]}/>}
// What the owner reads about the latest decision.
export function Review({client,workspace,state}:{client:SupabaseClient,workspace:string,state:State}){
 const refused=state==='declined'||state==='restricted'
 const item=useLoad(async()=>refused?z.object({reason:z.string().nullable()}).parse((await client.rpc('workspace_review',{workspace}).throwOnError()).data).reason:null,workspace+state)
 if(state==='requested')return <Muted>Waiting for approval. Practice mode continues.</Muted>
 if(state==='approved')return <Muted>Approved. Connecting WhatsApp comes next. Practice mode continues.</Muted>
 if(!refused)return null
 return <><Notice>{`${state==='declined'?'Not approved':'Sending is paused'}. ${item.failed?'Could not load the reason. Refresh to try again.':item.data?'Reason: '+item.data:''}`}</Notice>
 <Muted>{state==='declined'?'Practice mode continues. Fix this, then request activation again.':'You can still read chats, add notes, export and close the workspace. Waiting replies were cancelled, campaigns paused and automations turned off. Start them again yourself after the pause.'}</Muted></>
}
export function OperatorButton({client,open}:{client:SupabaseClient,open:()=>void}){
 const allowed=useLoad(async()=>z.boolean().parse((await client.rpc('is_operator').throwOnError()).data),'operator')
 return allowed.data?<Tap label="Customer approvals" press={open}/>:null
}

const decisions=['approve','decline','restrict','lift'] as const
type Decision=typeof decisions[number]
const queue=z.object({places:z.number(),health,limits,raised:raised.default([]),service:service.optional(),
 items:z.array(z.object({id:z.uuid(),name:z.string(),state:z.enum(['requested','approved','restricted']),version:z.number(),requested_at:z.string().nullable(),closed:z.boolean(),members:z.number(),leads:z.number(),messages:z.number(),held:z.number(),stuck:z.number()})),
 recent:z.array(z.object({id:z.string(),name:z.string(),decision:z.enum(decisions),reason:z.string().nullable(),at:z.string(),mine:z.boolean()}))})
type Item=z.infer<typeof queue>['items'][number]
const does:Record<Decision,{label:string,done:string,ask:string}>={
 approve:{label:'Approve',done:'Approved',ask:'This uses one place. It does not connect WhatsApp or turn on real sending. Practice mode continues.'},
 decline:{label:'Decline',done:'Declined',ask:'The owner sees your reason and can ask again.'},
 restrict:{label:'Pause sending',done:'Sending paused',ask:'Every outgoing message stops now. Waiting replies are cancelled, campaigns paused and automations turned off. The owner sees your reason.'},
 lift:{label:'Allow sending again',done:'Sending allowed again',ask:'Cancelled messages stay cancelled. The owner starts campaigns and automations again.'}}
const count=(n:number,one:string)=>`${n} ${one}${n===1?'':'s'}`
const day=(at:string)=>when(at,{day:'numeric',month:'short',year:'numeric'})
export default function Operator({client,back,denied}:{client:SupabaseClient,back:()=>void,denied:()=>void}){
 const {busy,problem,act}=useAction(denied),[note,tell]=useState('')
 const list=useLoad(async()=>queue.parse((await client.rpc('operator_queue').throwOnError()).data),'queue')
 const decide=async(item:Item,decision:Decision,reason:string)=>{
   tell('')
   const done=await act(async()=>{await client.rpc('decide_workspace',{workspace:item.id,decision,reason:reason||null,expected:item.version}).throwOnError()})
   if(done)tell(`${item.name}: ${does[decision].done.toLowerCase()}.`)
   list.reload()
 }
 const raise=async(item:z.infer<typeof limits>[number],units:number|null,reason:string|null)=>{
   tell('')
   const done=await act(async()=>{await client.rpc('decide_limit',{workspace:item.workspace,request:item.id,units,reason}).throwOnError()})
   if(done)tell(`${item.name}: ${units===null?'higher limit declined':'limit raised to '+units}.`)
   list.reload()
 }
 const lower=async(item:z.infer<typeof raised>[number],units:number)=>{
   tell('')
   const done=await act(async()=>{await client.rpc('lower_limit',{workspace:item.workspace,meter:item.resource,units,was:item.limit}).throwOnError()})
   if(done)tell(`${item.name}: limit lowered to ${units}.`)
   list.reload()
 }
 const q=list.data
 const group=(title:string,state:Item['state'])=>{
   const items=q?.items.filter(i=>i.state===state)??[]
   return !!items.length&&<><Heading>{`${title} (${items.length})`}</Heading>{items.map(i=><Workspace key={i.id+i.version} item={i} places={q?.places??0} busy={busy} decide={decide}/>)}</>
 }
 return <View style={{flex:1,width:'100%',maxWidth:720,alignSelf:'center'}}><Screen alone title="Customer approvals" back={back} backLabel="Back to workspaces" actions={<IconTap icon="refresh" label="Refresh" disabled={busy} press={()=>{tell('');list.reload()}}/>}>
 <Muted>You see names and counts only, never customers or messages.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}{!!note&&<Notice tone="warn">{note}</Notice>}
 {list.failed?<Notice>Could not load approvals. Refresh to check your access.</Notice>:!q?<Muted>Loading…</Muted>:<>
 <Card><Body strong>{`${q.places} of 5 places left`}</Body>{!q.places&&<Muted>No more workspaces can be approved now. Paused ones keep their place.</Muted>}</Card>
 {!q.items.some(i=>i.state==='requested')&&<Empty icon="shop" title="Nobody is waiting" help="New requests appear here."/>}
 {group('Waiting','requested')}<LimitRequests items={q.limits} busy={busy} decide={raise}/>{group('Sending paused','restricted')}{group('Approved','approved')}<RaisedLimits items={q.raised} busy={busy} lower={lower}/><Health h={q.health}/>{!!q.service&&<Service s={q.service}/>}
 {!!q.recent.length&&<Card><Heading>Recent decisions</Heading>{q.recent.map(r=><React.Fragment key={r.id}><Body>{`${r.name}: ${does[r.decision].done.toLowerCase()}`}</Body>
 <Muted>{`${day(r.at)} · by ${r.mine?'you':'another operator'}${r.reason?' · '+r.reason:''}`}</Muted></React.Fragment>)}</Card>}</>}
 </Screen></View>
}
function Workspace({item,places,busy,decide}:{item:Item,places:number,busy:boolean,decide:(item:Item,decision:Decision,reason:string)=>Promise<void>}){
 const [asking,ask]=useState<Decision|''>(''),[reason,write]=useState('')
 const options:Decision[]=item.state==='requested'?['approve','decline']:item.state==='approved'?['restrict']:['lift']
 const needs=asking==='decline'||asking==='restrict'
 return <Card><Row between><Heading raw>{item.name}</Heading><StatePill state={item.state}/></Row>
 {item.requested_at&&<Muted>{'Requested '+day(item.requested_at)}</Muted>}
 <Body>{[count(item.members,'member'),count(item.leads,'lead'),count(item.messages,'message')].join(' · ')}</Body>
 {(item.held>0||item.stuck>0)&&<Pill tone="warn" label={`${item.held} not confirmed · ${item.stuck} stuck`}/>}
 {item.closed&&<Muted>The owner closed this workspace. It cannot be approved unless they reopen it.</Muted>}
 {!asking?<Row>{options.map(o=><Tap key={o} label={does[o].label} hint={`${does[o].label}: ${item.name}`} tone={o==='approve'?'primary':o==='lift'?'soft':'danger'} disabled={busy||(o==='approve'&&(item.closed||places<1))} press={()=>ask(o)}/>)}</Row>:<>
 <Muted>{does[asking].ask}</Muted>
 {needs&&<Field label="Reason for the owner" placeholder="Do not include customer details" maxLength={300} editable={!busy} value={reason} onChangeText={write}/>}
 <Row><Tap label={'Confirm: '+does[asking].label.toLowerCase()} tone={needs?'danger':'primary'} disabled={busy||(needs&&!reason.trim())} press={()=>void decide(item,asking,needs?reason.trim():'')}/>
 <Tap label="Cancel" disabled={busy} press={()=>{ask('');write('')}}/></Row></>}</Card>
}
