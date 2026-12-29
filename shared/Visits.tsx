import React,{useState} from 'react'
import {Linking,View} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {useAction,useLoad,type Session} from './data'
import {useBar} from './Shell'
import {Body,Card,Heading,Muted,Notice,Row,Tap,Choice,Field} from './ui'
import {addDays,dayIn,lengths,visitSetup,visitList,visitStates,type Visit,type VisitSetup} from './visit'
import {dayWord,hostWord,whenWord,timeWord} from './VisitTime'
import {fill,say,sayAs,when} from './say'
import {money} from './shop'
import {deskDay,type Desk} from './desk'
import {DeskLine,Late,WaitCard} from './FrontDesk'
import BookTime from './BookTime'
import VisitFee from './VisitFee'
import Week from './Week'
import {useLayout} from './layout'
import {useUnsaved} from './leave'

type Scope={client:SupabaseClient,workspace:string,denied:()=>void}
export function VisitLine({item:v,zone,writer,changed,desk,...scope}:Scope & {item:Visit,zone:string,writer:boolean,changed:()=>void,desk?:Desk|null}){
 const {busy,problem,act}=useAction(scope.denied)
 const [mode,set]=useState<'view'|'move'|'cancel'|'back'|'video'>('view'),[after,count]=useState(''),[link,type]=useState(v.video??''),badLink=!!link.trim()&&!/^https:\/\/\S+\.\S+$/.test(link.trim())
 const finish=async(next_state:string)=>{
   if(await act(async()=>{await scope.client.rpc('end_visit',{workspace:scope.workspace,visit:v.id,expected:v.version,next_state}).throwOnError()})){
     set('view');changed()
   }
 }
 const video=async(to:string)=>{if(await act(async()=>{await scope.client.rpc('set_video',{workspace:scope.workspace,visit:v.id,expected:v.version,video:to}).throwOnError()})){set('view');changed()}}
 const days=Number(after),soonest=addDays(dayIn(zone,v.starts),days)<=dayIn(zone)
 const comeBack=async(days_after:number|null)=>{if(await act(async()=>{await scope.client.rpc('come_back',{workspace:scope.workspace,visit:v.id,expected:v.version,days_after}).throwOnError()})){set('view');changed()}}
 const [,word,key]=visitStates.find(([s])=>s===v.state)!
 const call=v.kind==='call',care=v.kind==='appointment',started=Date.parse(v.starts)<=Date.now()
 return <Card>
 <Row between><Body strong raw>{v.lead_name}</Body><Body raw>{call&&v.state==='missed'?say('Nobody answered'):sayAs(word,key)}</Body></Row>
 <Body raw>{call?[say('Phone call'),v.phone].filter(Boolean).join(' · '):care&&v.service?v.service+(v.again?' · '+say('Follow-up visit'):''):v.place}</Body>
 {care&&<Muted raw>{[v.service&&v.place,v.fee!=null&&fill('Fee: *',money(v.fee))].filter(Boolean).join(' · ')||v.place}</Muted>}
 <Body raw>{whenWord(zone,v.starts)+' – '+timeWord(zone,v.ends)}</Body>
 {care?<Body raw>{fill('With: *',v.host_name)}</Body>:<Muted raw>{hostWord(v.host_name,v.mine)}</Muted>}
 {!v.host_active&&v.state==='planned'&&<Notice>Choose another person for this.</Notice>}
 {!!v.video&&v.state!=='cancelled'&&<Row between><Body strong>Video call</Body>{v.state==='planned'&&<Tap label="Join the video call" press={()=>void Linking.openURL(v.video!)}/>}</Row>}
 {!!v.note&&<Muted raw>{v.note}</Muted>}
 {care&&v.state==='done'&&!!v.back_on&&<Body raw>{fill('Should come back: *',dayWord(v.back_on,dayIn(zone)))}</Body>}
 {!!problem&&<Notice>{problem}</Notice>}
 {desk&&writer&&mode==='view'&&<DeskLine {...scope} v={v} desk={desk} changed={changed}/>}
 {care&&mode==='view'&&<VisitFee {...scope} v={v} writer={writer} changed={changed}/>}
 {writer&&v.state!=='cancelled'&&(mode==='move'?<BookTime {...scope} lead={v.lead_id} visit={v} close={()=>set('view')} done={()=>{set('view');changed()}}/>:
 mode==='cancel'?<><Notice>{call?'Cancel this call?':care?'Cancel this appointment?':'Cancel this visit?'}</Notice><Row><Tap label={call?'Yes, cancel call':care?'Yes, cancel it':'Yes, cancel visit'} tone="danger" disabled={busy} press={()=>void finish('cancelled')}/><Tap label={call?'Keep call':care?'Keep it':'Keep visit'} disabled={busy} press={()=>set('view')}/></Row></>:
 mode==='video'?<><Field label="Link of the video call" placeholder="https://" autoCapitalize="none" maxLength={500} editable={!busy} value={link} onChangeText={type}/>{badLink&&<Notice>A link starts with https://</Notice>}<Muted>Make the link in Google Meet, Zoom or another app and paste it here. Use a new link for each customer.</Muted>
 <Row><Tap tone="primary" label="Save video link" disabled={busy||!link.trim()||badLink} press={()=>void video(link.trim())}/>{!!v.video&&<Tap label="Not a video call" disabled={busy} press={()=>void video('')}/>}<Tap label="Close" disabled={busy} press={()=>set('view')}/></Row></>:
 mode==='back'?<><Body strong>Come back after</Body><Row>{[7,15,30,90,180].map(n=><Tap key={n} raw label={fill('* days',String(n))} selected={days===n} disabled={busy} press={()=>count(String(n))}/>)}</Row>
 <Field label="Days after this appointment" keyboardType="number-pad" maxLength={3} editable={!busy} value={after} onChangeText={t=>count(t.replace(/\D/g,''))}/>
 {days>0&&days<=730&&(soonest?<Notice>This day has passed already. Choose more days.</Notice>:<Muted raw>{fill('Should come back: *',dayWord(addDays(dayIn(zone,v.starts),days),dayIn(zone)))}</Muted>)}
 <Muted>An automation can remind them on this day.</Muted>
 <Row><Tap label="Save follow-up day" tone="primary" disabled={busy||!days||days>730||soonest} press={()=>void comeBack(days)}/>{!!v.back_on&&<Tap label="No follow-up needed" disabled={busy} press={()=>void comeBack(null)}/>}<Tap label="Close" disabled={busy} press={()=>set('view')}/></Row></>:
 <Row>
 {care&&v.state==='done'&&<Tap label={v.back_on?'Change follow-up day':'Set follow-up day'} disabled={busy} press={()=>set('back')}/>}
 {started&&v.state!=='done'&&<Tap label={call?'Mark call done':care?'Mark as came':'Mark visited'} disabled={busy} press={()=>void finish('done')}/>}
 {started&&v.state!=='missed'&&<Tap label={call?'Nobody answered':care?'Did not come':'Mark missed'} disabled={busy} press={()=>void finish('missed')}/>}
 {v.state==='planned'&&!call&&<Tap tone="quiet" label={v.video?'Change video link':'Make it a video call'} disabled={busy} press={()=>set('video')}/>}
 {v.state==='planned'&&<><Tap label={call?'Move call':care?'Move appointment':'Move visit'} disabled={busy} press={()=>set('move')}/><Tap label={call?'Cancel call':care?'Cancel appointment':'Cancel visit'} disabled={busy} press={()=>set('cancel')}/></>}
 </Row>)}
 </Card>
}

export default function Visits({role,...scope}:Session & {denied:()=>void}){
 const {workspace,client}=scope
 const [picked,pick]=useState(''),[mine,filter]=useState(false),[doctor,only]=useState(''),{care,on}=useLayout(),[hours,edit]=useState(false)
 const setup=useLoad(async()=>visitSetup.parse((await client.rpc('visit_setup',{workspace}).throwOnError()).data),workspace)
 const zone=setup.data?.time_zone??'UTC',today=dayIn(zone),day=picked||today
 const key=[workspace,day,mine,zone].join('|')
 const list=useLoad(async()=>setup.data?visitList.parse((await client.rpc('list_visits',{workspace,first_day:day,day_count:1,only_mine:mine}).throwOnError()).data):null,key+!!setup.data)
 // The desk of a clinic or salon. Without it the calendar still works.
 const helps=care&&on('people')&&role!=='analyst',desk=useLoad(async()=>helps&&setup.data?deskDay.parse((await client.rpc('day_desk',{workspace,day}).throwOnError()).data):null,key+helps+!!setup.data),table=desk.of===key+helps+!!setup.data?desk.data:null
 const again=()=>{list.reload();desk.reload()},refresh=()=>{setup.reload();again()}
 useBar({refresh,refreshLabel:'Refresh visits'})
 const data=list.of===key+!!setup.data?list.data:null
 const doctors=[...new Map((data?.visits??[]).filter(v=>v.kind==='appointment').map(v=>[v.host,v.host_name]))],seen=doctors.some(([id])=>id===doctor)?doctor:''
 const line=(v:Visit)=><VisitLine key={v.id+':'+v.version} {...scope} writer={role!=='analyst'} item={v} zone={zone} desk={dayIn(zone,v.starts)===day?table:null} changed={again}/>
 if(setup.failed||list.failed)return <><Notice>Could not load visits.</Notice><Tap label="Try again" press={refresh}/></>
 if(!setup.data)return <Muted>Loading…</Muted>
 if(hours)return <Hours {...scope} initial={setup.data} close={()=>edit(false)} done={()=>{edit(false);refresh()}}/>
 const waiting=data?.waiting.filter(v=>dayIn(zone,v.starts)!==day)??[]
 return <>
 <Card>
 <Row between><Heading raw>{when(day+'T00:00:00Z',{timeZone:'UTC',month:'long',year:'numeric'})}</Heading>{(role==='owner'||role==='manager')&&<Tap label={care?'Place and reminders':'Visiting hours'} press={()=>edit(true)}/>}</Row>
 <Muted raw>{zone}</Muted>
 {!care&&<Row><Tap label="Everyone" selected={!mine} press={()=>filter(false)}/><Tap label="Mine" selected={mine} press={()=>filter(true)}/></Row>}
 <Week day={day} pick={pick}/>
 </Card>
 <Heading raw>{dayWord(day,today)}</Heading>
 {doctors.length>1&&<Row><Tap label="Everyone" selected={!seen} press={()=>only('')}/>{doctors.map(([id,name])=><Tap key={id} raw label={name} selected={seen===id} press={()=>only(id)}/>)}</Row>}
 {helps&&desk.failed&&<Notice>Could not load queue numbers and the waiting list.</Notice>}
 {table&&day===today&&doctors.length>0&&<Late {...scope} doctors={doctors} visits={data?.visits??[]} desk={table} changed={again}/>}
 {!data?<Muted>Loading…</Muted>:data.visits.length?data.visits.filter(v=>!seen||v.host===seen).map(line):<Muted>{care?'No appointments this day. Book from a lead or chat.':'No visits this day. Book from a lead or chat.'}</Muted>}
 {!!waiting.length&&<><Heading>Waiting for an outcome</Heading>{waiting.map(line)}</>}
 {table&&<WaitCard waits={table.waits}/>}
 </>
}

export const clock=(n:number)=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
export const times=Array.from({length:97},(_,i)=>[String(i*15),clock(i*15)] as const)
function Hours({client,workspace,denied,initial,close,done}:Scope & {initial:VisitSetup,close:()=>void,done:()=>void}){
 const [days,set]=useState(initial.days),[opens,open]=useState(initial.opens),[closes,shut]=useState(initial.closes),[minutes,length]=useState(initial.minutes),[hours,remind]=useState(String(initial.remind_hours)),[spot,settle]=useState(initial.usual_place??''),[map,link]=useState(initial.map_link??''),{care}=useLayout()
 const {act,busy,problem}=useAction(denied)
 const badMap=!!map.trim()&&!/^https:\/\/\S+\.\S+$/.test(map.trim()),valid=!badMap&&days.length>0&&opens+minutes<=closes&&/^\d{1,2}$/.test(hours)&&Number(hours)>=1&&Number(hours)<=72
 useUnsaved(days!==initial.days||opens!==initial.opens||closes!==initial.closes||minutes!==initial.minutes||Number(hours)!==initial.remind_hours||spot!==(initial.usual_place??'')||map!==(initial.map_link??''))
 const save=async()=>{
   if(valid&&await act(async()=>{await client.rpc('save_calendar',{workspace,days,opens,closes,minutes,remind_hours:Number(hours),usual_place:spot}).throwOnError();if(map.trim()!==(initial.map_link??''))await client.rpc('save_map',{workspace,link:map.trim()}).throwOnError()}))done()
 }
 return <Card><Heading>{care?'Place and reminders':'Visiting hours'}</Heading><Muted raw>{initial.time_zone}</Muted>
 {care&&<Muted>Appointments follow the timings of each person. The days and times here are only for calls and other visits.</Muted>}
 <Row>{[1,2,3,4,5,6,7].map(n=><Tap key={n} raw label={when(addDays('2026-01-04',n)+'T00:00:00Z',{weekday:'short',timeZone:'UTC'})} disabled={busy} selected={days.includes(n)} press={()=>set(days.includes(n)?days.filter(d=>d!==n):[...days,n])}/>)}</Row>
 <Choice label="Opens at" options={times.slice(0,-1)} value={String(opens)} disabled={busy} pick={v=>open(Number(v))}/>
 <Choice label="Closes at" options={times.slice(1)} value={String(closes)} disabled={busy} pick={v=>shut(Number(v))}/>
 <Choice label="Visit duration in minutes" options={lengths.map(n=>[String(n),String(n)] as const)} value={String(minutes)} disabled={busy} pick={v=>length(Number(v))}/>
 <Field label="Reminder hours before visit" keyboardType="numeric" value={hours} onChangeText={remind} editable={!busy}/>
 <Field label="Usual place for a visit (optional)" placeholder="Main campus or office" maxLength={80} value={spot} onChangeText={settle} editable={!busy}/>
 <Field label="Map link (optional)" placeholder="https://" autoCapitalize="none" maxLength={500} value={map} onChangeText={link} editable={!busy}/>
 {badMap?<Notice>A link starts with https://</Notice>:!valid&&<Notice>Choose a day, allow time for a visit and set a reminder from 1 to 72 hours.</Notice>}
 {!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap label="Save visiting hours" tone="primary" disabled={busy||!valid} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
