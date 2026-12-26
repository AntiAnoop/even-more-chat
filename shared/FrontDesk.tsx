import React,{useRef,useState} from 'react'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {goodDate} from './deal'
import {waitRow,type Desk,type Wait} from './desk'
import {DayField,dayOf} from './DueLine'
import {useUnsaved} from './leave'
import {peopleList,serviceList} from './person'
import {fill} from './say'
import {addDays,type Visit} from './visit'
import {Body,Card,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope={client:SupabaseClient,workspace:string,denied:()=>void}
const arrived=['queued','sent','sending','unknown'],changedWord={changed:'Something here just changed. Check it and try again.'}
// One request for each message, kept until the server answers, so trying again never sends it twice.
export function useTell({client,workspace,denied}:Scope){
 const action=useAction(denied),requests=useRef(new Map<string,string>())
 const send=async(key:string,fn:string,args:object)=>{const request=requests.current.get(key)??requestId();requests.current.set(key,request);const state=z.string().parse((await client.rpc(fn,{workspace,request,...args}).throwOnError()).data);requests.current.delete(key);return arrived.includes(state)}
 return {...action,send}
}
// Under an appointment of today: arrived, number, call in. Under a cancelled one: who could take the time.
export function DeskLine({v,desk,changed,...scope}:Scope&{v:Visit,desk:Desk,changed:()=>void}){
 const {busy,problem,act,warn,send}=useTell(scope),[told,tell]=useState(''),q=desk.queue.find(x=>x.visit===v.id),late=desk.late.find(x=>x.person===v.host),free=desk.free.find(x=>x.visit===v.id)?.leads.flatMap(id=>desk.waits.filter(w=>w.lead===id))??[]
 const run=async(fn:string,args:object)=>{await act(async()=>{await scope.client.rpc(fn,{workspace:scope.workspace,visit:v.id,expected:v.version,...args}).throwOnError()},changedWord);changed()}
 const write=async(key:string,fn:string,args:object)=>{tell('');let ok=false;if(await act(async()=>{ok=await send(key,fn,args)},changedWord)){if(ok)tell(key);else warn('Not sent. This customer has no open chat now. Call them instead.')}changed()}
 if(v.kind!=='appointment')return null
 if(v.state==='cancelled')return free.length?<><Body strong>Waiting for a time like this</Body>{!!problem&&<Notice>{problem}</Notice>}{free.map(w=><Row key={w.lead} between><Body raw>{w.name}</Body>{told===w.lead?<Muted>Offer sent</Muted>:<Tap label={w.told_at?'Offer again':'Offer this time'} hint={fill('Offer this time to *',w.name)} disabled={busy} press={()=>void write(w.lead,'offer_time',{visit:v.id,lead:w.lead})}/>}</Row>)}<Muted>When they say yes, book the time from their page or chat.</Muted></>:null
 if(v.state!=='planned')return null
 return <>{!!problem&&<Notice>{problem}</Notice>}
 {q?<><Row between><Body strong raw>{fill('Number *',String(q.number))}</Body><Pill label={q.called?'Called in':q.before?'Waiting here':'Next one'} tone={q.called||!q.before?'good':'warn'}/></Row>{!q.called&&q.before>0&&<Muted raw>{fill('Before them: *',String(q.before))}</Muted>}
 <Row>{!q.called&&<Tap tone="primary" label="Call in" hint={fill('Call in *',v.lead_name)} disabled={busy} press={()=>void run('call_in',{})}/>}<Tap label={told==='number'?'Number sent':'Send number'} hint={fill('Send the number to *',v.lead_name)} disabled={busy||told==='number'} press={()=>void write('number','tell_visit',{visit:v.id,about:'number'})}/>{!q.called&&<Tap tone="quiet" label="Not here" hint={fill('* is not here',v.lead_name)} disabled={busy} press={()=>void run('arrive',{here:false})}/>}</Row></>:
 <Row><Tap label="Arrived" hint={fill('* arrived',v.lead_name)} disabled={busy} press={()=>void run('arrive',{here:true})}/></Row>}
 {!!late&&!q?.called&&<Row><Tap label={told==='late'?'Told about the delay':'Tell about the delay'} hint={fill('Tell * about the delay',v.lead_name)} disabled={busy||told==='late'} press={()=>void write('late','tell_visit',{visit:v.id,about:'late'})}/></Row>}</>
}
// Today, for each doctor or staff member with appointments.
export function Late({doctors,visits,desk,changed,...scope}:Scope&{doctors:[string,string][],visits:Visit[],desk:Desk,changed:()=>void}){
 const {busy,problem,act,send}=useTell(scope),[open,show]=useState(''),[done,count]=useState<{id:string,yes:number,no:string[]}|null>(null)
 const set=async(specialist:string,late_minutes:number)=>{count(null);if(await act(async()=>{await scope.client.rpc('set_late',{workspace:scope.workspace,specialist,late_minutes}).throwOnError()}))show('');changed()}
 const all=async(id:string)=>{const no:string[]=[];let yes=0;await act(async()=>{for(const v of due(id))try{if(await send('late:'+v.id,'tell_visit',{visit:v.id,about:'late'}))yes++;else no.push(v.lead_name)}catch(e){if(e instanceof Object&&'code' in e&&e.code==='P0001')no.push(v.lead_name);else throw e}});count({id,yes,no});changed()}
 const due=(id:string)=>visits.filter(v=>v.host===id&&v.kind==='appointment'&&v.state==='planned'&&!desk.queue.some(q=>q.visit===v.id&&q.called))
 return <Card><Heading>Running late today?</Heading>{!!problem&&<Notice>{problem}</Notice>}{doctors.map(([id,name])=>{const late=desk.late.find(x=>x.person===id),n=due(id).length;return <React.Fragment key={id}><Row between><Body raw>{late?fill('*: * minutes late',name,String(late.minutes)):name}</Body><Tap tone="quiet" label={late?'Change':'Set delay'} hint={fill('Set delay of *',name)} disabled={busy} press={()=>show(open===id?'':id)}/></Row>
 {open===id&&<Row>{[15,30,45,60,90,120].map(m=><Tap key={m} raw label={fill('* min',String(m))} hint={fill('* minutes late',String(m))} selected={late?.minutes===m} disabled={busy} press={()=>void set(id,m)}/>)}{late&&<Tap label="On time again" disabled={busy} press={()=>void set(id,0)}/>}</Row>}
 {late&&n>0&&done?.id!==id&&open!==id&&<Row><Tap label={fill('Tell everyone waiting: *',String(n))} raw disabled={busy} press={()=>void all(id)}/></Row>}
 {done?.id===id&&<Muted raw>{[fill('Told: *',String(done.yes)),done.no.length?fill('Please call: *',done.no.join(', ')):''].filter(Boolean).join(' · ')}</Muted>}</React.Fragment>})}</Card>
}
export function WaitCard({waits}:{waits:Wait[]}){
 return <Card><Heading>Waiting list</Heading>{waits.length?waits.map(w=><Row key={w.lead} between><Body raw>{w.name}</Body><Muted raw>{about(w)}</Muted></Row>):<Muted>Nobody is waiting. Add a customer from their page when no time suits them.</Muted>}{!!waits.length&&<Muted>When an appointment is cancelled, the people it suits are shown under it.</Muted>}</Card>
}
const about=(w:Wait)=>[w.service_name,w.person_name,dayOf(w.first_day)+' – '+dayOf(w.last_day)].filter(Boolean).join(' · ')
// On the page of a customer.
export function LeadWait({lead,today,writer,...scope}:Scope&{lead:string,today:string,writer:boolean}){
 const {client,workspace,denied}=scope,{busy,problem,act}=useAction(denied),[open,show]=useState(false),row=useLoad(async()=>waitRow.nullable().parse((await client.rpc('lead_wait',{workspace,lead}).throwOnError()).data),workspace+lead),w=row.data
 if(row.failed||row.loading||!writer&&!w)return null
 if(open)return <WaitForm {...scope} lead={lead} today={today} start={w??null} close={()=>show(false)} done={()=>{show(false);row.reload()}}/>
 return <>{w&&<><Row between><Body strong>On the waiting list</Body></Row><Muted raw>{about(w)}</Muted>{!!w.note&&<Muted raw>{w.note}</Muted>}</>}{!!problem&&<Notice>{problem}</Notice>}
 {writer&&<Row><Tap tone="quiet" label={w?'Change waiting list':'Add to waiting list'} disabled={busy} press={()=>show(true)}/>{w&&<Tap tone="quiet" label="Take off the list" disabled={busy} press={()=>void act(async()=>{await client.rpc('remove_wait',{workspace,lead}).throwOnError()}).then(row.reload)}/>}</Row>}</>
}
function WaitForm({client,workspace,denied,lead,today,start,close,done}:Scope&{lead:string,today:string,start:Wait|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),base=useLoad(async()=>{const [p,s]=await Promise.all([client.rpc('list_people',{workspace}).throwOnError(),client.rpc('list_services',{workspace}).throwOnError()]);return {people:peopleList.parse(p.data).people,services:serviceList.parse(s.data)}},workspace)
 const [service,serve]=useState(start?.service??null),[person,ask]=useState(start?.person??null),[first,from]=useState(start&&start.first_day>today?start.first_day:today),[last,to]=useState(start&&start.last_day>today?start.last_day:addDays(today,14)),[note,add]=useState(start?.note??'')
 const now=JSON.stringify([service,person,first,last,note]),begun=useRef(now).current;useUnsaved(now!==begun)
 const dates=goodDate(first)&&goodDate(last),wrong=dates&&(first>last||last<today),save=async()=>{if(await act(async()=>{await client.rpc('save_wait',{workspace,lead,service,specialist:person,first_day:first,last_day:last,note:note.trim()}).throwOnError()},changedWord))done()}
 return <><Heading>Waiting list</Heading>{base.failed?<Notice>Could not load the choices.</Notice>:!base.data?<Muted>Loading…</Muted>:<>
 {base.data.services.length>0&&<><Body strong>For what?</Body><Row><Tap label="Any service" selected={!service} disabled={busy} press={()=>serve(null)}/>{base.data.services.map(s=><Tap raw key={s.id} label={s.name} hint={fill('Waiting for *',s.name)} selected={service===s.id} disabled={busy} press={()=>serve(s.id)}/>)}</Row></>}
 <Body strong>With whom?</Body><Row><Tap label="Anyone" selected={!person} disabled={busy} press={()=>ask(null)}/>{base.data.people.map(p=><Tap raw key={p.id} label={p.name} hint={fill('Waiting for *',p.name)} selected={person===p.id} disabled={busy} press={()=>ask(p.id)}/>)}</Row></>}
 <DayField label="First day" text={first} type={from} busy={busy}/><DayField label="Last day" text={last} type={to} busy={busy}/>{wrong&&<Notice>Check the two days.</Notice>}<Field label="Note (optional)" placeholder="Only after 5 pm" maxLength={200} editable={!busy} value={note} onChangeText={add}/>{!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap tone="primary" label="Save to waiting list" disabled={busy||!base.data||!dates||wrong} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row></>
}
