import React,{useState} from 'react'
import {z} from 'zod'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {saveFile} from './files'
import {Card,Field,Heading,Muted,Notice,Row,Tap,Title} from './ui'

const settings=z.object({name:z.string(),time_zone:z.string(),keep_days:z.number(),closed_at:z.string().nullable(),delete_at:z.string().nullable()})
const files=z.array(z.object({lead:z.object({id:z.uuid()}).loose()}).loose())
const zones:[string,string][]=[['Asia/Kolkata','India'],['Asia/Dubai','Dubai'],['Asia/Singapore','Singapore'],['Europe/London','London'],['America/New_York','New York'],['Australia/Sydney','Sydney']]
const day=(d:string)=>new Date(d).toLocaleDateString([],{day:'numeric',month:'long',year:'numeric'})
export default function WorkspaceData({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [asking,ask]=useState(false),[typed,type]=useState(''),[note,tell]=useState('')
 const item=useLoad(async()=>settings.parse((await client.rpc('workspace_settings',{workspace}).throwOnError()).data),workspace)
 const send=async(fn:string,args:Record<string,unknown>={})=>{
   tell('');const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()})
   item.reload();return done
 }
 const save=()=>void act(async()=>{
   tell('')
   const all:z.infer<typeof files>=[]
   for(;;){
     const page=files.parse((await client.rpc('export_workspace',{workspace,after:all.at(-1)?.lead.id??null}).throwOnError()).data)
     all.push(...page)
     if(page.length<50)break
   }
   await saveFile('workspace-data.json','application/json',JSON.stringify(all,null,1))
   tell(`Exported ${all.length} ${all.length===1?'lead':'leads'}.`)
 })
 const s=item.data
 if(item.failed)return <><Title>Data and closing</Title><Notice>Could not load settings. Refresh to check your access.</Notice><Tap label="Try again" press={item.reload}/></>
 if(!s)return <><Title>Data and closing</Title><Muted>Loading…</Muted></>
 return <><Title>Data and closing</Title>{!!problem&&<Notice>{problem}</Notice>}{!!note&&<Notice tone="warn">{note}</Notice>}
 {s.closed_at&&<Card><Heading>This workspace is closed</Heading><Notice>{`Everything in it is deleted permanently after ${day(s.delete_at??s.closed_at)}.`}</Notice><Muted>Nothing is sent and your team has no access. Incoming messages are still recorded until then, so a STOP is never lost.</Muted><Tap tone="primary" label="Reopen workspace" disabled={busy} press={()=>void send('reopen_workspace')}/></Card>}
 <Card><Heading>Time zone</Heading><Muted>Used for reports and office hours in automations. Daily limits still reset at midnight UTC.</Muted>
 <Row>{(zones.some(x=>x[0]===s.time_zone)?zones:[...zones,[s.time_zone,s.time_zone] as [string,string]]).map(([id,label])=><Tap key={id} label={label} hint={'Time zone '+label} selected={s.time_zone===id} disabled={busy} press={()=>void send('save_workspace_settings',{zone:id,days:s.keep_days})}/>)}</Row></Card>
 <Keep key={s.keep_days} days={s.keep_days} busy={busy} save={days=>void send('save_workspace_settings',{zone:s.time_zone,days})}/>
 <Card><Heading>Export everything</Heading><Muted>One file with every lead, its notes, follow-ups, consent and messages. Conversations not linked to a lead are not included. Keep the file safe.</Muted><Tap label={busy?'Preparing…':'Export workspace data'} disabled={busy} press={save}/></Card>
 {!s.closed_at&&<Card><Heading>Close this workspace</Heading><Muted>Export your data first.</Muted>{!asking?<Row><Tap tone="danger" label="Close workspace" disabled={busy} press={()=>ask(true)}/></Row>:<>
 <Notice>Campaigns, automations, webhooks and API keys stop now, waiting replies are cancelled, and your team loses access. You can reopen it for 30 days. After that all its data is deleted and cannot be recovered. Sign-in accounts stay.</Notice>
 <Field label={`Type ${s.name} to confirm`} autoCapitalize="none" autoCorrect={false} editable={!busy} value={typed} onChangeText={type}/>
 <Row><Tap tone="danger" label="Close it" disabled={busy||typed.trim()!==s.name.trim()} press={()=>void send('close_workspace',{typed}).then(done=>{if(done){ask(false);type('')}})}/><Tap label="Keep it open" disabled={busy} press={()=>{ask(false);type('')}}/></Row></>}</Card>}</>
}
function Keep({days,busy,save}:{days:number,busy:boolean,save:(days:number)=>void}){
 const [next,pick]=useState(days)
 return <Card><Heading>Keep message text for</Heading><Row>{([[30,'30 days'],[90,'90 days'],[180,'6 months'],[365,'1 year']] as const).map(([n,label])=><Tap key={n} label={label} hint={'Keep messages '+label} selected={next===n} disabled={busy} press={()=>pick(n)}/>)}</Row>
 <Muted>Older message text is removed automatically. Leads, notes and follow-ups stay.</Muted>
 {next!==days&&<>{next<days&&<Notice>{`Text older than ${next} days will be removed soon and cannot be recovered.`}</Notice>}<Row><Tap tone={next<days?'danger':'primary'} label="Save" hint="Save message time" disabled={busy} press={()=>save(next)}/><Tap label="Cancel" disabled={busy} press={()=>pick(days)}/></Row></>}</Card>
}
