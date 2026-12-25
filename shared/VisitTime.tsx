import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {useTyped} from './Order'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {projects} from './property'
import {fill,say,when} from './say'
import {addDays,dayIn,visitHosts,visitSetup,visitSlots,weekday,type Visit} from './visit'
import {Body,Field,Heading,Muted,Notice,Row,Search,Tap} from './ui'

// Shared by the lead page, the chat and the calendar. Days and times are always those of the workspace.
export const dayWord=(day:string,today:string)=>day===today?say('Today'):day===addDays(today,1)?say('Tomorrow'):when(day+'T00:00:00Z',{timeZone:'UTC',weekday:'short',day:'numeric',month:'short',...day.slice(0,4)===today.slice(0,4)?{}:{year:'numeric'}})
export const timeWord=(zone:string,at:string)=>when(at,{timeZone:zone,hour:'numeric',minute:'2-digit'})
export const whenWord=(zone:string,at:string)=>dayWord(dayIn(zone,at),dayIn(zone))+', '+timeWord(zone,at)
// An address stays as it is. For agents a colleague is only a role.
export const hostWord=(name:string,mine:boolean)=>mine?say('You'):name.includes('@')?name:say(name.charAt(0).toUpperCase()+name.slice(1))

const weeks=14,furthest=364
type Props={client:SupabaseClient,workspace:string,lead:string,visit?:Visit,denied:()=>void,done:()=>void,close:()=>void}
// Without a visit it books one. With a visit it moves that one: person, day and time.
export default function VisitTime({client,workspace,lead,visit,denied,done,close}:Props){
 const {on}=useLayout(),listed=on('properties'),{busy,problem,act,warn}=useAction(denied)
 const base=useLoad(async()=>{const [setup,hosts]=await Promise.all([client.rpc('visit_setup',{workspace}).throwOnError(),client.rpc('visit_hosts',{workspace,lead}).throwOnError()]);return {setup:visitSetup.parse(setup.data),hosts:visitHosts.parse(hosts.data)}},workspace+lead,true)
 const [written,own]=useState(false),[project,choose]=useState<{id:string,name:string}|null>(null),[place,write]=useState(''),[note,add]=useState('')
 const [person,ask]=useState(visit?.host??''),[picked,turn]=useState(''),[span,widen]=useState(weeks),[time,pick]=useState(''),[unconfirmed,hold]=useState(false)
 useUnsaved(!visit&&!!(place.trim()||note.trim()))
 const setup=base.data?.setup,hosts=base.data?.hosts??[],zone=setup?.time_zone??'UTC',today=dayIn(zone)
 const host=hosts.some(h=>h.id===person)?person:hosts[0]?.id??''
 // A visit that is moved opens on its own day, however far away that is.
 const first=visit&&Date.parse(visit.starts)>Date.now()?dayIn(zone,visit.starts):'',shown=first?Math.max(span,Math.ceil(((Date.parse(first)-Date.parse(today))/864e5+1)/weeks)*weeks):span
 const days=setup?Array.from({length:Math.min(shown,furthest)},(_,i)=>addDays(today,i)).filter(d=>setup.days.includes(weekday(d))||d===first):[]
 const day=days.includes(picked)?picked:first||(days[0]??''),key=[workspace,lead,host,day,visit?.id].join('|')
 const slots=useLoad(async()=>host&&day?visitSlots.parse((await client.rpc('visit_slots',{workspace,lead,host,day,moving:visit?.id??null}).throwOnError()).data):[],key)
 // The times of another day or person are never offered while the right ones load.
 const free=slots.of===key&&!slots.loading?slots.data:null
 // Kept until the server gives a definite answer, so trying again cannot book twice.
 const request=useRef(requestId()),locked=busy||unconfirmed,byName=!listed||written,spot=byName?place.trim():project?.id
 const same=!!visit&&visit.host===host&&!!time&&Date.parse(time)===Date.parse(visit.starts)
 const save=async()=>{
   if(!setup||!time)return
   let lost=false,code=''
   const saved=await act(async()=>{
     try{await (visit?client.rpc('move_visit',{workspace,visit:visit.id,expected:visit.version,host,starts:time,minutes:setup.minutes}):
       client.rpc('book_visit',{workspace,visit:request.current,lead,project:byName?null:project?.id??null,place:byName?place.trim():null,host,starts:time,minutes:setup.minutes,note:note.trim()})).throwOnError()}
     catch(error){code=error instanceof Object&&'code' in error?String(error.code):'';lost=!code;throw error}
   },{changed:'Something here just changed. Check it and try again.'})
   if(saved)return done()
   if(lost){hold(true);return warn(visit?'No confirmation received. Check again safely.':'No confirmation received. Check again safely. The same visit will not be booked twice.')}
   // Another editor may have moved it. Never imply our own change succeeded.
   if(visit&&code==='P0001'){hold(true);return warn('This visit changed. Close and check its latest time.')}
   hold(false);request.current=requestId();if(code==='42501')return
   if(code==='VS001')warn('This time was just taken. Choose another one.')
   else if(code==='P0001'){choose(null);base.reload()}
   pick('');slots.reload()
 }
 if(base.failed||base.data&&!hosts.length)return <><Notice>Could not load the free times.</Notice><Row><Tap label="Try again" hint="Load free times again" press={base.reload}/><Tap label="Close" press={close}/></Row></>
 if(!setup)return <Muted>Loading…</Muted>
 return <View style={{gap:16}}>
 <Muted raw>{zone}</Muted>
 {!visit&&<Part title="Where">{listed&&<Row><Tap label="A project" selected={!written} disabled={locked} press={()=>own(false)}/><Tap label="Another place" selected={written} disabled={locked} press={()=>own(true)}/></Row>}
 {byName?<Field label="Place" placeholder="Office, or an address" maxLength={80} editable={!locked} value={place} onChangeText={write}/>:project?<Row between><View style={{flexShrink:1}}><Body strong raw>{project.name}</Body></View><Tap label="Change" hint="Change project" disabled={locked} press={()=>choose(null)}/></Row>:<Projects client={client} workspace={workspace} choose={choose}/>}</Part>}
 <Part title="Who meets them"><Row>{hosts.map(h=>{const name=hostWord(h.name,h.mine);return <Tap raw key={h.id} label={name} hint={fill('Visit with: *',name)} selected={h.id===host} disabled={locked} press={()=>{ask(h.id);pick('')}}/>})}</Row></Part>
 <Part title="Day"><Row>{days.map(d=><Tap raw key={d} label={dayWord(d,today)} hint={fill('Visit day: *',dayWord(d,today))} selected={d===day} disabled={locked} press={()=>{turn(d);pick('')}}/>)}
 {shown<furthest&&<Tap tone="quiet" label="More days" disabled={locked} press={()=>widen(shown+weeks)}/>}</Row></Part>
 <Part title="Free times">{slots.failed?<><Notice>Could not load the free times.</Notice><Row><Tap label="Try again" hint="Load free times again" press={()=>{base.reload();slots.reload()}}/></Row></>:!free?<Muted>Loading…</Muted>:!free.length?<Muted>No free times on this day. Choose another day or person.</Muted>:
 <Row>{free.map(t=><Tap raw key={t} label={timeWord(zone,t)} hint={fill('Visit time: *',timeWord(zone,t))} selected={t===time} disabled={locked} press={()=>pick(t)}/>)}</Row>}</Part>
 {!visit&&<Field label="Note for your team (optional)" multiline maxLength={500} editable={!locked} value={note} onChangeText={add}/>}
 {!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap tone="primary" label={unconfirmed?'Check again':visit?'Move visit':'Book visit'} disabled={busy||!time||same||!visit&&!spot} press={()=>void save()}/><Tap label="Close" hint="Close visit times" disabled={busy} press={unconfirmed?done:close}/></Row></View>
}
const Part=({title,children}:{title:string,children:React.ReactNode})=><View style={{gap:8}}><Heading>{title}</Heading>{children}</View>
function Projects({client,workspace,choose}:{client:SupabaseClient,workspace:string,choose:(p:{id:string,name:string})=>void}){
 const {text,type,search}=useTyped(),list=useLoad(async()=>projects.parse((await client.rpc('list_projects',{workspace,search,skip:0}).throwOnError()).data),workspace+search)
 return <><Search label="Search projects" placeholder="Name or area" maxLength={60} value={text} onChangeText={type}/>
 {list.failed?<><Notice>Could not load projects.</Notice><Row><Tap label="Try again" hint="Load projects again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>{search?'No matches':'No projects yet. An owner or manager adds them in More, Properties.'}</Muted>:
 <><Row>{list.data.slice(0,8).map(p=><Tap raw key={p.id} label={p.name} hint={fill('Visit to *',p.name)} press={()=>choose({id:p.id,name:p.name})}/>)}</Row>{list.data.length>8&&<Muted>There are more. Search to find the others.</Muted>}</>}</>
}
