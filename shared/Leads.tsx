import React,{useState,useEffect,useRef} from 'react'
import {View,Text,Pressable,ScrollView} from 'react-native'
import Lead from './Lead'
import {staff,type Member} from './Team'
import {useLoad,useAction,type Session} from './data'
import {late,dueText,loadConfig,phone,requestId,summary,validPhone} from './crm'
import {Avatar,Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,Title,color} from './ui'

const size=20
export type Scope=Session & {denied:()=>void}
export default function Leads({open,show,...scope}:Scope & {open:string,show:(id:string)=>void}){
 const {client,workspace,role,denied}=scope
 const owner=role==='owner',staffed=owner||role==='manager'
 const [offset,skip]=useState(0),[stage,filter]=useState(''),[adding,add]=useState(false),[typed,type]=useState(''),[search,find]=useState('')
 const {busy,problem,act}=useAction(denied)
 useEffect(()=>{const timer=setTimeout(()=>{find(typed.trim());skip(0)},350);return ()=>clearTimeout(timer)},[typed])
 const setup=useLoad(async()=>{
   const [config,team]=await Promise.all([loadConfig(client,workspace),owner?client.rpc('member_scopes',{workspace}).throwOnError():null])
   return {config,members:team?staff.parse(team.data):[]}
 },workspace+role)
 const list=useLoad(async()=>summary.parse((await client.rpc('find_leads',{workspace,search,in_stage:stage||null,skip:offset}).throwOnError()).data),[workspace,search,stage,offset,open].join('|'))
 if(setup.failed||list.failed)return <><Title>Leads</Title><Notice>Could not load leads. Refresh to check your access.</Notice><Tap label="Try again" press={()=>{setup.reload();list.reload()}}/></>
 if(!setup.data||!list.data)return <><Title>Leads</Title><Muted>Loading…</Muted></>
 const {config,members}=setup.data,items=list.data.slice(0,size)
 if(open)return <Lead key={open} {...scope} id={open} config={config} members={members} back={()=>show('')}/>
 const address=(id:string|null)=>id?members.find(m=>m.member_id===id)?.address??'Needs review':'Unassigned'
 return <>
 <Row between><Title>Leads</Title><Row><Tap label="Refresh" hint="Refresh Leads" tone="quiet" press={()=>{setup.reload();list.reload()}}/>{role!=='analyst'&&role!=='manager'&&<Tap label={adding?'Close':'Add lead'} tone="primary" press={()=>add(!adding)}/>}</Row></Row>
 {!!problem&&<Notice>{problem}</Notice>}
 {adding&&<NewLead choose={owner} agents={members.filter(m=>m.member_role==='agent')} busy={busy} create={async args=>{
   const done=await act(async()=>{await client.rpc('capture_lead',{workspace,...args}).throwOnError()})
   if(done){add(false);list.reload()}
 }}/>}
 <Field label="Search leads" placeholder="Name, phone or tag" autoCapitalize="none" maxLength={60} value={typed} onChangeText={type}/>
 <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>
 {['',...config.stages.map(s=>s.name)].map(s=><Tap key={s} label={s||'All'} hint={s?'Show '+s:'Show all stages'} selected={stage===s} press={()=>{filter(s);skip(0)}}/>)}</ScrollView>
 {!items.length?<Empty title={search||stage?'No matching leads':'No leads yet'} help={search||stage?'Try another search or stage.':role==='analyst'||staffed&&!owner?'Leads you can access appear here.':'Add a made-up lead to try the workspace.'}/>:
 <Card style={{padding:0,gap:0,overflow:'hidden'}}>{items.map((l,i)=><Pressable key={l.id} accessibilityRole="button" accessibilityLabel={'Open lead '+l.name} onPress={()=>show(l.id)}
   style={({pressed})=>({flexDirection:'row',gap:12,alignItems:'center',padding:14,borderTopWidth:i?1:0,borderColor:color.line,backgroundColor:pressed?color.soft:color.white})}>
 <Avatar name={l.name}/><View style={{flex:1,gap:2}}><Text numberOfLines={1} style={{fontSize:16,fontWeight:'600',color:color.ink}}>{l.name}</Text>
 {(owner||l.phone)&&<Muted lines={1}>{[l.phone,owner&&address(l.assigned)].filter(Boolean).join(' · ')}</Muted>}
 {l.next_due&&<Text style={{fontSize:13,color:late(l.next_due)?color.red:color.amber}}>{dueText(l.next_due)}</Text>}</View><Pill label={l.stage}/></Pressable>)}</Card>}
 <Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-size)}/>:<View/>}{list.data.length>size&&<Tap label="Next" press={()=>skip(offset+size)}/>}</Row>
 </>
}
function NewLead({choose,agents,busy,create}:{choose:boolean,agents:Member[],busy:boolean,create:(args:Record<string,unknown>)=>Promise<void>}){
 const [name,edit]=useState(''),[number,dial]=useState(''),[source,from]=useState(''),[agent,pick]=useState('')
 const request=useRef(requestId())
 const clean=phone(number)
 return <Card><Heading>New lead</Heading><Muted>Use made-up details only.</Muted>
 <Field label="Lead name" maxLength={100} editable={!busy} value={name} onChangeText={edit}/>
 <Field label="Phone (optional)" placeholder="98765 43210" keyboardType="phone-pad" maxLength={20} editable={!busy} value={number} onChangeText={dial}/>
 {!validPhone(clean)&&<Muted>Enter a 10-digit Indian number, or start with + and the country code.</Muted>}
 <Field label="Source (optional)" placeholder="Walk-in, website, referral" maxLength={60} editable={!busy} value={source} onChangeText={from}/>
 {choose&&<><Body strong>Assign to</Body><Row>{agents.map(m=><Tap key={m.member_id} label={m.address} hint={'Assign to '+m.address} selected={agent===m.member_id} disabled={busy} press={()=>pick(m.member_id)}/>)}<Tap label="Nobody yet" selected={!agent} disabled={busy} press={()=>pick('')}/></Row></>}
 <Tap tone="primary" label="Create lead" disabled={busy||!name.trim()||!validPhone(clean)} press={()=>void create({request:request.current,lead_name:name.trim(),lead_phone:clean||null,lead_source:source.trim()||null,assignee:agent||null})}/></Card>
}
