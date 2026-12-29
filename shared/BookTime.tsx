import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {peopleList,serviceList} from './person'
import {fill} from './say'
import {money} from './shop'
import {addDays,dayIn,freeTimes,visitSetup,weekday} from './visit'
import VisitTime,{dayWord,timeWord} from './VisitTime'
import {Body,Field,Heading,Muted,Notice,Row,Tap} from './ui'

type Props=React.ComponentProps<typeof VisitTime>
// Books or moves in the calendar: an appointment where there are doctors or staff, otherwise a call or a visit.
export default function BookTime(props:Props){
 const {on,care}=useLayout(),{visit}=props,[other,choose]=useState(!care)
 if(visit?visit.kind!=='appointment':!on('people'))return <VisitTime {...props}/>
 return <View style={{gap:16}}>{!visit&&<Row><Tap label="Appointment" selected={!other} press={()=>choose(false)}/><Tap label="Call or visit" selected={other} press={()=>choose(true)}/></Row>}{!visit&&other?<VisitTime {...props}/>:<AppointmentTime {...props}/>}</View>
}
const weeks=14,furthest=364
function AppointmentTime({client,workspace,lead,visit,denied,done,close}:Props){
 const {busy,problem,act,warn}=useAction(denied),{on}=useLayout()
 const base=useLoad(async()=>{const [setup,people,services]=await Promise.all([client.rpc('visit_setup',{workspace}).throwOnError(),client.rpc('list_people',{workspace}).throwOnError(),client.rpc('list_services',{workspace}).throwOnError()]);return {setup:visitSetup.parse(setup.data),people:peopleList.parse(people.data).people,services:serviceList.parse(services.data)}},workspace,true)
 const [picked,serve]=useState(visit?.service_id??''),[again,repeat]=useState(false),[person,ask]=useState(visit?.host??'any'),[turned,turn]=useState(''),[span,widen]=useState(weeks),[time,pick]=useState(''),[note,add]=useState(''),[unconfirmed,hold]=useState(false)
 useUnsaved(!visit&&!!note.trim())
 const zone=base.data?.setup.time_zone??'UTC',today=dayIn(zone)
 // Only services that somebody gives. A deleted service of an old appointment asks for no service.
 const services=on('services')?(base.data?.services??[]).filter(s=>s.people.length):[],service=visit?services.find(s=>s.id===visit.service_id):services.find(s=>s.id===picked)??services[0]
 const people=(base.data?.people??[]).filter(p=>!service||p.services.includes(service.id)),chosen=people.some(p=>p.id===person)?person:people.length===1?people[0].id:'any'
 const works=chosen==='any'?people:people.filter(p=>p.id===chosen),first=visit&&Date.parse(visit.starts)>Date.now()?dayIn(zone,visit.starts):''
 const shown=first?Math.max(span,Math.ceil(((Date.parse(first)-Date.parse(today))/864e5+1)/weeks)*weeks):span
 const days=Array.from({length:Math.min(shown,furthest)},(_,i)=>addDays(today,i)).filter(d=>works.some(p=>p.hours.some(h=>h.day===weekday(d))&&!p.away.some(a=>a.first<=d&&a.last>=d)))
 const day=days.includes(turned)?turned:days.includes(first)?first:days[0]??'',key=[workspace,lead,service?.id,chosen,day,visit?.id].join('|')
 const slots=useLoad(async()=>!day||!base.data?[]:freeTimes.parse((await client.rpc('free_appointments',{workspace,lead,service:service?.id??null,specialist:chosen==='any'?null:chosen,day,moving:visit?.id??null}).throwOnError()).data),key)
 const free=slots.of===key&&!slots.loading?slots.data:null,slot=free?.find(s=>s.at===time),host=slot?.host??'',fee=again&&service?.details.again_fee!==undefined?service.details.again_fee:service?.fee
 // Kept until the server gives a definite answer, so trying again cannot book twice.
 const request=useRef(requestId()),sent=useRef<{host:string,time:string}|null>(null),locked=busy||unconfirmed,same=!!visit&&visit.host===host&&!!time&&Date.parse(time)===Date.parse(visit.starts)
 const save=async()=>{
   const now=unconfirmed?sent.current:host&&time?{host,time}:null
   if(!now)return
   sent.current=now;let lost=false,code=''
   const saved=await act(async()=>{
     try{await (visit?client.rpc('move_appointment',{workspace,visit:visit.id,expected:visit.version,specialist:now.host,starts:now.time}):
       client.rpc('book_appointment',{workspace,visit:request.current,lead,service:service?.id??null,specialist:now.host,starts:now.time,again,note:note.trim()})).throwOnError()}
     catch(error){code=error instanceof Object&&'code' in error?String(error.code):'';lost=!code;throw error}
   },{changed:'Something here just changed. Check it and try again.'})
   if(saved)return done()
   if(lost){hold(true);return warn(visit?'No confirmation received. Check again safely.':'No confirmation received. Check again safely. It will not be booked twice.')}
   if(visit&&code==='P0001'){hold(true);return warn('This changed. Close and check its latest time.')}
   hold(false);request.current=requestId();if(code==='42501')return
   if(code==='VS001')warn('This time was just taken. Choose another one.')
   else if(code==='P0001')base.reload()
   pick('');slots.reload()
 }
 if(base.failed)return <><Notice>Could not load the free times.</Notice><Row><Tap label="Try again" hint="Load free times again" press={base.reload}/><Tap label="Close" press={close}/></Row></>
 if(!base.data)return <Muted>Loading…</Muted>
 if(!base.data.people.some(p=>p.hours.length))return <><Muted>Add who gives appointments and their weekly timings first. An owner or manager does this in More.</Muted><Row><Tap label="Close" press={close}/></Row></>
 return <View style={{gap:16}}>
 <Muted raw>{zone}</Muted>
 {!visit&&services.length>0&&<Part title="Service"><Row>{services.map(s=><Tap raw key={s.id} label={s.name} hint={fill('Choose service *',s.name)} selected={s.id===service?.id} disabled={locked} press={()=>{serve(s.id);pick('');repeat(false)}}/>)}</Row>
 {service?.details.again_fee!==undefined&&<Row><Tap label="First visit" selected={!again} disabled={locked} press={()=>repeat(false)}/><Tap label="Follow-up visit" selected={again} disabled={locked} press={()=>repeat(true)}/></Row>}
 {fee!=null&&<Body raw>{fill('Fee: *',money(fee))}</Body>}</Part>}
 {visit?.service&&<Body raw>{visit.service}</Body>}
 <Part title="With whom"><Row>{people.length>1&&<Tap label="Anyone free" selected={chosen==='any'} disabled={locked} press={()=>{ask('any');pick('')}}/>}{people.map(p=><Tap raw key={p.id} label={p.name} hint={fill('Appointment with *',p.name)} selected={p.id===chosen} disabled={locked} press={()=>{ask(p.id);pick('')}}/>)}</Row></Part>
 <Part title="Day">{days.length?<Row>{days.map(d=><Tap raw key={d} label={dayWord(d,today)} hint={fill('Visit day: *',dayWord(d,today))} selected={d===day} disabled={locked} press={()=>{turn(d);pick('')}}/>)}</Row>:<Muted>No working days in this time.</Muted>}{shown<furthest&&<Row><Tap tone="quiet" label="More days" disabled={locked} press={()=>widen(shown+weeks)}/></Row>}</Part>
 {!!day&&<Part title="Free times">{slots.failed?<><Notice>Could not load the free times.</Notice><Row><Tap label="Try again" hint="Load free times again" press={slots.reload}/></Row></>:!free?<Muted>Loading…</Muted>:!free.length?<Muted>No free times on this day. Choose another day or person.</Muted>:
 <Row>{free.map(({at:t})=><Tap raw key={t} label={timeWord(zone,t)} hint={fill('Visit time: *',timeWord(zone,t))} selected={t===time} disabled={locked} press={()=>pick(t)}/>)}</Row>}
 {slot&&<Body raw>{[people.find(p=>p.id===slot.host)?.name,slot.place].filter(Boolean).join(' · ')}</Body>}</Part>}
 {!visit&&<Field label="Note for your team (optional)" multiline maxLength={500} editable={!locked} value={note} onChangeText={add}/>}
 {!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap tone="primary" label={unconfirmed?'Check again':visit?'Move appointment':'Book appointment'} disabled={busy||!unconfirmed&&(!host||same)} press={()=>void save()}/><Tap label="Close" hint="Close visit times" disabled={busy} press={unconfirmed?done:close}/></Row></View>
}
const Part=({title,children}:{title:string,children:React.ReactNode})=><View style={{gap:8}}><Heading>{title}</Heading>{children}</View>
