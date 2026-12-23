import React,{useState} from 'react'
import {z} from 'zod'
import {Bar,meterNames} from './Usage'
import {when} from './say'
import {Body,Card,Field,Heading,Muted,Pill,Row,Tap} from './ui'

const kind=z.enum(['outbound','automation'])
export const health=z.object({waiting:z.number(),failed:z.number(),oldest_seconds:z.number().nullable(),queued:z.number(),held:z.number(),unconfirmed:z.number(),
 shared:z.array(z.object({resource:kind,limit:z.number(),used:z.number(),held:z.number()})),workspaces:z.record(z.string(),z.number())})
export const limits=z.array(z.object({id:z.uuid(),workspace:z.uuid(),name:z.string(),state:z.string(),why:z.string(),at:z.string(),resource:kind,limit:z.number().nullable(),used:z.number(),held:z.number(),highest:z.number().nullable()}))
export const raised=z.array(z.object({workspace:z.uuid(),name:z.string(),resource:kind,limit:z.number(),standard:z.number()}))
type Raised=z.infer<typeof raised>[number]
type Request=z.infer<typeof limits>[number]
const states:[string,string][]=[['demo','practice only'],['requested','waiting for approval'],['approved','approved'],['restricted','paused'],['declined','not approved'],['closed','closed']]
const age=(s:number)=>s<60?'under a minute':s<3600?Math.floor(s/60)+' min':s<86400?Math.floor(s/3600)+' h':Math.floor(s/86400)+' days'
// Ages in seconds. The server reports itself after every round, and after every finished backup.
export const service=z.object({worker:z.number().nullable(),backup:z.number().nullable()})
const ago=(s:number)=>s<120?'just now':s<7200?`${Math.round(s/60)} minutes ago`:s<172800?`${Math.round(s/3600)} hours ago`:`${Math.round(s/86400)} days ago`
export function Service({s}:{s:z.infer<typeof service>}){
 const late=s.worker===null||s.worker>120,old=s.backup===null||s.backup>13*3600
 return <Card><Row between><Heading>Server</Heading>{(late||old)&&<Pill tone="warn" label="Needs a look"/>}</Row>
 <Muted>{s.worker===null?'The background worker has not reported yet.':`Background worker: last seen ${ago(s.worker)}.`}</Muted>
 <Muted>{s.backup===null?'No backup has been made yet.':`Last backup: ${ago(s.backup)}.`}</Muted></Card>
}
export function Health({h}:{h:z.infer<typeof health>}){
 const line=(label:string,value:string|number)=><Row between><Body>{label}</Body><Body strong>{value}</Body></Row>
 return <Card><Row between><Heading>System health</Heading>{h.failed>0&&<Pill tone="bad" label="Needs a look"/>}</Row>
 {line('Incoming messages waiting',h.waiting)}{line('Oldest has waited',h.oldest_seconds===null?'nothing waiting':age(h.oldest_seconds))}{line('Incoming messages failed',h.failed)}
 {line('Messages queued',h.queued)}{line('Messages on hold',h.held)}{line('Messages not confirmed',h.unconfirmed)}
 <Heading>Shared limit today</Heading>
 {h.shared.map(s=><React.Fragment key={s.resource}><Body>{meterNames[s.resource]}</Body><Bar used={s.used} held={s.held} limit={s.limit}/><Muted>{`${s.used} used · ${s.held} on hold · limit ${s.limit}`}</Muted></React.Fragment>)}
 {!h.shared.length&&<Muted>No shared limit is set, so nothing can be sent.</Muted>}
 <Heading>Workspaces</Heading><Body>{states.filter(([s])=>h.workspaces[s]).map(([s,label])=>`${h.workspaces[s]} ${label}`).join(' · ')||'None yet'}</Body></Card>
}
type Decide=(item:Request,units:number|null,reason:string|null)=>Promise<void>
export function LimitRequests({items,busy,decide}:{items:Request[],busy:boolean,decide:Decide}){
 return !!items.length&&<><Heading>{`Higher limits asked for (${items.length})`}</Heading>{items.map(i=><Asked key={i.id} item={i} busy={busy} decide={decide}/>)}</>
}
function Asked({item,busy,decide}:{item:Request,busy:boolean,decide:Decide}){
 const [asking,ask]=useState<''|'raise'|'decline'>(''),[value,write]=useState('')
 const now=item.limit??0,top=item.highest??0,units=/^\d{1,9}$/.test(value.trim())?Number(value):0,valid=asking==='raise'?units>now&&units<=top:!!value.trim()
 const start=(next:typeof asking)=>{ask(next);write('')}
 return <Card><Row between><Heading raw>{item.name}</Heading>{item.state==='restricted'&&<Pill tone="bad" label="Sending paused"/>}</Row>
 <Body>{`${meterNames[item.resource]}: ${now} a day now`}</Body><Muted>{`${item.used} used today · ${item.held} on hold · asked ${when(item.at,{day:'numeric',month:'short'})}`}</Muted>
 <Body>{'Reason: '+item.why}</Body>
 {!asking?<Row><Tap tone="primary" label="Raise limit" hint={'Raise limit: '+item.name} disabled={busy||top<=now} press={()=>start('raise')}/><Tap tone="danger" label="Decline" hint={'Decline higher limit: '+item.name} disabled={busy} press={()=>start('decline')}/></Row>:<>
 {asking==='raise'?<Field key="raise" label="New limit a day" placeholder={`${now+1} to ${top}`} keyboardType="number-pad" maxLength={9} editable={!busy} value={value} onChangeText={write}/>:
 <Field key="decline" label="Reason for the owner" placeholder="Do not include customer details" maxLength={300} editable={!busy} value={value} onChangeText={write}/>}
 {asking==='raise'&&<Muted>{`Choose ${now+1} to ${top}. All workspaces together still stay within ${top}.`}</Muted>}
 <Row><Tap tone={asking==='raise'?'primary':'danger'} label={asking==='raise'?'Confirm: raise limit':'Confirm: decline request'} disabled={busy||!valid} press={()=>void decide(item,asking==='raise'?units:null,asking==='raise'?null:value.trim())}/><Tap label="Cancel" disabled={busy} press={()=>start('')}/></Row></>}</Card>
}
type Lower=(item:Raised,units:number)=>Promise<void>
export function RaisedLimits({items,busy,lower}:{items:Raised[],busy:boolean,lower:Lower}){
 return !!items.length&&<><Heading>{`Raised limits (${items.length})`}</Heading>{items.map(i=><Higher key={i.workspace+i.resource+i.limit} item={i} busy={busy} lower={lower}/>)}</>
}
function Higher({item,busy,lower}:{item:Raised,busy:boolean,lower:Lower}){
 const [open,show]=useState(false),[value,write]=useState(''),units=/^\d{1,9}$/.test(value.trim())?Number(value):-1
 return <Card><Heading raw>{item.name}</Heading><Body>{`${meterNames[item.resource]}: ${item.limit} a day now`}</Body><Muted>{`Standard limit: ${item.standard} a day`}</Muted>
 {!open?<Row><Tap label="Lower limit" hint={`Lower limit: ${item.name}, ${meterNames[item.resource]}`} disabled={busy} press={()=>{write(String(item.standard));show(true)}}/></Row>:<>
 <Field label="New limit a day" keyboardType="number-pad" maxLength={9} editable={!busy} value={value} onChangeText={write}/>
 <Muted>{`Choose ${item.standard} to ${item.limit-1}. It counts at once. If more is already used today, sending stops until midnight UTC.`}</Muted>
 <Row><Tap tone="danger" label="Confirm: lower limit" disabled={busy||units<item.standard||units>=item.limit} press={()=>void lower(item,units)}/><Tap label="Cancel" disabled={busy} press={()=>show(false)}/></Row></>}</Card>
}
