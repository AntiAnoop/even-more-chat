import React,{useRef,useState} from 'react'
import {DayField,dayOf} from './DueLine'
import {useBar} from './Shell'
import {closed,courseList,modes,papersOf,type Batch,type Course} from './course'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {useUnsaved} from './leave'
import {fill,say} from './say'
import {money,paiseOf} from './shop'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Search,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
type Open={course:Course|null}|{batch:Batch|null,of:Course}
export function CourseFacts({course:{fee,details:d}}:{course:Course}){
 const mode=modes.find(m=>m[0]===d.mode)?.[1],line=[d.length,mode&&say(mode)].filter(Boolean).join(' · '),money_=[fee!==null&&fill('Fee: *',money(fee)),d.application_fee!==undefined&&fill('Application fee: *',money(d.application_fee))].filter(Boolean).join(' · ')
 return <>{!!line&&<Muted raw>{line}</Muted>}{!!money_&&<Body raw>{money_}</Body>}{!!d.who&&<Muted raw>{fill('Who can join: *',d.who)}</Muted>}</>
}
export default function Courses({client,workspace,role,denied}:Session & {denied:()=>void}){
 const list=useLoad(async()=>courseList.parse((await client.rpc('list_courses',{workspace}).throwOnError()).data),workspace),[open,go]=useState<Open|null>(null),[typed,type]=useState('')
 useBar({refresh:list.reload,refreshLabel:'Refresh courses'})
 if(list.failed)return <><Notice>Could not load courses.</Notice><Row><Tap label="Try again" hint="Load courses again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 const {today,courses}=list.data,boss=role==='owner'||role==='manager',scope={client,workspace,denied},end={close:()=>go(null),done:()=>{go(null);list.reload()}}
 if(open)return 'of' in open?<EditBatch {...scope} {...end} start={open.batch} course={open.of}/>:<EditCourse {...scope} {...end} start={open.course}/>
 const words=typed.trim().toLowerCase(),shown=courses.filter(c=>c.name.toLowerCase().includes(words))
 return <>{boss&&<Row><Tap label="New course" tone="primary" press={()=>go({course:null})}/></Row>}
 {courses.length>5&&<Search label="Search courses" value={typed} onChangeText={type}/>}
 {!courses.length?<Empty icon="note" title="No courses yet" help="Add what you teach, with its fee and start dates. Your team can send it in a chat."/>:!shown.length?<Muted>No matches</Muted>:shown.map(c=><Card key={c.id}><Body strong raw>{c.name}</Body><CourseFacts course={c}/>{!!c.details.about&&<Body raw>{c.details.about}</Body>}{!!c.details.link&&<Muted raw>{c.details.link}</Muted>}
 {c.batches.map(b=><OneBatch key={b.id} batch={b} today={today} edit={boss?()=>go({batch:b,of:c}):undefined}/>)}
 {boss&&<Row><Tap label="Edit" hint={'Edit course '+c.name} press={()=>go({course:c})}/><Tap label="Add a batch" hint={'Add a batch to '+c.name} press={()=>go({batch:null,of:c})}/></Row>}</Card>)}</>
}
function OneBatch({batch:b,today,edit}:{batch:Batch,today:string,edit?:()=>void}){
 const d=b.details,over=closed(b,today)
 return <><Row between><Body raw>{b.name}</Body><Pill label={over?'Closed for joining':'Open for joining'} tone={over?'bad':'good'}/></Row>
 <Muted raw>{[d.starts_on&&fill('Starts *',dayOf(d.starts_on)),d.timing,d.seats&&fill('Seats left: * of *',String(Math.max(0,d.seats-b.taken)),String(d.seats)),d.last_on&&fill('Apply by *',dayOf(d.last_on))].filter(Boolean).join(' · ')||say('No dates yet')}</Muted>
 {edit&&<Row><Tap tone="quiet" label="Edit batch" hint={'Edit batch '+b.name} press={edit}/></Row>}</>
}
function Remove({client,workspace,denied,item,done,what}:Scope & {item:{id:string,version:number},done:()=>void,what:'course'|'batch'}){
 const {busy,problem,act}=useAction(denied),[sure,ask]=useState(false)
 const remove=async()=>{if(await act(async()=>{await client.rpc('remove_item',{workspace,item:item.id,expected:item.version}).throwOnError()}))done()}
 return <>{!!problem&&<Notice>{problem}</Notice>}{sure?<><Notice tone="warn">{what==='course'?'Delete this course and its batches? This cannot be undone.':'Delete this batch? This cannot be undone.'}</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>
 :<Row><Tap tone="quiet" label={what==='course'?'Delete course':'Delete batch'} press={()=>ask(true)}/></Row>}</>
}
type Editing={close:()=>void,done:()=>void}
const amount=(paise:number|null|undefined)=>paise==null?'':String(paise/100)
function EditCourse({client,workspace,denied,start,close,done}:Scope & Editing & {start:Course|null}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),d=start?.details
 const first={name:start?.name??'',length:d?.length??'',fee:amount(start?.fee),apply:amount(d?.application_fee),who:d?.who??'',about:d?.about??'',link:d?.link??'',papers:(d?.papers??[]).join('\n')},[f,set]=useState(first),[mode,pick]=useState(d?.mode),put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v})
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first)||mode!==d?.mode)
 const fee=paiseOf(f.fee),apply=paiseOf(f.apply),papers=papersOf(f.papers),link=f.link.trim(),badLink=!!link&&!/^https:\/\/\S+\.\S+$/.test(link)
 const save=async()=>{if(await act(async()=>{await client.rpc('save_course',{workspace,course:id.current,expected:start?.version??null,title:f.name.trim(),fee,facts:{mode:mode??null,length:f.length,who:f.who,about:f.about,link,application_fee:apply,papers}}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit course':'New course'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <Field label="Course name" placeholder="For example B.Com or Spoken English" maxLength={80} editable={!busy} value={f.name} onChangeText={put('name')}/>
 <Field label="How long is it? (optional)" placeholder="3 years" maxLength={40} editable={!busy} value={f.length} onChangeText={put('length')}/>
 <Body strong>How is it taught?</Body><Row>{modes.map(([key,label])=><Tap key={key} label={label} selected={mode===key} disabled={busy} press={()=>pick(mode===key?undefined:key)}/>)}</Row>
 <Field label="Full fee in rupees (optional)" keyboardType="decimal-pad" maxLength={15} editable={!busy} value={f.fee} onChangeText={put('fee')}/>
 <Field label="Application fee in rupees (optional)" keyboardType="decimal-pad" maxLength={15} editable={!busy} value={f.apply} onChangeText={put('apply')}/>
 {(fee===undefined||apply===undefined)&&<Notice>Write the fee as a number, like 45000.</Notice>}
 <Field label="Who can join? (optional)" placeholder="12th pass with 50%" maxLength={200} editable={!busy} value={f.who} onChangeText={put('who')}/>
 <Field label="About the course (optional)" multiline maxLength={400} editable={!busy} value={f.about} onChangeText={put('about')}/>
 <Field label="Syllabus or brochure link (optional)" autoCapitalize="none" maxLength={500} editable={!busy} value={f.link} onChangeText={put('link')}/>
 {badLink&&<Notice>The link must start with https://</Notice>}
 <Field label="Papers a student must give (optional)" placeholder="One on each line" multiline maxLength={1000} editable={!busy} value={f.papers} onChangeText={put('papers')}/>{!papers&&<Notice>Write one paper on each line, at most 15, each only once.</Notice>}
 <Row><Tap label="Save course" tone="primary" disabled={busy||!f.name.trim()||fee===undefined||apply===undefined||badLink||!papers} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&<Remove {...{client,workspace,denied,done}} item={start} what="course"/>}</Card>
}
function EditBatch({client,workspace,denied,start,course,close,done}:Scope & Editing & {start:Batch|null,course:Course}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),d=start?.details
 const first={name:start?.name??'',starts:d?.starts_on??'',timing:d?.timing??'',seats:d?.seats?String(d.seats):'',last:d?.last_on??''},[f,set]=useState(first),put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v})
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const day=(v:string)=>!v||goodDate(v),seats=!f.seats.trim()||/^[1-9]\d{0,4}$/.test(f.seats.trim())
 const save=async()=>{if(await act(async()=>{await client.rpc('save_batch',{workspace,course:course.id,batch:id.current,expected:start?.version??null,title:f.name.trim(),facts:{starts_on:f.starts||null,timing:f.timing,seats:f.seats.trim()?Number(f.seats):null,last_on:f.last||null}}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit batch':'New batch'}</Heading><Muted raw>{course.name}</Muted>{!!problem&&<Notice>{problem}</Notice>}
 <Field label="Batch name" placeholder="For example June morning" maxLength={80} editable={!busy} value={f.name} onChangeText={put('name')}/>
 <DayField label="First class (optional)" text={f.starts} type={put('starts')} busy={busy}/>
 <Field label="Days and time (optional)" placeholder="Mon to Fri, 7 to 9 am" maxLength={80} editable={!busy} value={f.timing} onChangeText={put('timing')}/>
 <Field label="Seats (optional)" keyboardType="number-pad" maxLength={5} editable={!busy} value={f.seats} onChangeText={put('seats')}/>{!seats&&<Notice>Write seats as a whole number, like 40.</Notice>}
 <DayField label="Last date to apply (optional)" text={f.last} type={put('last')} busy={busy}/>
 <Row><Tap label="Save batch" tone="primary" disabled={busy||!f.name.trim()||!day(f.starts)||!day(f.last)||!seats} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&<Remove {...{client,workspace,denied,done}} item={start} what="batch"/>}</Card>
}
