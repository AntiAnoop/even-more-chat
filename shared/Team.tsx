import React,{useState} from 'react'
import {z} from 'zod'
import {useLoad,useAction,type Session} from './data'
import {View} from 'react-native'
import Icon from './Icon'
import {Body,Card,Empty,Field,Item,Muted,Notice,Row,Switch,Tap,color,when} from './ui'
import {Told} from './Shell'
import {say} from './say'
import Branches from './Branches'
import GiveLeads from './GiveLeads'

const title=(text:string)=>text.charAt(0).toUpperCase()+text.slice(1)

const roles=['agent','manager','analyst'] as const
export const staff=z.array(z.object({member_id:z.uuid(),address:z.string(),member_role:z.enum(roles),team_name:z.string().nullable()}))
export type Member=z.infer<typeof staff>[number]
const rights=z.record(z.string(),z.object({see_all:z.boolean(),export:z.boolean(),campaigns:z.boolean(),payments:z.boolean().default(false)}))
type Rights=z.infer<typeof rights>[string]
type Props=Session & {denied:()=>void}
export default function Team({client,workspace,role,denied,invites}:Props & {invites:React.ReactNode}){
 const {busy,problem,act}=useAction(denied)
 const list=useLoad(async()=>{
   const [team,may]=await Promise.all([client.rpc('member_scopes',{workspace}).throwOnError(),client.rpc('member_rights',{workspace}).throwOnError()])
   return {people:staff.parse(team.data),may:rights.parse(may.data)}
 },workspace)
 const send=(fn:string,args:Record<string,unknown>)=>void act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()}).then(list.reload)
 return <>
 <Muted>Agents see their own leads. Managers can update leads for their team. Analysts can only read them. Open a person to change what they may do.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {list.failed?<Notice>Could not load members. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.people.length?<Empty title="No members yet" help="Invite an agent below."/>:
 <Card style={{padding:0,paddingVertical:8,gap:0,overflow:'hidden'}}>{list.data.people.map(m=><Editor may={list.data?.may[m.member_id]} key={m.member_id+m.member_role+m.team_name} person={m} send={send} busy={busy}/>)}</Card>}
 {list.data&&<GiveLeads client={client} workspace={workspace} role={role} denied={denied} agents={list.data.people.filter(m=>m.member_role==='agent').map(m=>({id:m.member_id,name:m.address}))}/>}
 {list.data&&<Branches client={client} workspace={workspace} role={role} denied={denied} people={list.data.people.filter(m=>m.member_role!=='analyst').map(m=>({id:m.member_id,name:m.address}))}/>}
 {invites}</>
}
function Editor({person,may,send,busy}:{person:Member,may?:Rights,send:(fn:string,args:Record<string,unknown>)=>void,busy:boolean}){
 const [team,setTeam]=useState(person.team_name??''),[role,setRole]=useState(person.member_role),[confirm,ask]=useState(false),[open,show]=useState(false)
 const name=team.trim(),valid=name?/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(name):role==='agent'
 const right=(ability:string,allowed:boolean)=>send('set_right',{target:person.member_id,ability,allowed})
 return <><Item raw avatar title={person.address} label={'Access for '+person.address} detail={say(title(person.member_role))+' · '+(person.team_name?say('Team')+' '+person.team_name:say('No team'))+(may?.see_all?' · '+say('All leads'):'')} press={()=>show(!open)} end={<Icon name={open?'up':'down'} tint={color.muted}/>}/>
 {open&&<View style={{gap:12,padding:16,paddingTop:4}}><Row>{roles.map(r=><Tap key={r} label={title(r)} hint={r} selected={r===role} disabled={busy} press={()=>setRole(r)}/>)}</Row>
 <Field label="Team name" placeholder="For example north" autoCapitalize="none" editable={!busy} maxLength={40} value={team} onChangeText={setTeam}/>
 {!valid&&<Muted>{name?'Use letters, numbers, hyphens or underscores.':'Managers and analysts need a team.'}</Muted>}
 {confirm?<><Notice>Remove access and unassign this member’s leads?</Notice><Row><Tap tone="danger" label="Confirm revocation" disabled={busy} press={()=>send('remove_agent',{target:person.member_id,pending:false})}/><Tap label="Keep member" press={()=>ask(false)}/></Row></>:
 <Row><Tap tone="primary" label="Save access" disabled={busy||!valid||(role===person.member_role&&name.toLowerCase()===(person.team_name??''))} press={()=>send('set_access',{target:person.member_id,new_role:role,team_name:team})}/><Tap tone="danger" label="Revoke access" disabled={busy} press={()=>ask(true)}/></Row>}
 {may&&!confirm&&<View style={{gap:8,paddingTop:12,borderTopWidth:1,borderColor:color.line}}><Body strong>What this person may do</Body>
 <Switch label="See every lead" help={person.member_role==='analyst'?'Can read all leads in the workspace, not only their team’s.':'Can open all leads and chats in the workspace, and reply to them.'} on={may.see_all} disabled={busy} set={allowed=>right('see_all',allowed)}/>
 {person.member_role!=='analyst'&&<Switch label="Export leads" help="Can save the leads they see as a file." on={may.export} disabled={busy} set={allowed=>right('export',allowed)}/>}
 {person.member_role==='agent'&&<Switch label="Record payments" help="Can mark money as received after checking the bank." on={may.payments} disabled={busy} set={allowed=>right('payments',allowed)}/>}
 {person.member_role==='manager'&&<Switch label="Campaigns and automations" help="Turning this off also stops what they have running." on={may.campaigns} disabled={busy} set={allowed=>right('campaigns',allowed)}/>}
 <Muted>Each switch works at once. A new role puts them back to normal.</Muted></View>}</View>}</>
}
const events=z.array(z.object({id:z.uuid(),event:z.string(),occurred_at:z.string(),actor:z.uuid(),subject:z.uuid(),assigned_role:z.string().nullable(),assigned_team:z.string().nullable()}))
export function History({client,workspace}:Session){
 const [offset,skip]=useState(0)
 const list=useLoad(async()=>{
   const [log,team,me]=await Promise.all([client.from('access_history').select('id,event,occurred_at,actor,subject,assigned_role,assigned_team').eq('tenant_id',workspace).order('occurred_at',{ascending:false}).order('id').range(offset,offset+20).throwOnError(),client.rpc('member_scopes',{workspace}).throwOnError(),client.auth.getSession()])
   return {log:events.parse(log.data),names:Object.fromEntries([...staff.parse(team.data).map(m=>[m.member_id,m.address]),[me.data.session?.user.id??'',say('you')]]) as Record<string,string>}
 },workspace+offset)
 const who=(id:string)=>list.data?.names[id]??say('someone who left'),log=list.data?.log??[]
 return <>
 {list.failed?<Notice>Could not load history. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:<>
 {!log.length?<Empty icon="history" title="No events recorded yet."/>:<Card style={{paddingVertical:4,gap:0}}>
 {log.slice(0,20).map((e,i)=><View key={e.id} style={{flexDirection:'row',gap:12,paddingVertical:12,borderTopWidth:i?1:0,borderColor:color.line}}><View style={{flex:1,minWidth:0,gap:2}}><Body>{title(e.event)}</Body>
 <Muted raw>{say('By')+' '+who(e.actor)+(e.subject!==e.actor&&list.data?.names[e.subject]?' · '+say('for')+' '+who(e.subject):'')}</Muted>{e.assigned_role!==null&&<Muted raw>{say(title(e.assigned_role))+' · '+(e.assigned_team?say('Team')+' '+e.assigned_team:say('No team'))}</Muted>}</View>
 <Muted>{when(e.occurred_at)}</Muted></View>)}</Card>}
 <Row>{offset>0&&<Tap label="Previous" press={()=>skip(offset-20)}/>}{log.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row></>}</>
}
