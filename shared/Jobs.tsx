import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {DayField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {job,jobList,jobStates,windows,windowWord,type Job} from './job'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {quote} from './quote'
import {fill,say} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {LeadPicker,type Buyer} from './Units'
import {addDays,dayIn,visitHosts} from './visit'
import {hostWord} from './VisitTime'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export const jobWhen=(j:Job)=>dayOf(j.day)+' · '+(j.from_time&&j.till_time?windowWord(j.from_time,j.till_time):say('Any time that day'))
const next:Partial<Record<Job['state'],[Job['state'],string][]>>={planned:[['on_way','Start the trip'],['done','Mark job done']],on_way:[['working','Start work'],['done','Mark job done']],working:[['done','Mark job done']]}
function Item({client,workspace,denied,item:j,lead,edit,changed}:Scope & {item:Job,lead?:boolean,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),[sure,ask]=useState(false),[word,tone]=jobStates[j.state],open=!['done','cancelled'].includes(j.state)
 const move=async(job_state:string)=>{await act(async()=>{await client.rpc('move_job',{workspace,job:j.id,expected:j.version,job_state}).throwOnError()},{changed:'This job just changed. Check it and try again.'});changed()}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?j.title:j.lead_name}</Body></View><Pill label={j.late?'Late':word} tone={j.late?'bad':tone}/></Row>
 <Muted raw>{[fill('Job *','#'+j.number),!lead&&j.title,say(j.kind==='check'?'First look':'Work'),j.quote_number&&fill('Quote *','#'+j.quote_number)].filter(Boolean).join(' · ')}</Muted><Body raw>{jobWhen(j)}</Body>
 {!!(j.address||j.area)&&<Body raw>{[j.address,j.area].filter(Boolean).join(', ')}</Body>}{!!j.phone&&!lead&&<Body raw>{j.phone}</Body>}<Body raw>{j.worker_name?fill('Goes: *',hostWord(j.worker_name,j.mine)):say('Nobody chosen yet')}</Body>{!!j.note&&<Muted raw>{j.note}</Muted>}
 {j.late&&<Muted raw>{word&&say(word)}</Muted>}{open&&!j.worker_ok&&<Notice>This person can no longer see this lead. Choose another.</Notice>}{j.clash&&<Notice tone="warn">This person has another job at this time.</Notice>}{!!problem&&<Notice>{problem}</Notice>}
 {sure?<><Notice tone="warn">Cancel this job?</Notice><Row><Tap label="Yes, cancel it" tone="danger" disabled={busy} press={()=>void move('cancelled')}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>
 :on('jobs')&&<Row>{j.day<=j.today&&(next[j.state]??[]).map(([to,label],i)=><Tap key={to} label={label} hint={say(label)+' #'+j.number} tone={i?undefined:'primary'} disabled={busy} press={()=>void move(to)}/>)}{open?<><Tap label="Change job" tone="quiet" hint={fill('Change job *','#'+j.number)} disabled={busy} press={edit}/><Tap label="Cancel job" tone="quiet" hint={fill('Cancel job *','#'+j.number)} disabled={busy} press={()=>ask(true)}/></>:<Tap label="Plan it again" tone="quiet" disabled={busy} press={()=>void move('planned')}/>}</Row>}</Card>
}
function Edit({client,workspace,denied,start,buyer,close,done}:Scope & {start:Job|null,buyer?:Buyer,close:()=>void,done:(day:string)=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),id=useRef(start?.id??requestId()),[lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),today=start?.today??dayIn('Asia/Kolkata')
 const [first]=useState({kind:(start?.kind??'work') as Job['kind'],title:start?.title??'',area:start?.area??'',address:start?.address??'',worker:start?.worker??'',day:start?.day??today,time:start?.from_time&&start.till_time?start.from_time+'|'+start.till_time:'',quote:start?.quote??'',note:start?.note??''}),[f,set]=useState(first)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const base=useLoad(async()=>{if(!lead)return null;const [h,q]=await Promise.all([client.rpc('visit_hosts',{workspace,lead:lead.id}).throwOnError(),on('quotes')?client.rpc('lead_quotes',{workspace,lead:lead.id}).throwOnError():{data:[]}]);return {hosts:visitHosts.parse(h.data),quotes:z.array(quote).parse(q.data).filter(x=>x.state==='accepted')}},workspace+(lead?.id??''),true)
 const put=(k:'title'|'area'|'address'|'day'|'note')=>(v:string)=>set({...f,[k]:v}),hosts=base.data?.hosts??[],gone=!!f.worker&&!!base.data&&!hosts.some(h=>h.id===f.worker),times=[...windows.map(([a,b])=>a+'|'+b)];if(f.time&&!times.includes(f.time))times.push(f.time)
 const save=async()=>{const [from,till]=f.time?f.time.split('|'):[null,null];if(lead&&await act(async()=>{await client.rpc('save_job',{workspace,job:id.current,expected:start?.version??null,lead:lead.id,job_kind:f.kind,title:f.title.trim(),job_area:f.area,job_address:f.address,worker:f.worker||null,job_day:f.day.trim(),from_time:from,till_time:till,for_quote:f.quote||null,note:f.note}).throwOnError()},{changed:'This job just changed. Check it and try again.'}))done(f.day.trim())}
 return <Card><Heading>{start?'Change job':'New job'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&!start&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>{choose(null);set({...f,worker:'',quote:''})}}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<><Choice label="What kind?" options={[['work',say('Work')],['check',say('First look')]] as const} value={f.kind} disabled={busy} pick={kind=>set({...f,kind:kind as Job['kind']})}/><Muted>A first look is a visit to see the work before you give a price.</Muted>
 {!!base.data?.quotes.length&&<><Body strong>From an accepted quote</Body><Row>{base.data.quotes.map(q=><Tap raw key={q.id} label={'#'+q.number+' '+q.title} selected={f.quote===q.id} disabled={busy} press={()=>set({...f,quote:f.quote===q.id?'':q.id,title:f.title||q.title})}/>)}</Row></>}
 <Field label="What is the job?" placeholder="AC service, 2 units" maxLength={60} editable={!busy} value={f.title} onChangeText={put('title')}/><Field label="Area (optional)" placeholder="Kothrud" maxLength={60} editable={!busy} value={f.area} onChangeText={put('area')}/><Field label="Full address (optional)" placeholder="Flat, building, road" maxLength={200} editable={!busy} value={f.address} onChangeText={put('address')}/>
 <Row><Tap label="Today" selected={f.day===today} disabled={busy} press={()=>set({...f,day:today})}/><Tap label="Tomorrow" selected={f.day===addDays(today,1)} disabled={busy} press={()=>set({...f,day:addDays(today,1)})}/></Row><DayField label="Day of the job" text={f.day} type={put('day')} busy={busy}/>
 <Body strong>When does your team arrive?</Body><Row><Tap label="Any time" selected={!f.time} disabled={busy} press={()=>set({...f,time:''})}/>{times.map(t=>{const [a,b]=t.split('|');return <Tap raw key={t} label={windowWord(a,b)} hint={fill('Arrive: *',windowWord(a,b))} selected={f.time===t} disabled={busy} press={()=>set({...f,time:t})}/>})}</Row>
 <Body strong>Who goes?</Body>{base.failed?<><Notice>Could not load your team.</Notice><Row><Tap label="Try again" hint="Load the team again" press={base.reload}/></Row></>:!base.data?<Muted>Loading…</Muted>:<Row><Tap label="Choose later" selected={!f.worker} disabled={busy} press={()=>set({...f,worker:''})}/>{hosts.map(h=>{const name=hostWord(h.name,h.mine);return <Tap raw key={h.id} label={name} hint={fill('Goes: *',name)} selected={f.worker===h.id} disabled={busy} press={()=>set({...f,worker:h.id})}/>})}</Row>}{gone&&<Notice>This person can no longer see this lead. Choose another.</Notice>}
 <Field label="Note for your team (optional)" placeholder="Ring twice, bring a ladder" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={put('note')}/></>}
 <Row><Tap label="Save job" tone="primary" disabled={busy||!lead||!base.data||gone||!f.title.trim()||!goodDate(f.day.trim())} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
