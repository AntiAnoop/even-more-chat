import React,{useRef,useState} from 'react'
import {DayField,dayOf} from './DueLine'
import {useBar} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {useUnsaved} from './leave'
import {clash,hoursOf,peopleList,timingsOf,type Person,type Timing} from './person'
import {fill,when} from './say'
import {addDays} from './visit'
import {clock,times} from './Visits'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Search,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void,clinic:boolean}
const dayLabel=(n:number)=>when(addDays('2026-01-04',n)+'T00:00:00Z',{weekday:'short',timeZone:'UTC'})
const timing=(t:Timing)=>[t.days.map(dayLabel).join(', '),clock(t.opens)+' – '+clock(t.closes),t.place].filter(Boolean).join(' · ')
const leave=(a:{first:string,last:string})=>a.first===a.last?dayOf(a.first):dayOf(a.first)+' – '+dayOf(a.last)
export default function People({client,workspace,role,denied,category}:Session & {denied:()=>void,category?:string|null}){
 const list=useLoad(async()=>peopleList.parse((await client.rpc('list_people',{workspace}).throwOnError()).data),workspace),[open,go]=useState<{person:Person|null}|null>(null),[typed,type]=useState(''),clinic=category==='clinic'
 useBar({refresh:list.reload,refreshLabel:'Refresh people'})
 if(list.failed)return <><Notice>Could not load people.</Notice><Row><Tap label="Try again" hint="Load people again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 const {today,people,services}=list.data,boss=role==='owner'||role==='manager'
 if(open)return <EditPerson {...{client,workspace,denied,clinic,services,today}} start={open.person} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 const words=typed.trim().toLowerCase(),shown=people.filter(p=>(p.name+' '+(p.details.skill??'')).toLowerCase().includes(words))
 return <>{boss&&<Row><Tap label={clinic?'New doctor':'New staff member'} tone="primary" press={()=>go({person:null})}/></Row>}
 {people.length>5&&<Search label="Search people" value={typed} onChangeText={type}/>}
 {!people.length?<Empty icon="person" title={clinic?'No doctors yet':'No staff yet'} help="Add who sees your customers, with their days, timings and leave. They do not need to sign in."/>:!shown.length?<Muted>No matches</Muted>:shown.map(p=>{
  const off=p.away.find(a=>a.first<=today&&a.last>=today),next=p.away.filter(a=>a.first>today),does=services.filter(s=>p.services.includes(s.id)).map(s=>s.name)
  return <Card key={p.id}><Row between><Body strong raw>{p.name}</Body>{off&&<Pill label="On leave" tone="warn"/>}</Row>
  {!!p.details.skill&&<Body raw>{p.details.skill}</Body>}{!!p.details.languages&&<Muted raw>{fill('Speaks: *',p.details.languages)}</Muted>}{!!p.details.about&&<Muted raw>{p.details.about}</Muted>}
  {p.hours.length?timingsOf(p.hours).map(t=><Body key={timing(t)} raw>{timing(t)}</Body>):<Muted>No timings yet</Muted>}
  {off&&<Muted raw>{fill('Away: *',leave(off))}</Muted>}{next.slice(0,3).map(a=><Muted key={a.first+a.last} raw>{fill('Away: *',leave(a))}</Muted>)}
  {!!p.clashes&&<Notice tone="warn">{fill('Appointments that need another time: *',String(p.clashes))}</Notice>}
  {!!does.length&&<Muted raw>{fill('Services: *',does.join(', '))}</Muted>}
  {boss&&<Row><Tap label="Edit" hint={fill('Edit person *',p.name)} press={()=>go({person:p})}/></Row>}</Card>})}</>
}
function EditPerson({client,workspace,denied,clinic,services,today,start,close,done}:Scope & {services:{id:string,name:string}[],today:string,start:Person|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),d=start?.details
 const [first]=useState(()=>({f:{name:start?.name??'',skill:d?.skill??'',languages:d?.languages??'',about:d?.about??''},all:timingsOf(start?.hours??[]),away:(start?.away??[]).filter(a=>a.last>=today),does:start?.services??[]}))
 const [f,set]=useState(first.f),[all,time]=useState(first.all),[away,rest]=useState(first.away),[does,serve]=useState(first.does),[sure,ask]=useState(false)
 const [days,pick]=useState<number[]>([]),[opens,open]=useState(600),[closes,shut]=useState(1080),[place,at]=useState(''),[from,begin]=useState(''),[to,end]=useState('')
 const put=(k:keyof typeof f)=>(v:string)=>set({...f,[k]:v}),fresh:Timing={days:[...days].sort(),opens,closes,place:place.trim()},over=clash(all,fresh),last=to.trim()||from.trim(),goodLeave=goodDate(from.trim())&&goodDate(last)&&last>=from.trim()&&last>=today
 useUnsaved(JSON.stringify({f,all,away,does})!==JSON.stringify(first)||days.length>0||!!from)
 const save=async()=>{if(await act(async()=>{await client.rpc('save_person',{workspace,specialist:id.current,expected:start?.version??null,called:f.name.trim(),facts:{skill:f.skill,languages:f.languages,about:f.about},hours:hoursOf(all),away,does}).throwOnError()}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_person',{workspace,specialist:start.id,expected:start.version}).throwOnError()},{planned:'Move or cancel the planned appointments of this person first.'}))done()}
 return <><Card><Heading>{clinic?(start?'Edit doctor':'New doctor'):(start?'Edit staff member':'New staff member')}</Heading>
 <Field label="Name" placeholder={clinic?'For example Dr. Meera Shah':'For example Priya'} maxLength={80} editable={!busy} value={f.name} onChangeText={put('name')}/>
 <Field label={clinic?'Specialisation (optional)':'What they do (optional)'} placeholder={clinic?'Child specialist':'Hair and make-up'} maxLength={80} editable={!busy} value={f.skill} onChangeText={put('skill')}/>
 <Field label="Languages (optional)" placeholder="Hindi, English" maxLength={80} editable={!busy} value={f.languages} onChangeText={put('languages')}/>
 <Field label="Experience or a short note (optional)" multiline maxLength={400} editable={!busy} value={f.about} onChangeText={put('about')}/>
 {!!services.length&&<><Body strong>Services they give</Body><Row>{services.map(s=><Tap key={s.id} raw label={s.name} disabled={busy} selected={does.includes(s.id)} press={()=>serve(does.includes(s.id)?does.filter(x=>x!==s.id):[...does,s.id].sort())}/>)}</Row></>}</Card>
 <Card><Heading>Weekly timings</Heading>{all.map(t=><Row between key={timing(t)}><Body raw>{timing(t)}</Body><Tap tone="quiet" label="Remove" hint={fill('Remove timing *',timing(t))} disabled={busy} press={()=>time(all.filter(x=>x!==t))}/></Row>)}
 <Body strong>Add a timing</Body><Row>{[1,2,3,4,5,6,7].map(n=><Tap key={n} raw label={dayLabel(n)} disabled={busy} selected={days.includes(n)} press={()=>pick(days.includes(n)?days.filter(x=>x!==n):[...days,n])}/>)}</Row>
 <Choice label="From" options={times.slice(0,-1)} value={String(opens)} disabled={busy} pick={v=>open(Number(v))}/><Choice label="Until" options={times.slice(1)} value={String(closes)} disabled={busy} pick={v=>shut(Number(v))}/>
 <Field label="Branch (optional)" placeholder="Main clinic or City branch" maxLength={80} editable={!busy} value={place} onChangeText={at}/>
 {days.length>0&&(opens>=closes?<Notice>The end must be after the start.</Notice>:over&&<Notice>This overlaps a timing that is already there.</Notice>)}
 <Row><Tap label="Add timing" disabled={busy||!days.length||opens>=closes||over} press={()=>{time([...all,fresh]);pick([])}}/></Row></Card>
 <Card><Heading>Days off</Heading>{away.map(a=><Row between key={a.first+a.last}><Body raw>{leave(a)}</Body><Tap tone="quiet" label="Remove" hint={fill('Remove leave *',leave(a))} disabled={busy} press={()=>rest(away.filter(x=>x!==a))}/></Row>)}
 <DayField label="First day away" text={from} type={begin} busy={busy}/><DayField label="Last day away (empty for one day)" text={to} type={end} busy={busy}/>
 <Row><Tap label="Add leave" disabled={busy||!goodLeave||away.some(a=>a.first===from.trim()&&a.last===last)} press={()=>{rest([...away,{first:from.trim(),last}]);begin('');end('')}}/></Row></Card>
 {!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap label="Save" tone="primary" disabled={busy||!f.name.trim()||days.length>0||!!from.trim()} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row>
 {(days.length>0||!!from.trim())&&<Muted>Tap Add timing or Add leave first, or clear what you chose.</Muted>}
 {start&&(sure?<><Notice tone="warn">Delete this person and their timings? This cannot be undone.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete person" disabled={busy} press={()=>ask(true)}/></Row>)}</>
}
