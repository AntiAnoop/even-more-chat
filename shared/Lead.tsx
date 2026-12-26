import React,{useState,useRef} from 'react'
import {fill,say,sayEvent,when} from './say'
import {View,Text} from 'react-native'
import {z} from 'zod'
import type {Member} from './Team'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {CameFrom} from './Ads'
import Deals from './Deals'
import LeadOrders from './LeadOrders'
import LeadUnits from './LeadUnits'
import LeadVisits from './LeadVisits'
import {LeadPasses} from './Memberships'
import {LeadQuotes} from './Quotes'
import {LeadJobs} from './Jobs'
import {LeadStays} from './Stays'
import {LeadBookings} from './Bookings'
import {LeadDrives} from './Drives'
import {LeadTables} from './Tables'
import {LeadFilings} from './Filings'
import {LeadBranch} from './Branches'
import {LeadDealer} from './Dealers'
import LeadRecords from './LeadRecords'
import {LeadApplications} from './Applications'
import FieldInputs,{cleanValues,startOf,wrongField} from './FieldInputs'
import LeadDues from './LeadDues'
import LeadRewards from './LeadRewards'
import {saveFile} from './files'
import {detail,dueIn,dueText,late,phone,requestId,validPhone,type Config,type CustomField,type Detail} from './crm'
import {Screen,Told} from './Shell'
import {useUnsaved} from './leave'
import {Avatar,Body,Card,Field,Heading,IconTap,Muted,Notice,Pill,Row,Tap,Title,color} from './ui'

