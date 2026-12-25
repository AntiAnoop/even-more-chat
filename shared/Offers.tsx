import React,{useRef,useState} from 'react'
import {DayField,dayOf} from './DueLine'
import {useBar} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {useUnsaved} from './leave'
import {offerList,offerStates,type Offer} from './offer'
import {fill} from './say'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'
import {addDays} from './visit'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export default function Offers({client,workspace,role,denied}:Session & {denied:()=>void}){
 const list=useLoad(async()=>offerList.parse((await client.rpc('list_offers',{workspace}).throwOnError()).data),workspace),[editing,edit]=useState<Offer|'new'|null>(null)
 useBar({refresh:list.reload,refreshLabel:'Refresh offers'})
 if(list.failed)return <><Notice>Could not load offers.</Notice><Row><Tap label="Try again" hint="Load offers again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 const {today,offers,projects}=list.data,boss=role==='owner'||role==='manager'
 if(editing)return <Edit {...{client,workspace,denied,today,projects}} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{edit(null);list.reload()}}/>
 return <>{boss&&<Row><Tap label="New offer" tone="primary" press={()=>edit('new')}/></Row>}
 {!offers.length?<Empty icon="tag" title="No offers yet" help="Add a festival or launch offer. Your team can send it in a chat until its last date."/>:offers.map(o=><One key={o.id+':'+o.version+':'+o.state} {...{client,workspace,denied,boss}} offer={o} edit={()=>edit(o)} changed={list.reload}/>)}</>
}
function One({client,workspace,denied,boss,offer:o,edit,changed}:Scope & {boss:boolean,offer:Offer,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[sure,ask]=useState(false),[word,tone]=offerStates[o.state],gone=o.state==='over'||o.state==='stopped'
 const stop=async()=>{if(await act(async()=>{await client.rpc('stop_offer',{workspace,offer:o.id,expected:o.version}).throwOnError()}))changed()}
 return <Card><Row between><Body strong raw>{o.title}</Body><Pill label={word} tone={tone}/></Row>{!!o.details&&<Body raw>{o.details}</Body>}{!!o.project_name&&<Muted raw>{o.project_name}</Muted>}
 <Muted raw>{o.state==='soon'?fill('From * to *',dayOf(o.starts_on),dayOf(o.ends_on)):fill('Last date: *',dayOf(o.ends_on))}</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {boss&&(sure?<><Notice tone="warn">{gone?'Remove this offer from the list?':'Stop this offer now? Nobody can send it any more. Customers who already have it keep the message.'}</Notice><Row><Tap label={gone?'Yes, remove it':'Yes, stop it'} tone="danger" disabled={busy} press={()=>void stop()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>
 :<Row><Tap label={gone?'Use again':'Edit'} hint={(gone?'Use again ':'Edit offer ')+o.title} press={edit}/><Tap tone="quiet" label={gone?'Remove':'Stop offer'} hint={(gone?'Remove offer ':'Stop offer ')+o.title} press={()=>ask(true)}/></Row>)}</Card>
}
function Edit({client,workspace,denied,today,projects,start,close,done}:Scope & {today:string,projects:{id:string,name:string}[],start:Offer|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),old=!!start&&start.ends_on<today
 const [title,name]=useState(start?.title??''),[details,tell]=useState(start?.details??''),[from,begin]=useState(!start||old?today:start.starts_on),[to,end]=useState(start?start.ends_on:addDays(today,7)),[project,choose]=useState<string|null>(start?.project??null)
 useUnsaved(title!==(start?.title??'')||details!==(start?.details??''))
 const dates=goodDate(from)&&goodDate(to),past=dates&&to<today,wrong=dates&&from>to
 const save=async()=>{if(await act(async()=>{await client.rpc('save_offer',{workspace,offer:id.current,expected:start?.version??null,title:title.trim(),details:details.trim(),starts_on:from,ends_on:to,project}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit offer':'New offer'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <Field label="Offer name" placeholder="For example Diwali offer" maxLength={80} editable={!busy} value={title} onChangeText={name}/>
 <Field label="What the customer gets" multiline maxLength={600} editable={!busy} value={details} onChangeText={tell}/>
 <DayField label="First day" text={from} type={begin} busy={busy}/><DayField label="Last day" text={to} type={end} busy={busy}/>
 {past?<Notice>The last day is already over.</Notice>:wrong&&<Notice>The last day must come after the first day.</Notice>}
 {!!projects.length&&<><Body strong>For which project?</Body><Row><Tap label="All projects" selected={!project} disabled={busy} press={()=>choose(null)}/>{projects.slice(0,30).map(p=><Tap raw key={p.id} label={p.name} selected={project===p.id} disabled={busy} press={()=>choose(p.id)}/>)}</Row></>}
 <Row><Tap label="Save offer" tone="primary" disabled={busy||!title.trim()||!dates||past||wrong} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
