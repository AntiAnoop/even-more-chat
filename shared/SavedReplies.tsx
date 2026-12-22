import React,{useState} from 'react'
import {z} from 'zod'
import type {Scope} from './Leads'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {allowance} from './PickUp'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Row,Tap} from './ui'

export const savedReplies=z.array(z.object({id:z.uuid(),name:z.string(),body:z.string(),version:z.number()}))
type Saved=z.infer<typeof savedReplies>[number]
// Same rule as the bot: a chat without a name says "there".
export const fillName=(body:string,name:string)=>body.split('{{name}}').join(name.replace(/\s+/g,' ').trim()||'there')
const badBraces=(body:string)=>/\{\{|\}\}/.test(body.split('{{name}}').join(''))
export default function SavedReplies({client,workspace,role,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState<Saved|null>(null),[removing,ask]=useState('')
 const list=useLoad(async()=>savedReplies.parse((await client.rpc('list_saved_replies',{workspace}).throwOnError()).data),workspace)
 const send=async(fn:string,args:Record<string,unknown>)=>{const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()});list.reload();return done}
 return <>{role==='owner'&&<PickUpSetting client={client} workspace={workspace} role={role} denied={denied}/>}
 <Muted>Short texts your team can put into a chat. Nothing is sent until someone presses send.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {editing?<Editor key={editing.id} start={editing} taken={(list.data??[]).filter(r=>r.id!==editing.id).map(r=>r.name.toLowerCase())} busy={busy} close={()=>edit(null)} save={async(label,message)=>{if(await send('save_saved_reply',{reply:editing.id,expected:editing.version<0?null:editing.version,label,message}))edit(null)}}/>:
 <Row><Tap tone="primary" label="New saved reply" disabled={busy||!list.data||list.data.length>=100} press={()=>edit({id:requestId(),name:'',body:'',version:-1})}/></Row>}
 {list.failed?<Notice>Could not load saved replies. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:<>
 {list.data.length>=100&&<Notice tone="warn">You have 100 saved replies, which is the most. Remove one to add another.</Notice>}
 {!list.data.length&&!editing&&<Empty title="No saved replies yet" help="Save answers you write often, such as fees or opening hours."/>}
 {list.data.filter(r=>r.id!==editing?.id).map(r=><Card key={r.id}><Heading>{r.name}</Heading><Body>{r.body}</Body>
 {removing===r.id?<><Muted>Remove this for the whole team?</Muted><Row><Tap tone="danger" label="Remove reply" disabled={busy} press={()=>void send('remove_saved_reply',{reply:r.id,expected:r.version}).then(()=>ask(''))}/><Tap label="Keep it" disabled={busy} press={()=>ask('')}/></Row></>:
 <Row><Tap label="Edit" hint={'Edit '+r.name} disabled={busy||!!editing} press={()=>edit(r)}/><Tap tone="quiet" label="Remove" hint={'Remove '+r.name} disabled={busy} press={()=>ask(r.id)}/></Row>}</Card>)}</>}</>
}
function Editor({start,taken,busy,close,save}:{start:Saved,taken:string[],busy:boolean,close:()=>void,save:(name:string,body:string)=>Promise<void>}){
 const [name,call]=useState(start.name),[body,write]=useState(start.body)
 const same=taken.includes(name.trim().toLowerCase()),bad=badBraces(body)
 return <Card><Heading>{start.version<0?'New saved reply':'Edit saved reply'}</Heading>
 <Field label="Short name" placeholder="Fees" maxLength={40} editable={!busy} value={name} onChangeText={call}/>
 {same&&<Notice>Another saved reply has this name.</Notice>}
 <Field label="Text" placeholder="Hello {{name}}, our fees are…" multiline maxLength={1000} editable={!busy} value={body} onChangeText={write} style={{minHeight:110,textAlignVertical:'top'}}/>
 <Row><Tap label="Add lead's name" disabled={busy||body.length>992} press={()=>write(body+'{{name}}')}/></Row>
 <Muted>{'{{name}} becomes the name of the person you are writing to.'}</Muted>
 {bad&&<Notice>{'Only {{name}} can be filled in. Remove the other braces.'}</Notice>}
 <Row><Tap tone="primary" label="Save reply" disabled={busy||!name.trim()||!body.trim()||same||bad} press={()=>void save(name.trim(),body.trim())}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
function PickUpSetting({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const now=useLoad(async()=>allowance.parse((await client.rpc('unassigned_chats',{workspace}).throwOnError()).data).allowed,workspace)
 const set=async(allowed:boolean)=>{await act(async()=>{await client.rpc('set_pick_up',{workspace,allowed}).throwOnError()});now.reload()}
 return <Card><Heading>Agents can pick up chats nobody has</Heading><Muted>Agents then see the name and time of each chat without an agent. They can read it only after they pick it up.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {now.failed?<Notice>Could not load this setting.</Notice>:now.data===null?<Muted>Loading…</Muted>:<Row>{([['On',true],['Off',false]] as const).map(([label,value])=><Tap key={label} label={label} hint={'Pick up chats: '+label} selected={now.data===value} disabled={busy||now.data===value} press={()=>void set(value)}/>)}</Row>}</Card>
}