const tabs=[['today','Jobs today'],['late','Late jobs'],['later','Coming jobs'],['done','Done jobs']] as const
export default function Jobs({client,workspace,denied}:Session & {denied:()=>void}){
 const scope={client,workspace,denied},[tab,show]=useState<typeof tabs[number][0]>('today'),[mine,only]=useState(false),[offset,skip]=useState(0),[editing,edit]=useState<Job|'new'|null>(null)
 const list=useLoad(async()=>jobList.parse((await client.rpc('list_jobs',{workspace,job_tab:tab,only_mine:mine,skip:offset}).throwOnError()).data),[workspace,tab,mine,offset].join('|')),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh jobs'})
 if(editing)return <Edit {...scope} start={editing==='new'?null:editing} close={()=>edit(null)} done={day=>{const now=dayIn('Asia/Kolkata');edit(null);show(day<now?'late':day===now?'today':'later');skip(0);list.reload()}}/>
 return <><Row><Tap label="New job" tone="primary" press={()=>edit('new')}/><Tap label="Only my jobs" selected={mine} press={()=>{only(!mine);skip(0)}}/></Row>
 <View style={{marginHorizontal:-16}}><Chips>{tabs.map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>{show(key);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load jobs.</Notice><Row><Tap label="Try again" hint="Load jobs again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.jobs.length?<Empty icon="tasks" title={tab==='today'?'No jobs today':'Nothing here yet'} help="Plan who goes, where and when. Your team marks each step from their phone."/>:d.jobs.slice(0,20).map(j=><Item key={j.id+':'+j.version} {...scope} item={j} edit={()=>edit(j)} changed={list.reload}/>)}
 {!!d&&(offset>0||d.jobs.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.jobs.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>
}
export const useLeadJobs=(client:Scope['client'],workspace:string,lead:string)=>useLoad(async()=>z.array(job).parse((await client.rpc('lead_jobs',{workspace,lead}).throwOnError()).data),workspace+lead)
// The jobs of one lead, on the lead page.
export function LeadJobs(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('jobs')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLeadJobs(client,workspace,lead),[editing,edit]=useState<Job|'new'|null>(null),again=()=>{edit(null);list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={again}/>
 return <><Card><Heading>Jobs</Heading>{list.failed?<Notice>Could not load jobs.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>No jobs yet</Muted>}<Row><Tap label="New job" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(j=><Item key={j.id+':'+j.version} {...scope} lead item={j} edit={()=>edit(j)} changed={again}/>)}</>
}
