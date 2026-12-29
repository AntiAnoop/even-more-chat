import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import FieldInputs,{cleanValues,startOf,wrongField,type Typed} from './FieldInputs'
import {requestId} from './crm'
import {useTyped} from './Order'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {iconOf,ownList,type OwnRecord,type OwnSection} from './own'
import {fill,say,when} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {LeadPicker,type Buyer} from './Units'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Search,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
const shown=(kind:string,v:string|number|boolean)=>typeof v==='boolean'?say(v?'Yes':'No'):kind==='money'?'₹'+Number(v).toLocaleString('en-IN'):kind==='date'?when(v+'T00:00:00',{day:'numeric',month:'short',year:'numeric'}):String(v)
export function OwnLine({section:s,record:r,children}:{section:OwnSection,record:OwnRecord,children?:React.ReactNode}){
 const step=s.steps.find(x=>x.id===r.step)
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{r.title}</Body></View>{!!step&&<Pill raw label={step.name} tone={step.done?'good':'warn'}/>}</Row>{!!r.lead_name&&<Muted raw>{r.lead_name}</Muted>}
 {s.fields.filter(f=>r.details[f.id]!==undefined).map(f=><Muted raw key={f.id}>{f.label+': '+shown(f.kind,r.details[f.id])}</Muted>)}{children}</Card>
}
export default function OwnPage({client,workspace,role,denied,section:s}:Session & {denied:()=>void,section:OwnSection}){
 const {text,type,search}=useTyped(),[step,pick]=useState<string|null>(null),[offset,skip]=useState(0),[editing,edit]=useState<OwnRecord|'new'|null>(null)
 const list=useLoad(async()=>ownList.parse((await client.rpc('own_records',{workspace,section:s.id,at_step:step,search,skip:offset}).throwOnError()).data),[workspace,s.id,step,search,offset].join('|')),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh the list'})
 if(editing)return <OwnEdit {...{client,workspace,denied}} section={s} start={editing==='new'?null:editing} boss={role==='owner'||role==='manager'} close={()=>edit(null)} done={()=>{edit(null);list.reload()}}/>
 return <><Row><Tap label="New entry" tone="primary" press={()=>edit('new')}/></Row>
 <Search label="Search this section" placeholder="Title, customer or detail" maxLength={60} value={text} onChangeText={t=>{type(t);skip(0)}}/>
 {s.steps.length>0&&<View style={{marginHorizontal:-16}}><Chips>{[null,...s.steps].map(x=><Tap raw key={x?.id??''} style={chipSize} label={(x?.name??say('All'))+(d?' '+(x?d.steps[x.id]??0:d.total):'')} hint={fill('Show step: *',x?.name??say('All'))} selected={step===(x?.id??null)} press={()=>{pick(x?.id??null);skip(0)}}/>)}</Chips></View>}
 {list.failed?<><Notice>Could not load this section.</Notice><Row><Tap label="Try again" hint="Load the section again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:<>
 {!d.records.length&&(search||step?<Muted>No matches</Muted>:<Empty icon={iconOf(s.icon)} title="Nothing here yet" help="Add the first entry. Your team sees it at once."/>)}
 {d.records.slice(0,20).map(r=><OwnLine key={r.id} section={s} record={r}><Row><Tap label="Open" hint={fill('Open *',r.title)} press={()=>edit(r)}/></Row></OwnLine>)}
 {(offset>0||d.records.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.records.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>}</>
}
export function OwnEdit({client,workspace,denied,section:s,start,buyer,boss,close,done}:Scope & {section:OwnSection,start:OwnRecord|null,buyer?:Buyer,boss:boolean,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),was=buyer??(start?.lead?{id:start.lead,name:start.lead_name??''}:null)
 const [title,name]=useState(start?.title??''),[step,go]=useState(start?.step??s.steps[0]?.id??null),[lead,choose]=useState<Buyer|null>(was),[finding,find]=useState(false),[typed,type]=useState<Typed>({}),[sure,ask]=useState(false)
 const values=startOf(s.fields,start?.details??{},typed)
 useUnsaved(title!==(start?.title??'')||Object.keys(typed).length>0||step!==(start?.step??s.steps[0]?.id??null)||lead?.id!==was?.id)
 const save=async()=>{if(await act(async()=>{await client.rpc('save_record',{workspace,section:s.id,record:id.current,expected:start?.version??null,lead:lead?.id??null,title:title.trim(),step,details:cleanValues(s.fields,values)}).throwOnError()}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('delete_record',{workspace,record:start.id,expected:start.version}).throwOnError()}))done()}
 return <Card><Heading>{start?'Change entry':'New entry'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <Field label="Title" placeholder="What is this about?" maxLength={100} editable={!busy} value={title} onChangeText={name}/>
 {!buyer&&<><Body strong>Customer</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Row><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>{choose(null);find(true)}}/><Tap tone="quiet" label="No customer" disabled={busy} press={()=>choose(null)}/></Row></Row>:finding?<LeadPicker client={client} workspace={workspace} choose={l=>{choose(l);find(false)}}/>:<Row><Tap label="Choose a customer" disabled={busy} press={()=>find(true)}/></Row>}</>}
 {s.steps.length>0&&<><Body strong>Step</Body><Row>{s.steps.map(x=><Tap raw key={x.id} label={x.name} hint={fill('Step: *',x.name)} selected={step===x.id} disabled={busy} press={()=>go(x.id)}/>)}</Row></>}
 <FieldInputs fields={s.fields} values={values} busy={busy} put={(f,next)=>type(old=>({...old,[f]:next}))}/>
 {sure?<><Notice tone="warn">Delete this entry for good? This cannot be undone.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:
 <Row><Tap label="Save entry" tone="primary" disabled={busy||!title.trim()||s.fields.some(f=>!!wrongField(f,values[f.id]))} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/>{!!start&&boss&&<Tap tone="quiet" label="Delete" hint="Delete this entry" disabled={busy} press={()=>ask(true)}/>}</Row>}</Card>
}
