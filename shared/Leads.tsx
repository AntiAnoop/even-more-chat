import React,{useState} from 'react'
import {View,Text,Pressable} from 'react-native'
import {z} from 'zod'
import {stages} from './model'
import {staff,type Member} from './Team'
import {useLoad,useAction,type Session} from './data'
import {Avatar,Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,Title,color} from './ui'

const lead=z.object({id:z.uuid(),name:z.string(),stage:z.enum(stages),version:z.number(),assigned:z.uuid().nullable().optional()})
type Lead=z.infer<typeof lead>
const size=20
export default function Leads({client,workspace,role,denied}:Session & {denied:()=>void}){
 const owner=role==='owner'
 const [offset,skip]=useState(0),[chosen,choose]=useState(''),[adding,add]=useState(false)
 const {busy,problem,act}=useAction(denied)
 const list=useLoad(async()=>{
   const rows=client.from('leads').select(owner?'id,name,stage,version,assigned':'id,name,stage,version').eq('tenant_id',workspace).order('id').range(offset,offset+size).throwOnError()
   const team=owner?client.rpc('member_scopes',{workspace}).throwOnError():null
   return {leads:z.array(lead).parse((await rows).data),members:team?staff.parse((await team).data):[]}
 },workspace+role+offset)
 const items=(list.data?.leads??[]).slice(0,size),agents=(list.data?.members??[]).filter(m=>m.member_role==='agent')
 const send=async(fn:string,args:Record<string,unknown>)=>{
   const ok=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()})
   list.reload()
   return ok
 }
 const current=items.find(l=>l.id===chosen)
 const address=(id?:string|null)=>id?list.data?.members.find(m=>m.member_id===id)?.address??'Needs review':'Unassigned'
 if(list.failed)return <><Title>Leads</Title><Notice>Could not load leads. Refresh to check your access.</Notice><Tap label="Try again" press={list.reload}/></>
 if(!list.data)return <><Title>Leads</Title><Muted>Loading…</Muted></>
 if(current)return <>
 <Row><Tap label="Back to Leads" press={()=>choose('')}/></Row>
 {!!problem&&<Notice>{problem}</Notice>}
 <Card><Row><Avatar name={current.name}/><View style={{gap:4}}><Title>{current.name}</Title><Pill label={current.stage}/></View></Row></Card>
 <Card><Heading>Stage</Heading>
 {role==='analyst'?<Muted>Your role can view stages but not change them.</Muted>:
 <Row>{stages.map(s=><Tap key={s} label={s} selected={s===current.stage} disabled={busy||s===current.stage} press={()=>void send('move_lead',{lead_id:current.id,expected:current.version,next_stage:s})}/>)}</Row>}
 </Card>
 {owner&&<Assignment key={current.version} item={current} agents={agents} address={address(current.assigned)} busy={busy} send={send}/>}
 </>
 return <>
 <Row between><Title>Leads</Title><Row><Tap label="Refresh" hint="Refresh Leads" tone="quiet" press={list.reload}/>{owner&&<Tap label={adding?'Close':'Add lead'} tone="primary" press={()=>add(!adding)}/>}</Row></Row>
 {!!problem&&<Notice>{problem}</Notice>}
 {adding&&<NewLead agents={agents} busy={busy} create={async(name,assignee)=>{if(await send('create_lead',{lead_name:name,assignee}))add(false)}}/>}
 {!items.length?<Empty title="No leads yet" help={owner?'Add a made-up lead to try the workspace.':'Leads you can access appear here.'}/>:
 <Card style={{padding:0,gap:0,overflow:'hidden'}}>{items.map((l,i)=><Pressable key={l.id} accessibilityRole="button" accessibilityLabel={'Open lead '+l.name} onPress={()=>choose(l.id)}
   style={({pressed})=>({flexDirection:'row',gap:12,alignItems:'center',padding:14,borderTopWidth:i?1:0,borderColor:color.line,backgroundColor:pressed?color.soft:color.white})}>
 <Avatar name={l.name}/><View style={{flex:1,gap:2}}><Text numberOfLines={1} style={{fontSize:16,fontWeight:'600',color:color.ink}}>{l.name}</Text>{owner&&<Muted lines={1}>{address(l.assigned)}</Muted>}</View><Pill label={l.stage}/></Pressable>)}</Card>}
 <Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-size)}/>:<View/>}{list.data.leads.length>size&&<Tap label="Next" press={()=>skip(offset+size)}/>}</Row>
 </>
}
function NewLead({agents,busy,create}:{agents:Member[],busy:boolean,create:(name:string,agent:string)=>Promise<void>}){
 const [name,edit]=useState(''),[agent,pick]=useState('')
 return <Card><Heading>New lead</Heading><Muted>Use made-up details only.</Muted>
 <Field label="Lead name" maxLength={100} editable={!busy} value={name} onChangeText={edit}/>
 {!agents.length?<Muted>Invite an agent from More, then Team, before adding leads.</Muted>:<><Body strong>Assign to</Body><Row>{agents.map(m=><Tap key={m.member_id} label={m.address} selected={agent===m.member_id} disabled={busy} press={()=>pick(m.member_id)}/>)}</Row></>}
 <Tap tone="primary" label="Create lead" disabled={busy||!name.trim()||!agent} press={()=>void create(name.trim(),agent)}/></Card>
}
function Assignment({item,agents,address,busy,send}:{item:Lead,agents:Member[],address:string,busy:boolean,send:(fn:string,args:Record<string,unknown>)=>Promise<boolean>}){
 const [editing,toggle]=useState(false),[target,pick]=useState(item.assigned??'')
 return <Card><Heading>Assigned to</Heading><Body>{address}</Body>
 {!editing?<Tap label="Change assignment" disabled={busy} press={()=>toggle(true)}/>:<>
 <Row>{agents.map(m=><Tap key={m.member_id} label={m.address} hint={'Assign to '+m.address} selected={target===m.member_id} disabled={busy} press={()=>pick(m.member_id)}/>)}
 <Tap label="Unassigned" selected={!target} disabled={busy} press={()=>pick('')}/></Row>
 <Row><Tap tone="primary" label="Save assignment" disabled={busy||target===(item.assigned??'')} press={()=>void send('assign_lead',{lead_id:item.id,expected:item.version,assignee:target||null})}/>
 <Tap label="Cancel" disabled={busy} press={()=>{pick(item.assigned??'');toggle(false)}}/></Row></>}
 </Card>
}
