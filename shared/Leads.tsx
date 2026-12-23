import React,{useState,useEffect,useRef} from 'react'
import {say} from './say'
import {View,Text} from 'react-native'
import Board from './Board'
import Lead from './Lead'
import {Chips,Fab,Screen,Split,Told,chipSize} from './Shell'
import {leaving,useUnsaved} from './leave'
import {staff,type Member} from './Team'
import {useLoad,useAction,type Session} from './data'
import {late,dueText,loadConfig,phone,requestId,summary,validPhone} from './crm'
import {Body,Card,Empty,Field,IconTap,Item,Muted,Notice,Pill,Row,Search,Tap,color} from './ui'

const size=20
export type Scope=Session & {denied:()=>void}
export default function Leads({open,show:view,message,...scope}:Scope & {open:string,show:(id:string)=>void,message?:(lead:string)=>void}){
 const {client,workspace,role,denied}=scope
 const owner=role==='owner',staffed=owner||role==='manager'
 const [offset,skip]=useState(0),[stage,filter]=useState(''),[adding,add]=useState(false),[typed,type]=useState(''),[search,find]=useState(''),[boarded,board]=useState(false),[turn,again]=useState(0)
 const {busy,problem,act}=useAction(denied),place=useRef(0),show=(id:string)=>{if(id!==open)leaving(()=>view(id))}
 useEffect(()=>{if(typed.trim()===search)return;const timer=setTimeout(()=>{find(typed.trim());skip(0)},350);return ()=>clearTimeout(timer)},[typed,search])
 const setup=useLoad(async()=>{
   const [config,team]=await Promise.all([loadConfig(client,workspace),owner?client.rpc('member_scopes',{workspace}).throwOnError():null])
   return {config,members:team?staff.parse(team.data):[]}
 },workspace+role,true)
 const asked=[search,stage,offset].join('|')
 const list=useLoad(async()=>({asked,rows:summary.parse((await client.rpc('find_leads',{workspace,search,in_stage:stage||null,skip:offset}).throwOnError()).data)}),[workspace,asked,open].join('|'))
 const reload=()=>{setup.reload();list.reload();again(n=>n+1)}
 const page=(children:React.ReactNode,float?:React.ReactNode,fixed=false)=><Screen plain fixed={fixed} place={place} top={asked} title="Leads" actions={<><IconTap icon={fixed?'leadsLine':'fields'} label={fixed?'Show as list':'Show as board'} press={()=>leaving(()=>{view('');add(false);board(!fixed)})}/><IconTap icon="refresh" label="Refresh Leads" press={reload}/></>} float={float}>{children}</Screen>
 // Without an answer the open lead stays, with anything typed in it.
 const cut=list.failed&&list.lost
 if(setup.failed||list.failed&&!cut)return page(<View style={{padding:16,gap:12}}><Notice>Could not load leads. Refresh to check your access.</Notice><Tap label="Try again" press={reload}/></View>)
 if(!setup.data||!list.data&&!cut&&!open&&!adding)return page(<View style={{padding:16}}><Muted>Loading…</Muted></View>)
 const {config,members}=setup.data,fresh=list.data?.asked===asked,rows=fresh?list.data!.rows:[],items=rows.slice(0,size)
 const address=(id:string|null)=>id?members.find(m=>m.member_id===id)?.address??'Needs review':'Unassigned'
 const fab=role!=='analyst'&&role!=='manager'&&<Fab icon="add" label="Add lead" press={()=>leaving(()=>{view('');add(true)})}/>
 if(boarded&&!open&&!adding)return page(<><View style={{paddingHorizontal:16,paddingTop:4,paddingBottom:12,maxWidth:480}}><Search label="Search leads" placeholder="Name, phone, tag or detail" maxLength={60} value={typed} onChangeText={type}/></View><Board {...scope} search={search} turn={turn} open={show} address={address}/></>,fab,true)
 const column=page(<><View style={{paddingHorizontal:16,paddingTop:4,gap:8}}><Search label="Search leads" placeholder="Name, phone, tag or detail" maxLength={60} value={typed} onChangeText={type}/></View>
 <Chips>{['',...config.stages.map(s=>s.name)].map(s=><Tap key={s} style={chipSize} raw={!!s} label={s||say('All')} hint={s?'Show '+s:'Show all stages'} selected={stage===s} press={()=>{filter(s);skip(0)}}/>)}</Chips>
 {cut?<View style={{padding:16,gap:12}}><Notice>Could not load leads. Refresh to check your access.</Notice><Tap label="Try again" press={reload}/></View>:!fresh?<View style={{padding:16}}><Muted>Loading…</Muted></View>:!items.length&&<Empty icon="leadsLine" title={search||stage?'No matching leads':'No leads yet'} help={search||stage?'Try another search or stage.':role==='analyst'||staffed&&!owner?'Leads you can access appear here.':'Add a made-up lead to try the workspace.'}/>}
 {items.map(l=><Item raw key={l.id} avatar title={l.name} label={'Open lead '+l.name} selected={l.id===open} press={()=>show(l.id)} beside={<Pill raw label={l.stage} shade={config.stages.find(s=>s.name===l.stage)?.color}/>}
   detail={<>{(owner||l.phone)&&<Muted lines={1}>{[l.phone,owner&&address(l.assigned).split('@')[0]].filter(Boolean).join(' · ')}</Muted>}{l.next_due&&<Text style={{fontSize:13,color:late(l.next_due)?color.red:color.amber}}>{dueText(l.next_due)}</Text>}</>}/>)}
 <View style={{padding:16}}><Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-size)}/>:<View/>}{rows.length>size&&<Tap label="Next" press={()=>skip(offset+size)}/>}</Row></View></>,
 fab)
 const detail=open?<Lead key={open} {...scope} id={open} config={config} members={members} back={()=>view('')} message={message}/>:adding?<Screen title="New lead" back={()=>add(false)} backLabel="Back to Leads">{!!problem&&<Told>{problem}</Told>}<NewLead choose={owner} agents={members.filter(m=>m.member_role==='agent')} busy={busy} create={async args=>{
   const done=await act(async()=>{await client.rpc('capture_lead',{workspace,...args}).throwOnError()})
   if(done){add(false);list.reload()}
 }}/></Screen>:null
 return <Split list={column} detail={detail} empty={<Empty icon="leadsLine" title="Choose a lead"/>}/>
}
function NewLead({choose,agents,busy,create}:{choose:boolean,agents:Member[],busy:boolean,create:(args:Record<string,unknown>)=>Promise<void>}){
 const [name,edit]=useState(''),[number,dial]=useState(''),[source,from]=useState(''),[agent,pick]=useState('')
 const request=useRef(requestId())
 const clean=phone(number);useUnsaved(!!(name.trim()||number.trim()||source.trim()))
 return <Card><Muted>Use made-up details only.</Muted>
 <Field label="Lead name" maxLength={100} editable={!busy} value={name} onChangeText={edit}/>
 <Field label="Phone (optional)" placeholder="98765 43210" keyboardType="phone-pad" maxLength={20} editable={!busy} value={number} onChangeText={dial}/>
 {!validPhone(clean)&&<Muted>Enter a 10-digit Indian number, or start with + and the country code.</Muted>}
 <Field label="Source (optional)" placeholder="Walk-in, website, referral" maxLength={60} editable={!busy} value={source} onChangeText={from}/>
 {choose&&<><Body strong>Assign to</Body><Row>{agents.map(m=><Tap raw key={m.member_id} label={m.address} hint={'Assign to '+m.address} selected={agent===m.member_id} disabled={busy} press={()=>pick(m.member_id)}/>)}<Tap label="Nobody yet" selected={!agent} disabled={busy} press={()=>pick('')}/></Row></>}
 <Tap tone="primary" label="Create lead" disabled={busy||!name.trim()||!validPhone(clean)} press={()=>void create({request:request.current,lead_name:name.trim(),lead_phone:clean||null,lead_source:source.trim()||null,assignee:agent||null})}/></Card>
}
