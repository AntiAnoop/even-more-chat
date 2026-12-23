import React,{useState} from 'react'
import {Text} from 'react-native'
import {z} from 'zod'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {fill,say,when} from './say'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,color} from './ui'
import {Told} from './Shell'

const keys=z.array(z.object({id:z.uuid(),name:z.string(),hint:z.string(),scopes:z.array(z.string()),expires_at:z.string(),revoked_at:z.string().nullable(),last_used_at:z.string().nullable()}))
const uses:[string,string][]=[['leads:write','Add leads'],['leads:read','Read all leads']]
const date=(d:string)=>when(d,{day:'numeric',month:'short',year:'numeric'})
export default function ApiKeys({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [name,edit]=useState(''),[scopes,allow]=useState<string[]>(['leads:write']),[secret,reveal]=useState(''),[sure,ask]=useState('')
 const list=useLoad(async()=>keys.parse((await client.rpc('list_api_keys',{workspace}).throwOnError()).data),workspace)
 const create=async()=>{
   const done=await act(async()=>{reveal(z.string().parse((await client.rpc('create_api_key',{workspace,label:name.trim(),allow:scopes,valid_days:90}).throwOnError()).data))},{lost:'No answer came back, so a key may have been made that you cannot see. If it is in the list below, revoke it and create a new one.'})
   if(done)edit('');list.reload()
 }
 return <><Muted>Connect your website form or tools like n8n. Your developer needs the API guide that comes with this project.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {!!secret&&<Card><Notice tone="warn">Copy this key now. It is shown only once. Never put it in a public web page.</Notice><Text selectable style={{fontSize:15,fontWeight:'600',color:color.ink}}>{secret}</Text><Tap label="I have copied it" press={()=>reveal('')}/></Card>}
 <Card><Heading>New key</Heading><Field label="Key name" placeholder="Website form" maxLength={60} editable={!busy} value={name} onChangeText={edit}/>
 <Body strong>It can</Body><Row>{uses.map(([id,label])=><Tap key={id} label={label} selected={scopes.includes(id)} disabled={busy} press={()=>allow(scopes.includes(id)?scopes.filter(s=>s!==id):[...scopes,id])}/>)}</Row>
 <Muted>Works for 90 days, up to 60 calls a minute. Added leads have no marketing permission.</Muted>
 <Tap tone="primary" label="Create key" disabled={busy||!name.trim()||!scopes.length} press={()=>void create()}/></Card>
 {list.failed?<Notice>Could not load keys. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Empty icon="key" title="No keys yet"/>:
 list.data.map(k=>{const ended=!!k.revoked_at||new Date(k.expires_at)<new Date();return <Card key={k.id}><Row between><Heading raw>{k.name}</Heading><Pill tone={ended?'bad':'good'} label={k.revoked_at?'Revoked':ended?'Expired':'Active'}/></Row>
 <Muted>{`${fill('Ends in *',k.hint)} · ${k.scopes.map(s=>say(uses.find(u=>u[0]===s)?.[1]??s)).join(', ')}`}</Muted><Muted>{`${fill('Expires *',date(k.expires_at))} · ${k.last_used_at?fill('Last used *',date(k.last_used_at)):'Never used'}`}</Muted>
 {!ended&&(sure===k.id?<Row><Tap tone="danger" label="Yes, revoke it" hint={'Confirm revoking '+k.name} disabled={busy} press={()=>void act(async()=>{await client.rpc('revoke_api_key',{workspace,key_id:k.id}).throwOnError()}).then(()=>{ask('');list.reload()})}/><Tap label="Keep it" press={()=>ask('')}/></Row>:<Row><Tap tone="danger" label="Revoke" hint={'Revoke '+k.name} disabled={busy} press={()=>ask(k.id)}/></Row>)}</Card>})}</>
}
