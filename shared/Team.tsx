import React,{useState} from 'react'
import Unconfirmed from './Unconfirmed'
import {z} from 'zod'
import {useLoad,useAction,type Session} from './data'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

const roles=['agent','manager','analyst'] as const
export const staff=z.array(z.object({member_id:z.uuid(),address:z.string(),member_role:z.enum(roles),team_name:z.string().nullable()}))
export type Member=z.infer<typeof staff>[number]
type Props=Session & {denied:()=>void}
export default function Team({client,workspace,denied,invites}:Props & {invites:React.ReactNode}){
 const {busy,problem,act}=useAction(denied)
 const list=useLoad(async()=>staff.parse((await client.rpc('member_scopes',{workspace}).throwOnError()).data),workspace)
 const send=(fn:string,args:Record<string,unknown>)=>void act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()}).then(list.reload)
 return <>
 <Muted>Agents see their own leads. Managers can update leads for their team. Analysts can only read them.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {list.failed?<Notice>Could not load members. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Empty title="No members yet" help="Invite an agent below."/>:
 list.data.map(m=><Editor key={m.member_id+m.member_role+m.team_name} person={m} send={send} busy={busy}/>)}
 {invites}</>
}
function Editor({person,send,busy}:{person:Member,send:(fn:string,args:Record<string,unknown>)=>void,busy:boolean}){
 const [team,setTeam]=useState(person.team_name??''),[role,setRole]=useState(person.member_role),[confirm,ask]=useState(false)
 const name=team.trim(),valid=name?/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(name):role==='agent'
 return <Card><Body strong>{person.address}</Body>
 <Row><Pill label={person.member_role}/><Muted>{person.team_name??'No team'}</Muted></Row>
 <Row>{roles.map(r=><Tap key={r} label={r} selected={r===role} disabled={busy} press={()=>setRole(r)}/>)}</Row>
 <Field label="Team name" placeholder="For example north" autoCapitalize="none" editable={!busy} maxLength={40} value={team} onChangeText={setTeam}/>
 {!valid&&<Muted>{name?'Use letters, numbers, hyphens or underscores.':'Managers and analysts need a team.'}</Muted>}
 <Tap tone="primary" label="Save access" disabled={busy||!valid||(role===person.member_role&&name.toLowerCase()===(person.team_name??''))} press={()=>send('set_access',{target:person.member_id,new_role:role,team_name:team})}/>
 {confirm?<><Notice>Remove access and unassign this member’s leads?</Notice><Row><Tap tone="danger" label="Confirm revocation" disabled={busy} press={()=>send('remove_agent',{target:person.member_id,pending:false})}/><Tap label="Keep member" press={()=>ask(false)}/></Row></>:
 <Tap tone="danger" label="Revoke access" disabled={busy} press={()=>ask(true)}/>}
 </Card>
}
const events=z.array(z.object({id:z.uuid(),event:z.string(),occurred_at:z.string(),actor:z.uuid(),subject:z.uuid(),assigned_role:z.string().nullable(),assigned_team:z.string().nullable()}))
export function History({client,workspace}:Session){
 const [offset,skip]=useState(0)
 const list=useLoad(async()=>events.parse((await client.from('access_history').select('id,event,occurred_at,actor,subject,assigned_role,assigned_team').eq('tenant_id',workspace).order('occurred_at',{ascending:false}).order('id').range(offset,offset+20).throwOnError()).data),workspace+offset)
 return <>
 {list.failed?<Notice>Could not load history. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:<>
 {!list.data.length&&<Empty title="No events recorded yet."/>}
 {list.data.slice(0,20).map(e=><Card key={e.id}><Heading>{e.event}</Heading><Muted>{new Date(e.occurred_at).toLocaleString()}</Muted>
 <Muted>{'By '+e.actor.slice(0,8)+' · For '+e.subject.slice(0,8)}</Muted>{e.assigned_role!==null&&<Muted>{e.assigned_role} · {e.assigned_team??'No team'}</Muted>}</Card>)}
 <Row>{offset>0&&<Tap label="Previous" press={()=>skip(offset-20)}/>}{list.data.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row></>}</>
}
const units=z.array(z.object({resource:z.enum(['outbound','automation']),committed:z.number().int().nonnegative(),held:z.number().int().nonnegative()}))
export function Usage(session:Session){
 const {client,workspace}=session
 const list=useLoad(async()=>units.parse((await client.rpc('demo_usage',{workspace}).throwOnError()).data),workspace)
 return <><Muted>Simulated units used today (UTC) and holds from all days. The CRM itself is free.</Muted>
 {list.failed?<Notice>Could not load usage. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Empty title="No usage recorded"/>:
 list.data.map(u=><Card key={u.resource}><Heading>{u.resource==='outbound'?'Outbound replies':'Automation'}</Heading><Body>{u.committed+' used today · '+u.held+' on hold'}</Body></Card>)}
 <Unconfirmed {...session} settled={list.reload}/></>
}
