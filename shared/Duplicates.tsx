import React,{useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {Body,Card,Empty,Heading,Muted,Notice,Pill,Row,Tap,Title} from './ui'

const groups=z.array(z.object({phone:z.string(),leads:z.array(z.object({id:z.uuid(),name:z.string(),stage:z.string(),source:z.string().nullable(),assigned:z.string().nullable(),created_at:z.string(),version:z.number()}))}))
export default function Duplicates({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [keep,choose]=useState('')
 const list=useLoad(async()=>groups.parse((await client.rpc('list_duplicates',{workspace}).throwOnError()).data),workspace)
 const merge=async(g:z.infer<typeof groups>[number])=>{
   await act(async()=>{await client.rpc('merge_leads',{workspace,keep,versions:Object.fromEntries(g.leads.map(l=>[l.id,l.version]))}).throwOnError()})
   choose('');list.reload()
 }
 return <><Row between><Title>Duplicate leads</Title><Tap label="Refresh" hint="Refresh Duplicate leads" tone="quiet" press={list.reload}/></Row>
 <Muted>Leads with exactly the same phone number. Family members can share a number, so check before you merge.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {list.failed?<Notice>Could not load duplicates. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Empty title="No duplicates found"/>:
 list.data.map(g=>{const kept=g.leads.find(l=>l.id===keep);return <Card key={g.phone}><Heading>{g.phone}</Heading>
 {g.leads.map(l=><View key={l.id} style={{gap:4}}><Row><Body strong>{l.name}</Body><Pill label={l.stage}/></Row>
 <Muted>{[l.assigned??'Unassigned',l.source,'Added '+new Date(l.created_at).toLocaleDateString([],{day:'numeric',month:'short',year:'numeric'})].filter(Boolean).join(' · ')}</Muted>
 <Row><Tap label={keep===l.id?'Keeping this one':'Keep this one'} hint={'Keep '+l.name} selected={keep===l.id} disabled={busy} press={()=>choose(l.id)}/></Row></View>)}
 {kept&&<><Notice tone="warn">{`This cannot be undone. Notes, follow-ups, consent and conversations move to ${kept.name}, which keeps its own name, stage and assignment. Details that differ are listed in its activity.`}</Notice>
 <Row><Tap tone="primary" label={`Merge into ${kept.name}`} disabled={busy} press={()=>void merge(g)}/><Tap label="Cancel" disabled={busy} press={()=>choose('')}/></Row></>}</Card>})}</>
}
