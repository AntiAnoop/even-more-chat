import React,{useRef,useState} from 'react'
import {useBar} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {serviceList,type Service} from './person'
import {fill} from './say'
import {money,paiseOf} from './shop'
import {lengths} from './visit'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Row,Search,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void,clinic:boolean}
export function ServiceFacts({service:{fee,people,details:d}}:{service:Service}){
 return <>{fee!==null&&<Body raw>{[fill('Fee: *',money(fee)),d.again_fee!==undefined&&fill('Follow-up fee: *',money(d.again_fee))].filter(Boolean).join(' · ')}</Body>}<Muted raw>{fill('Takes * minutes',String(d.minutes))}</Muted>{!!people.length&&<Muted raw>{fill('With: *',people.join(', '))}</Muted>}</>
}
export default function Services({client,workspace,role,denied,category}:Session & {denied:()=>void,category?:string|null}){
 const list=useLoad(async()=>serviceList.parse((await client.rpc('list_services',{workspace}).throwOnError()).data),workspace),[open,go]=useState<{service:Service|null}|null>(null),[typed,type]=useState('')
 useBar({refresh:list.reload,refreshLabel:'Refresh services'})
 if(list.failed)return <><Notice>Could not load services.</Notice><Row><Tap label="Try again" hint="Load services again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 const boss=role==='owner'||role==='manager',words=typed.trim().toLowerCase(),shown=list.data.filter(s=>s.name.toLowerCase().includes(words))
 if(open)return <EditService {...{client,workspace,denied}} clinic={category==='clinic'} start={open.service} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 return <>{boss&&<Row><Tap label="New service" tone="primary" press={()=>go({service:null})}/></Row>}
 {list.data.length>5&&<Search label="Search services" value={typed} onChangeText={type}/>}
 {!list.data.length?<Empty icon="tasks" title="No services yet" help="Add what you offer, with its fee and how long it takes. Your team can send it in a chat."/>:!shown.length?<Muted>No matches</Muted>:shown.map(s=><Card key={s.id}><Body strong raw>{s.name}</Body><ServiceFacts service={s}/>{!!s.details.about&&<Body raw>{s.details.about}</Body>}{!!s.details.bring&&<Muted raw>{fill('Bring: *',s.details.bring)}</Muted>}
 {boss&&<Row><Tap label="Edit" hint={fill('Edit service *',s.name)} press={()=>go({service:s})}/></Row>}</Card>)}</>
}
const amount=(paise:number|null|undefined)=>paise==null?'':String(paise/100)
function EditService({client,workspace,denied,clinic,start,close,done}:Scope & {start:Service|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),d=start?.details,first={name:start?.name??'',fee:amount(start?.fee),again:amount(d?.again_fee),about:d?.about??'',bring:d?.bring??'',minutes:String(d?.minutes??30)}
 const [f,set]=useState(first),[sure,ask]=useState(false),put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v}),fee=paiseOf(f.fee),again=paiseOf(f.again)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const save=async()=>{if(await act(async()=>{await client.rpc('save_service',{workspace,service:id.current,expected:start?.version??null,title:f.name.trim(),fee,facts:{again_fee:again,minutes:Number(f.minutes),about:f.about,bring:f.bring}}).throwOnError()}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_item',{workspace,item:start.id,expected:start.version}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit service':'New service'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <Field label="Service name" placeholder={clinic?'For example Consultation':'For example Haircut'} maxLength={80} editable={!busy} value={f.name} onChangeText={put('name')}/>
 <Field label="Fee in rupees (optional)" keyboardType="decimal-pad" maxLength={15} editable={!busy} value={f.fee} onChangeText={put('fee')}/>
 {(clinic||!!first.again)&&<Field label="Follow-up fee in rupees (optional)" keyboardType="decimal-pad" maxLength={15} editable={!busy} value={f.again} onChangeText={put('again')}/>}
 {(fee===undefined||again===undefined)&&<Notice>Write the fee as a number, like 45000.</Notice>}
 <Choice label="How many minutes does it take?" options={lengths.map(n=>[String(n),String(n)] as const)} value={f.minutes} disabled={busy} pick={put('minutes')}/>
 <Field label="About the service (optional)" multiline maxLength={400} editable={!busy} value={f.about} onChangeText={put('about')}/>
 <Field label="What to bring (optional)" placeholder={clinic?'Old reports':undefined} maxLength={200} editable={!busy} value={f.bring} onChangeText={put('bring')}/>
 <Row><Tap label="Save service" tone="primary" disabled={busy||!f.name.trim()||fee===undefined||again===undefined} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row>
 {start&&(sure?<><Notice tone="warn">Delete this service? This cannot be undone.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete service" disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
