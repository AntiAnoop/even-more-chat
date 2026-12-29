import React,{useRef,useState} from 'react'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {packageList,type Package} from './package'
import {fill,say} from './say'
import {useBar} from './Shell'
import {money,paiseOf} from './shop'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Row,Search,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export function PackageFacts({item:p}:{item:Package}){
 const facts=[p.place,p.days&&fill('Days: *',String(p.days))].filter(Boolean).join(' · ')
 return <>{!!facts&&<Muted raw>{facts}</Muted>}{p.price!==null&&<Body raw>{fill(p.per==='person'?'* for each person':'* for the whole group',money(p.price))}</Body>}{!!p.included&&<Body raw>{fill('Included: *',p.included)}</Body>}{!!p.excluded&&<Body raw>{fill('Not included: *',p.excluded)}</Body>}</>
}
export const usePackages=(client:Scope['client'],workspace:string,wanted=true)=>useLoad(async()=>wanted?packageList.parse((await client.rpc('list_packages',{workspace}).throwOnError()).data):[],workspace+wanted)
export default function Packages({client,workspace,role,denied}:Session & {denied:()=>void}){
 const list=usePackages(client,workspace),[open,go]=useState<{item:Package|null}|null>(null),[typed,type]=useState('')
 useBar({refresh:list.reload,refreshLabel:'Refresh packages'})
 if(list.failed)return <><Notice>Could not load packages.</Notice><Row><Tap label="Try again" hint="Load packages again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 const boss=role==='owner'||role==='manager',words=typed.trim().toLowerCase(),shown=list.data.filter(p=>[p.name,p.place].join(' ').toLowerCase().includes(words))
 if(open)return <Edit {...{client,workspace,denied}} start={open.item} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 return <>{boss&&<Row><Tap label="New package" tone="primary" press={()=>go({item:null})}/></Row>}{list.data.length>5&&<Search label="Search packages" value={typed} onChangeText={type}/>}
 {!list.data.length?<Empty icon="tag" title="No packages yet" help="Add what you sell often, with days, price and what is included. Send it in a chat or start a quote from it."/>:!shown.length?<Muted>No matches</Muted>:shown.map(p=><Card key={p.id}><Body strong raw>{p.name}</Body><PackageFacts item={p}/>{p.day_plan.map((d,i)=><Muted raw key={i}>{fill('Day *: *',String(i+1),d)}</Muted>)}
 {boss&&<Row><Tap label="Edit" hint={fill('Edit package *',p.name)} press={()=>go({item:p})}/></Row>}</Card>)}</>
}
function Edit({client,workspace,denied,start,close,done}:Scope & {start:Package|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[first]=useState({name:start?.name??'',place:start?.place??'',price:start?.price==null?'':String(start.price/100),per:(start?.per??'person') as string,days:start?.days?String(start.days):'',included:start?.included??'',excluded:start?.excluded??'',plan:start?.day_plan.join('\n')??''}),[f,set]=useState(first),[sure,ask]=useState(false)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v}),price=paiseOf(f.price),days=f.days.trim(),fits=!days||/^([1-9]|[1-5]\d|60)$/.test(days),plan=f.plan.split('\n').map(d=>d.trim()).filter(Boolean),long=plan.length>14||plan.some(d=>d.length>120)
 const save=async()=>{if(await act(async()=>{await client.rpc('save_package',{workspace,package:id.current,expected:start?.version??null,title:f.name.trim(),price:price??null,facts:{per:f.per,days:days?Number(days):null,place:f.place,included:f.included,excluded:f.excluded},day_plan:plan}).throwOnError()}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_package',{workspace,package:start.id,expected:start.version}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit package':'New package'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <Field label="Package name" placeholder="Goa weekend" maxLength={60} editable={!busy} value={f.name} onChangeText={put('name')}/><Field label="Place (optional)" maxLength={60} editable={!busy} value={f.place} onChangeText={put('place')}/>
 <Field label="Number of days (optional)" keyboardType="number-pad" maxLength={2} editable={!busy} value={f.days} onChangeText={put('days')}/>{!fits&&<Notice>Write a number of days from 1 to 60.</Notice>}
 <Field label="Price in rupees (optional)" keyboardType="decimal-pad" maxLength={13} editable={!busy} value={f.price} onChangeText={put('price')}/><Choice label="The price is for" options={[['person',say('Each person')],['group',say('The whole group')]] as const} value={f.per} disabled={busy} pick={put('per')}/>
 <Field label="Included (optional)" placeholder="Hotel, breakfast, airport taxi" multiline maxLength={300} editable={!busy} value={f.included} onChangeText={put('included')}/><Field label="Not included (optional)" placeholder="Flights, lunch" multiline maxLength={300} editable={!busy} value={f.excluded} onChangeText={put('excluded')}/>
 <Field label="Day by day (optional)" placeholder="One day on each line" multiline maxLength={1800} editable={!busy} value={f.plan} onChangeText={put('plan')}/>{long&&<Notice>At most 14 days, each up to 120 letters.</Notice>}
 <Row><Tap label="Save package" tone="primary" disabled={busy||!f.name.trim()||price===undefined||!fits||long} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&(sure?<><Notice tone="warn">Delete this package? Quotes made from it stay.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete package" disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
