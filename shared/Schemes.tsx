import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {DayField,MoneyField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {schemeList,type Scheme} from './gift'
import {useUnsaved} from './leave'
import {priceOf} from './property'
import {fill} from './say'
import {money,typed} from './shop'
import {Body,Card,Field,Heading,Muted,Notice,Pill,Row,Tap,color} from './ui'
import {addDays} from './visit'

type Scope=Pick<Session,'client'|'workspace'>&{denied:()=>void}
// Targets for dealer companies, at the bottom of Dealers.
export default function Schemes({client,workspace,boss,denied}:Scope&{boss:boolean}){
 const list=useLoad(async()=>schemeList.parse((await client.rpc('list_schemes',{workspace}).throwOnError()).data),workspace),[editing,edit]=useState<Scheme|'new'|null>(null),d=list.data
 if(list.failed)return <Card><Heading>Dealer schemes</Heading><Notice>Could not load schemes.</Notice><Row><Tap label="Try again" hint="Load schemes again" press={list.reload}/></Row></Card>
 if(!d||!boss&&!d.schemes.length)return null
 if(editing)return <Edit {...{client,workspace,denied}} today={d.today} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{edit(null);list.reload()}}/>
 return <><Card><Heading>Dealer schemes</Heading><Muted>A reward for companies that order enough between two dates. Cancelled and returned orders do not count.</Muted>{boss&&<Row><Tap label="New scheme" press={()=>edit('new')}/></Row>}</Card>
 {d.schemes.map(s=><One key={s.id+':'+s.version} {...{client,workspace,denied,boss}} today={d.today} item={s} edit={()=>edit(s)} changed={list.reload}/>)}</>
}
function One({client,workspace,denied,boss,today,item:s,edit,changed}:Scope&{boss:boolean,today:string,item:Scheme,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[sure,ask]=useState(false),run=async(fn:string,args:object)=>{await act(async()=>{await client.rpc(fn,{workspace,scheme:s.id,...args}).throwOnError()});ask(false);changed()}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{s.title}</Body></View><Pill label={s.ends_on<today?'Scheme is over':s.starts_on>today?'Starts later':'Running now'} tone={s.ends_on<today?'bad':s.starts_on>today?'warn':'good'}/></Row>
 <Body raw>{fill('Order for *, get: *',money(s.target),s.reward)}</Body><Muted raw>{fill('From * to *',dayOf(s.starts_on),dayOf(s.ends_on))}</Muted>{!!problem&&<Notice>{problem}</Notice>}
 {!s.dealers.length&&<Muted>No dealer has ordered in these days yet.</Muted>}
 {s.dealers.map(d=>{const done=d.sold>=s.target;return <View key={d.id} style={{gap:6,borderTopWidth:1,borderColor:color.line,paddingTop:10}}><Row between><View style={{flex:1,minWidth:0}}><Body raw>{[d.name,d.area].filter(Boolean).join(' · ')}</Body></View>{(done||d.given)&&<Pill label={d.given?'Reward given':'Target reached'} tone="good"/>}</Row>
 <View style={{height:6,borderRadius:3,backgroundColor:color.soft,overflow:'hidden'}}><View style={{width:`${Math.min(100,d.sold/s.target*100)}%`,height:6,backgroundColor:color.accent}}/></View><Muted raw>{done?money(d.sold):fill('*, * to go',money(d.sold),money(s.target-d.sold))}</Muted>
 {boss&&(done||d.given)&&<Row><Tap tone={d.given?'quiet':undefined} label={d.given?'Not given yet':'Mark reward as given'} hint={fill(d.given?'Reward of * was not given':'Reward of * was given',d.name)} disabled={busy} press={()=>void run('mark_scheme',{dealer:d.id,given:!d.given})}/></Row>}</View>})}
 {boss&&(sure?<><Notice tone="warn">Remove this scheme? The orders stay.</Notice><Row><Tap tone="danger" label="Yes, remove scheme" disabled={busy} press={()=>void run('remove_scheme',{expected:s.version})}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:
 <Row><Tap tone="quiet" label="Change" hint={fill('Change scheme *',s.title)} disabled={busy} press={edit}/><Tap tone="quiet" label="Remove" hint={fill('Remove scheme *',s.title)} disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
function Edit({client,workspace,denied,today,start,close,done}:Scope&{today:string,start:Scheme|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[title,name]=useState(start?.title??''),[target,aim]=useState(start?typed(start.target):''),[reward,give]=useState(start?.reward??''),[from,begin]=useState(start?.starts_on??today),[to,end]=useState(start?.ends_on??addDays(today,90)),n=priceOf(target)
 const now=JSON.stringify([title,target,reward,from,to]),first=useRef(now).current;useUnsaved(now!==first)
 const wrong=goodDate(from)&&goodDate(to)&&from>to,save=async()=>{if(await act(async()=>{await client.rpc('save_scheme',{workspace,scheme:id.current,expected:start?.version??null,title:title.trim(),goal:n,prize:reward.trim(),starts_on:from,ends_on:to}).throwOnError()}))done()}
 return <Card><Heading>{start?'Change scheme':'New dealer scheme'}</Heading>{!!problem&&<Notice>{problem}</Notice>}<Field label="Scheme name" placeholder="Diwali target" maxLength={80} editable={!busy} value={title} onChangeText={name}/><MoneyField label="Orders needed" text={target} type={aim} busy={busy}/>
 <Field label="Reward for the dealer" placeholder="Trip to Goa" maxLength={200} editable={!busy} value={reward} onChangeText={give}/><DayField label="First day" text={from} type={begin} busy={busy}/><DayField label="Last day" text={to} type={end} busy={busy}/>{wrong&&<Notice>The first day is after the last day.</Notice>}
 <Row><Tap tone="primary" label="Save scheme" disabled={busy||!title.trim()||!n||n<100||!reward.trim()||!goodDate(from)||!goodDate(to)||wrong} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