type Send=(fn:string,args:Record<string,unknown>,changed?:string)=>Promise<boolean>
const terse=(value:string|number|boolean|undefined)=>value===undefined?'Not set':value===true?'Yes':value===false?'No':String(value)
export default function Lead({client,workspace,role,denied,id,config,members,back,message}:Scope & {id:string,config:Config,members:Member[],back:()=>void,message?:(lead:string)=>void}){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState(false),[fees,asked]=useState(0),[paid,came]=useState(0)
 const item=useLoad(async()=>{
   const [lead,consent]=await Promise.all([client.rpc('lead_detail',{workspace,lead:id}).throwOnError(),client.rpc('lead_consent',{workspace,lead:id}).throwOnError()])
   return {...detail.parse(lead.data),consent:z.enum(['granted','withdrawn','stopped','unknown']).parse(consent.data)}
 },workspace+id,true)
 const send:Send=async(fn,args,changed)=>{
   const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()},{changed})
   item.reload()
   return done
 }
 const [properties,refreshProperties]=useState(0)
 const lead=item.data,writer=role!=='analyst'
 return <Screen title="Lead info" back={back} backLabel="Back to Leads" actions={<IconTap icon="refresh" label="Refresh lead" press={item.reload}/>}>
 {!!(problem||item.old)&&<Told>{problem||'No connection. This may not be the latest version.'}</Told>}
 {item.failed?<Notice>Could not load this lead. You may no longer have access.</Notice>:!lead?<Muted>Loading…</Muted>:<>
 <Card style={{alignItems:'center',paddingVertical:24}}><Avatar name={lead.name} size={96}/><Title raw>{lead.name}</Title><View style={{flexDirection:'row',flexWrap:'wrap',gap:8,justifyContent:'center'}}><Pill raw label={lead.stage} shade={config.stages.find(s=>s.name===lead.stage)?.color}/>{lead.tags.map(t=><Pill raw key={t} tone="warn" label={t}/>)}</View>
 {message&&<Tap tone="primary" label="Message" press={()=>message(id)}/>}</Card>
 <Card><Heading>Stage</Heading>{writer?<Row>{config.stages.map(s=><Tap raw key={s.id} label={s.name} hint={'Move to '+s.name} selected={s.name===lead.stage} disabled={busy||item.loading||s.name===lead.stage} press={()=>void send('move_lead',{lead_id:id,expected:lead.version,next_stage:s.name})}/>)}</Row>:<Muted>Your role can view stages but not change them.</Muted>}</Card>
 <CameFrom client={client} workspace={workspace} lead={id}/>
 <Deals key={workspace+id} buyer={lead.name} client={client} workspace={workspace} lead={id} writer={writer} denied={denied} changed={()=>{item.reload();refreshProperties(n=>n+1)}}/>
 <LeadApplications {...{client,workspace,role,denied}} lead={id} name={lead.name} round={paid} changed={()=>{asked(n=>n+1);item.reload()}}/>
 <LeadDues key={'dues'+id+properties+'-'+fees} client={client} workspace={workspace} lead={id} role={role} denied={denied} changed={()=>{came(n=>n+1);item.reload()}}/>
 <LeadRewards key={'rewards'+id+paid} {...{client,workspace,role,denied}} lead={id}/>
 <LeadVisits client={client} workspace={workspace} lead={id} name={lead.name} writer={writer} denied={denied} changed={item.reload}/>
 <LeadQuotes {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={()=>{refreshProperties(n=>n+1);item.reload()}}/>
 <LeadDrives {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={()=>{refreshProperties(n=>n+1);item.reload()}}/>
 <LeadBranch key={'branch'+id+paid} {...{client,workspace,role,denied,writer}} lead={id} changed={item.reload}/>
 <LeadDealer {...{client,workspace,role,denied}} lead={id} changed={item.reload}/>
 <LeadFilings {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={item.reload}/>
 <LeadTables {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={item.reload}/>
 <LeadBookings {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={()=>{refreshProperties(n=>n+1);item.reload()}}/>
 <LeadStays {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={()=>{refreshProperties(n=>n+1);item.reload()}}/>
 <LeadJobs {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={()=>{refreshProperties(n=>n+1);item.reload()}}/>
 <LeadPasses {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={item.reload}/>
 <LeadUnits key={id+properties} client={client} workspace={workspace} lead={id} name={lead.name} details={lead.details} fields={config.fields} writer={writer} denied={denied} changed={item.reload}/>
 <LeadOrders client={client} workspace={workspace} lead={id} writer={writer} denied={denied}/>
 <LeadRecords {...{client,workspace,role,denied}} lead={id} name={lead.name} changed={item.reload}/>
 <Tasks lead={lead} writer={writer} busy={busy} send={send}/>
 {editing?<Edit lead={lead} fields={config.fields} busy={busy} close={()=>edit(false)} save={async args=>{if(await send('update_lead',{lead:id,expected:lead.version,...args},'Someone else changed this lead. What you typed is still here. Check it and save again.'))edit(false)}}/>:
 <Card><Row between><Heading>Details</Heading>{writer&&<Tap label="Edit" hint="Edit details" tone="quiet" press={()=>edit(true)}/>}</Row>
 {[['Phone',lead.phone??undefined],['Source',lead.source??undefined],...config.fields.map(f=>[f.label,lead.details[f.id]] as const)].map(([label,value],i)=><View key={i} style={{gap:2}}><Muted>{label}</Muted><Body raw={value!=null&&typeof value!=='boolean'}>{terse(value)}</Body></View>)}</Card>}
 <Consent key={'c'+lead.consent+lead.phone} lead={lead} state={lead.consent} writer={writer} busy={busy} send={send}/>
 {role==='owner'&&<Assignment key={'a'+lead.version} lead={lead} agents={members.filter(m=>m.member_role==='agent')} address={lead.assigned?members.find(m=>m.member_id===lead.assigned)?.address??'Needs review':'Unassigned'} busy={busy} send={send}/>}
 <Timeline lead={lead} writer={writer} busy={busy} send={send}/>
 {role==='owner'&&<Privacy key={'p'+lead.version} lead={lead} busy={busy} save={()=>act(async()=>{const {data}=await client.rpc('export_lead',{workspace,lead:id}).throwOnError();await saveFile('lead-data.json','application/json',JSON.stringify(data,null,2))})}
  erase={async()=>{if(await act(async()=>{await client.rpc('erase_lead',{workspace,lead:id,expected:lead.version}).throwOnError()}))back();else item.reload()}}/>}
 </>}</Screen>
}
function Tasks({lead,writer,busy,send}:{lead:Detail,writer:boolean,busy:boolean,send:Send}){
 const [title,edit]=useState(''),[days,pick]=useState(1)
 const request=useRef(requestId())
 const add=async()=>{
   if(await send('add_task',{lead:lead.id,request:request.current,task_title:title.trim(),due:dueIn(days).toISOString()})){edit('');request.current=requestId()}
 }
 return <Card><Heading>Follow-ups</Heading>
 {!lead.tasks.length&&<Muted>No follow-ups yet.</Muted>}
 {lead.tasks.map(t=><Row key={t.id} between><View style={{flex:1,gap:2,minWidth:160}}><Text style={{fontSize:16,color:t.done_at?color.muted:color.ink,textDecorationLine:t.done_at?'line-through':'none'}}>{t.title}</Text>
 <Text style={{fontSize:13,color:t.done_at?color.muted:late(t.due_at)?color.red:color.amber}}>{t.done_at?say('Done'):dueText(t.due_at)}</Text></View>
 {writer&&<Tap label={t.done_at?'Reopen':'Done'} hint={(t.done_at?'Reopen ':'Mark done ')+t.title} disabled={busy} press={()=>void send('finish_task',{task:t.id,expected:t.version,done:!t.done_at})}/>}</Row>)}
 {writer&&<><Field label="New follow-up" placeholder="Call back about fees" maxLength={200} editable={!busy} value={title} onChangeText={edit}/>
 <Row>{([['Today',0],['Tomorrow',1],['In 3 days',3],['Next week',7]] as const).map(([label,value])=><Tap key={label} label={label} selected={days===value} disabled={busy} press={()=>pick(value)}/>)}</Row>
 <Tap tone="primary" label="Add follow-up" disabled={busy||!title.trim()} press={()=>void add()}/></>}
 </Card>
}
function Edit({lead,fields,busy,close,save}:{lead:Detail,fields:CustomField[],busy:boolean,close:()=>void,save:(args:Record<string,unknown>)=>Promise<void>}){
 // Only what was typed is kept here. Everything else follows the lead, also when it changes meanwhile.
 const [typed,type]=useState<{name?:string,number?:string,source?:string,tags?:string}>({}),[answers,set]=useState<Record<string,string|boolean|undefined>>({})
 const {name=lead.name,number=lead.phone??'',source=lead.source??'',tags=lead.tags.join(', ')}=typed
 const values=startOf(fields,lead.details,answers)
 useUnsaved(Object.keys(typed).length+Object.keys(answers).length>0)
 const clean=phone(number)
 const submit=()=>void save({lead_name:name.trim(),lead_phone:clean||null,lead_source:source.trim()||null,lead_tags:tags.split(',').map(t=>t.trim()).filter(Boolean),
   lead_details:cleanValues(fields,values)})
 return <Card><Heading>Edit details</Heading>
 <Field label="Name" maxLength={100} editable={!busy} value={name} onChangeText={name=>type({...typed,name})}/>
 <Field label="Phone" keyboardType="phone-pad" maxLength={20} editable={!busy} value={number} onChangeText={number=>type({...typed,number})}/>
 {!validPhone(clean)&&<Muted>Enter a 10-digit Indian number, or start with + and the country code.</Muted>}
 <Field label="Source" maxLength={60} editable={!busy} value={source} onChangeText={source=>type({...typed,source})}/>
 <Field label="Tags, separated by commas" autoCapitalize="none" maxLength={400} editable={!busy} value={tags} onChangeText={tags=>type({...typed,tags})}/>
 <FieldInputs fields={fields} values={values} busy={busy} put={(f,next)=>set(old=>({...old,[f]:next}))}/>
 <Row><Tap tone="primary" label="Save details" disabled={busy||!name.trim()||!validPhone(clean)||fields.some(f=>!!wrongField(f,values[f.id]))} press={submit}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
function Assignment({lead,agents,address,busy,send}:{lead:Detail,agents:Member[],address:string,busy:boolean,send:Send}){
 const [editing,toggle]=useState(false),[target,pick]=useState(lead.assigned??'')
 return <Card><Heading>Assigned to</Heading><Body raw>{address}</Body>
 {!editing?<Tap label="Change assignment" disabled={busy} press={()=>toggle(true)}/>:<>
 <Row>{agents.map(m=><Tap raw key={m.member_id} label={m.address} hint={'Assign to '+m.address} selected={target===m.member_id} disabled={busy} press={()=>pick(m.member_id)}/>)}
 <Tap label="Unassigned" selected={!target} disabled={busy} press={()=>pick('')}/></Row>
 <Row><Tap tone="primary" label="Save assignment" disabled={busy||target===(lead.assigned??'')} press={()=>void send('assign_lead',{lead_id:lead.id,expected:lead.version,assignee:target||null})}/>
 <Tap label="Cancel" disabled={busy} press={()=>{pick(lead.assigned??'');toggle(false)}}/></Row></>}
 </Card>
}
const consents={granted:['Allowed','Marketing messages are allowed for this phone number.'],withdrawn:['Withdrawn','Do not send marketing messages.'],stopped:['Opted out','The customer sent STOP. Your team cannot change this.'],unknown:['Not recorded','No permission is recorded, so campaigns will skip this lead.']} as const
function Consent({lead,state,writer,busy,send}:{lead:Detail,state:keyof typeof consents,writer:boolean,busy:boolean,send:Send}){
 const [proof,edit]=useState('')
 const request=useRef(requestId())
 const record=(given:boolean)=>void send('record_consent',{lead:lead.id,request:request.current,given,proof:proof.trim()}).then(done=>{if(done){edit('');request.current=requestId()}})
 return <Card><Row between><Heading>Marketing consent</Heading><Pill tone={state==='granted'?'good':state==='unknown'?'warn':'bad'} label={consents[state][0]}/></Row><Muted>{consents[state][1]}</Muted>
 {writer&&state!=='stopped'&&<>{!lead.phone&&<Muted>Add a phone number before recording permission.</Muted>}
 <Field label="How do you know?" placeholder="Signed form on 5 January" maxLength={300} editable={!busy} value={proof} onChangeText={edit}/>
 <Row>{state!=='granted'&&<Tap label="Record permission" disabled={busy||!lead.phone||proof.trim().length<3} press={()=>record(true)}/>}{state!=='withdrawn'&&<Tap tone="danger" label="Record withdrawal" disabled={busy||proof.trim().length<3} press={()=>record(false)}/>}</Row></>}</Card>
}
function Privacy({lead,busy,save,erase}:{lead:Detail,busy:boolean,save:()=>Promise<boolean>,erase:()=>Promise<void>}){
 const [asking,ask]=useState(false),[typed,type]=useState('')
 return <Card><Heading>Personal data</Heading><Muted>For when this person asks for a copy of their data, or asks you to erase it.</Muted>
 <Row><Tap label="Export their data" disabled={busy} press={()=>void save()}/>{!asking&&<Tap tone="danger" label="Erase this lead" disabled={busy} press={()=>ask(true)}/>}</Row>
 {asking&&<><Notice>This cannot be undone. It removes the lead, notes, follow-ups, consent records, message text and campaign entries, so past campaign totals go down. A STOP from this number is remembered. Copies in backups or files you exported are not removed.</Notice>
 <Field label={fill('Type * to confirm',lead.name)} autoCapitalize="none" autoCorrect={false} editable={!busy} value={typed} onChangeText={type}/>
 <Row><Tap tone="danger" label="Erase permanently" disabled={busy||typed.trim()!==lead.name.trim()} press={()=>void erase()}/><Tap label="Keep this lead" disabled={busy} press={()=>{ask(false);type('')}}/></Row></>}</Card>
}
function Timeline({lead,writer,busy,send}:{lead:Detail,writer:boolean,busy:boolean,send:Send}){
 const [note,edit]=useState('');useUnsaved(!!note.trim())
 const request=useRef(requestId())
 return <Card><Heading>Notes and activity</Heading>
 {writer&&<><Field label="Private note" placeholder="Only your team sees this" multiline maxLength={2000} editable={!busy} value={note} onChangeText={edit} style={{minHeight:72,textAlignVertical:'top'}}/>
 <Tap tone="primary" label="Add note" disabled={busy||!note.trim()} press={()=>void send('add_note',{lead:lead.id,request:request.current,note:note.trim()}).then(done=>{if(done){edit('');request.current=requestId()}})}/></>}
 {lead.activity.map(a=><View key={a.id} style={{gap:2,padding:a.kind==='note'?12:0,borderRadius:12,backgroundColor:a.kind==='note'?color.amberSoft:'transparent'}}><Body raw>{a.kind==='note'||a.kind==='stage'?a.body:sayEvent(a.body)}</Body>
 <Muted>{(a.mine===null?'System':a.mine?'You':'Teammate')+' · '+when(a.at,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})}</Muted></View>)}
 <Muted>Latest 50 entries</Muted></Card>
}
