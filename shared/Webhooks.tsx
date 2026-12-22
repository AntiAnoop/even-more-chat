import React,{useState} from 'react'
import {Text,View} from 'react-native'
import {z} from 'zod'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,Title,color} from './ui'

const hooks=z.array(z.object({id:z.uuid(),url:z.string(),events:z.array(z.string()),enabled:z.boolean(),
 recent:z.array(z.object({id:z.uuid(),event:z.string(),state:z.string(),attempts:z.number(),status:z.number().nullable(),created_at:z.string()}))}))
const kinds:[string,string][]=[['lead.created','Lead added'],['lead.stage_changed','Stage changed']]
const states:Record<string,string>={pending:'Waiting',sending:'Sending',delivered:'Accepted',failed:'Failed'}
const name=(event:string)=>kinds.find(k=>k[0]===event)?.[1]??event
export default function Webhooks({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [address,edit]=useState(''),[wanted,want]=useState(kinds.map(k=>k[0])),[secret,reveal]=useState(''),[sure,ask]=useState('')
 const list=useLoad(async()=>hooks.parse((await client.rpc('list_webhooks',{workspace}).throwOnError()).data),workspace)
 const send=async(fn:string,args:Record<string,unknown>,shows=false)=>{
   const done=await act(async()=>{const {data}=await client.rpc(fn,{workspace,...args}).throwOnError();if(shows)reveal(z.string().parse(data))})
   ask('');list.reload();return done
 }
 return <><Row between><Title>Webhooks</Title><Tap label="Refresh" hint="Refresh Webhooks" tone="quiet" press={list.reload}/></Row>
 <Muted>Tell another tool when something happens to a lead. In practice mode nothing leaves this app.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {!!secret&&<Card><Notice tone="warn">Copy this signing secret now. It is shown only once.</Notice><Text selectable style={{fontSize:15,fontWeight:'600',color:color.ink}}>{secret}</Text><Tap label="I have copied it" press={()=>reveal('')}/></Card>}
 <Card><Heading>New webhook</Heading><Field label="Address" placeholder="https://hooks.example.com/crm" autoCapitalize="none" autoCorrect={false} maxLength={500} editable={!busy} value={address} onChangeText={edit}/>
 <Body strong>Send when</Body><Row>{kinds.map(([id,label])=><Tap key={id} label={label} selected={wanted.includes(id)} disabled={busy} press={()=>want(wanted.includes(id)?wanted.filter(w=>w!==id):[...wanted,id])}/>)}</Row>
 <Muted>Only the lead ID and stage are sent. Up to 5 public https addresses.</Muted>
 <Tap tone="primary" label="Add webhook" disabled={busy||!/^https:\/\/\S+\.\S+/.test(address.trim())||!wanted.length} press={()=>void send('create_webhook',{address:address.trim(),wanted},true).then(done=>{if(done)edit('')})}/></Card>
 {list.failed?<Notice>Could not load webhooks. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Empty title="No webhooks yet"/>:
 list.data.map(w=><Card key={w.id}><Row between><Pill tone={w.enabled?'good':'warn'} label={w.enabled?'On':'Off'}/></Row><Body strong>{w.url}</Body><Muted>{w.events.map(name).join(', ')}</Muted>
 {w.recent.map(d=><View key={d.id} style={{gap:4}}><Body>{`${name(d.event)} · ${states[d.state]??d.state}${d.status?' · '+d.status:''}`}</Body><Muted>{`${new Date(d.created_at).toLocaleString([],{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})} · tried ${d.attempts} ${d.attempts===1?'time':'times'}`}</Muted>
 {d.state==='failed'&&<Row><Tap label="Try again" hint={'Send again '+d.id} disabled={busy} press={()=>void send('retry_webhook',{delivery:d.id})}/></Row>}</View>)}
 {sure===w.id?<Row><Tap tone="danger" label="Yes, remove it" hint={'Confirm removing '+w.url} disabled={busy} press={()=>void send('change_webhook',{webhook:w.id,change:'remove'})}/><Tap label="Keep it" press={()=>ask('')}/></Row>:
 <Row><Tap label={w.enabled?'Turn off':'Turn on'} hint={(w.enabled?'Turn off ':'Turn on ')+w.url} disabled={busy} press={()=>void send('change_webhook',{webhook:w.id,change:w.enabled?'off':'on'})}/>
 <Tap label="New secret" hint={'New secret for '+w.url} disabled={busy} press={()=>void send('rotate_webhook',{webhook:w.id},true)}/><Tap tone="danger" label="Remove" hint={'Remove '+w.url} disabled={busy} press={()=>ask(w.id)}/></Row>}</Card>)}</>
}
