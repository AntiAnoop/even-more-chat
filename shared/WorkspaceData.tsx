import React,{useState} from 'react'
import {z} from 'zod'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {saveFile} from './files'
import {fill,say,when} from './say'
import {Card,Choice,Field,Heading,Muted,Notice,Row,Tap} from './ui'
import {Told} from './Shell'

const settings=z.object({name:z.string(),time_zone:z.string(),keep_days:z.number(),closed_at:z.string().nullable(),delete_at:z.string().nullable()})
const files=z.array(z.object({lead:z.object({id:z.uuid()}).loose()}).loose())
const chats=z.array(z.object({
 thread_id:z.uuid(),opted_out:z.boolean(),
 messages:z.array(z.object({at:z.string(),direction:z.enum(['in','out']),state:z.string().nullable(),delivery:z.string().nullable(),text:z.string()})),
 conversation_notes:z.array(z.object({at:z.string(),text:z.string()})),
 files:z.array(z.object({id:z.uuid(),at:z.string(),name:z.string(),type:z.string(),size:z.number().int().nonnegative()}))
})).max(20)
const zones:[string,string][]=[['Asia/Kolkata','India'],['Asia/Dubai','Dubai'],['Asia/Singapore','Singapore'],['Europe/London','London'],['America/New_York','New York'],['Australia/Sydney','Sydney']]
const day=(d:string)=>when(d,{day:'numeric',month:'long',year:'numeric'})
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
 const saveChats=()=>void act(async()=>{
   tell('')
   const all:z.infer<typeof chats>=[]
   for(;;){
     const after=all.at(-1)?.thread_id??null
     const page=chats.parse((await client.rpc('export_unlinked_chats',{workspace,after}).throwOnError()).data)
     for(const chat of page){
       if(chat.thread_id<=(all.at(-1)?.thread_id??''))throw Error('Invalid chat cursor')
       all.push(chat)
     }
     if(page.length<20)break
   }
   if(!all.length){tell(say('No unlinked chats to export.'));return}
   await saveFile('unlinked-chats.json','application/json',JSON.stringify(all,null,1))
   tell(say('Unlinked chats exported.'))
 })
 const s=item.data,places=zones.map(([id,name])=>[id,say(name)] as [string,string])
 if(item.failed)return <><Notice>Could not load settings. Refresh to check your access.</Notice><Tap label="Try again" press={item.reload}/></>
 if(!s)return <><Muted>Loading…</Muted></>
 return <>{!!problem&&<Told>{problem}</Told>}{!!note&&<Told tone="warn">{note}</Told>}
 {s.closed_at&&<Card><Heading>This workspace is closed</Heading><Notice>{fill('Everything in it is deleted permanently after *.',day(s.delete_at??s.closed_at))}</Notice><Muted>Nothing is sent and your team has no access. Incoming messages are still recorded until then, so a STOP is never lost.</Muted><Tap tone="primary" label="Reopen workspace" disabled={busy} press={()=>void send('reopen_workspace')}/></Card>}
 <Card><Choice label="Time zone" value={s.time_zone} options={zones.some(x=>x[0]===s.time_zone)?places:[...places,[s.time_zone,s.time_zone] as [string,string]]} disabled={busy} pick={id=>void send('save_workspace_settings',{zone:id,days:s.keep_days})}/><Muted>Used for reports and office hours in automations. Daily limits still reset at midnight UTC.</Muted></Card>
 <Keep key={s.keep_days} days={s.keep_days} busy={busy} save={days=>void send('save_workspace_settings',{zone:s.time_zone,days})}/>
 <Card><Heading>Export lead data</Heading><Muted>One file with every lead, its notes, follow-ups, consent and messages. Conversations not linked to a lead are not included. Keep the file safe.</Muted><Tap label={busy?'Preparing…':'Export workspace data'} disabled={busy} press={save}/></Card>
 <Card><Heading>Unlinked chats</Heading><Muted>Download messages, notes and file details for chats without a lead. Attachments are excluded.</Muted><Tap label="Export unlinked chats" disabled={busy} press={saveChats}/></Card>
 {!s.closed_at&&<Card><Heading>Close this workspace</Heading><Muted>Export your data first.</Muted>{!asking?<Row><Tap tone="danger" label="Close workspace" disabled={busy} press={()=>ask(true)}/></Row>:<>
 <Notice>Campaigns, automations, webhooks and API keys stop now, waiting replies are cancelled, and your team loses access. You can reopen it for 30 days. After that all its data is deleted and cannot be recovered. Sign-in accounts stay.</Notice>
 <Field label={fill('Type * to confirm',s.name)} autoCapitalize="none" autoCorrect={false} editable={!busy} value={typed} onChangeText={type}/>
 <Row><Tap tone="danger" label="Close it" disabled={busy||typed.trim()!==s.name.trim()} press={()=>void send('close_workspace',{typed}).then(done=>{if(done){ask(false);type('')}})}/><Tap label="Keep it open" disabled={busy} press={()=>{ask(false);type('')}}/></Row></>}</Card>}</>
}
function Keep({days,busy,save}:{days:number,busy:boolean,save:(days:number)=>void}){
 const [next,pick]=useState(days)
 return <Card><Heading>Keep message text for</Heading><Row>{([[30,'30 days'],[90,'90 days'],[180,'6 months'],[365,'1 year']] as const).map(([n,label])=><Tap key={n} label={label} hint={'Keep messages '+say(label)} selected={next===n} disabled={busy} press={()=>pick(n)}/>)}</Row>
 <Muted>Older message text is removed automatically. Leads, notes and follow-ups stay.</Muted>
 {next!==days&&<>{next<days&&<Notice>{`Text older than ${next} days will be removed soon and cannot be recovered.`}</Notice>}<Row><Tap tone={next<days?'danger':'primary'} label="Save" hint="Save message time" disabled={busy} press={()=>save(next)}/><Tap label="Cancel" disabled={busy} press={()=>pick(days)}/></Row></>}</Card>
}
