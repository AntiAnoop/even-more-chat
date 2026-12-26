import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {application,applicationList,phoneFrom,states,type Application,type State} from './application'
import {closed,courseList} from './course'
import {requestId} from './crm'
import {useTyped} from './Order'
import {useAction,useLoad,type Session} from './data'
import Fees from './Fees'
import Family from './Family'
import {money} from './shop'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {fill,say,sayAs} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {LeadPicker,type Buyer} from './Units'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Search,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
function Line({client,workspace,denied,item:a,lead,edit,changed}:Scope & {item:Application,lead?:string,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[moving,move]=useState(false),[asking,ask]=useState(false),[joining,join]=useState(false),{on}=useLayout(),fees=on('payments')?a.fees:null,over=a.state==='refused'||a.state==='withdrawn',[,word,key,tone]=states.find(s=>s[0]===a.state)!
 const go=async(to_state:State)=>{if(await act(async()=>{await client.rpc('move_application',{workspace,application:a.id,expected:a.version,to_state}).throwOnError()}))move(false);changed()}
 const tick=async(paper:string,got:boolean)=>{await act(async()=>{await client.rpc('mark_paper',{workspace,application:a.id,expected:a.version,paper,got}).throwOnError()});changed()}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{a.student}</Body></View><Pill raw label={sayAs(word,key)} tone={tone}/></Row>
 <Body raw>{[a.course_name,a.batch_name].filter(Boolean).join(' · ')}</Body>{lead!==a.lead&&a.lead_name!==a.student&&<Muted raw>{fill('Chat is with *',a.lead_name)}</Muted>}
 {(a.parent||a.parent_phone)&&<Muted raw>{fill('Parent: *',[a.parent,a.parent_phone].filter(Boolean).join(' · '))}</Muted>}
 {!!a.partner&&<Muted raw>{fill('Also linked: *',a.partner_name??'')+(a.papers_to_partner||a.fees_to_partner?' · '+say(a.papers_to_partner&&a.fees_to_partner?'gets papers and fees':a.papers_to_partner?'gets papers and news':'gets fees'):'')}</Muted>}
 {!!problem&&<Notice>{problem}</Notice>}
 {!!a.papers.length&&<><Muted raw>{fill('Papers received: * of *',String(a.papers.filter(p=>p.got).length),String(a.papers.length))}</Muted><Row>{a.papers.map(p=><Tap raw key={p.name} label={(p.got?'✓ ':'')+p.name} hint={fill(p.got?'Not received: *':'Received: *',p.name)} selected={p.got} disabled={busy} press={()=>void tick(p.name,!p.got)}/>)}</Row></>}
 {!!fees&&fees.asked>0&&<><Muted raw>{fill('Fees: * paid of *',money(fees.paid),money(fees.asked))}</Muted>{over?fees.left>0&&<Notice tone="warn">Fees are still open. No reminders go out. Cancel them under Payments.</Notice>:fees.late&&<Notice tone="warn">A fee is overdue.</Notice>}</>}
 {joining?<Family {...{client,workspace,denied}} item={a} fees={!!fees} close={()=>join(false)} changed={changed}/>:asking&&!!fees?<Fees {...{client,workspace,denied}} item={a} fees={fees} close={()=>ask(false)} done={()=>{ask(false);changed()}}/>:moving?<Row>{states.filter(s=>s[0]!==a.state).map(([id,label,as])=><Tap raw key={id} label={sayAs(label,as)} hint={fill('Move * to *',a.student,sayAs(label,as))} disabled={busy} press={()=>void go(id)}/>)}<Tap tone="quiet" label="Keep it" disabled={busy} press={()=>move(false)}/></Row>
 :<Row><Tap label="Change step" hint={fill('Change step of *',a.student)} press={()=>move(true)}/><Tap tone="quiet" label="Edit" hint={fill('Edit application of *',a.student)} press={edit}/>{!!fees&&!over&&<Tap tone="quiet" label="Add fees" hint={fill('Add fees for *',a.student)} press={()=>ask(true)}/>}<Tap tone="quiet" label="Student and parent" hint={fill('Student and parent: *',a.student)} press={()=>join(true)}/></Row>}</Card>
}
export default function Applications({client,workspace,denied}:Session & {denied:()=>void}){
 const {text,type,search}=useTyped(),[state,pick]=useState<State|null>(null),[offset,skip]=useState(0),[editing,edit]=useState<Application|'new'|null>(null),scope={client,workspace,denied}
 const list=useLoad(async()=>applicationList.parse((await client.rpc('list_applications',{workspace,in_state:state,search,skip:offset}).throwOnError()).data),[workspace,state,search,offset].join('|')),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh applications'})
 if(editing)return <Edit {...scope} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{edit(null);list.reload()}}/>
 const all=d?Object.values(d.states).reduce((n,x)=>n+x,0):0
 return <><Row><Tap label="New application" tone="primary" press={()=>edit('new')}/></Row>
 <Search label="Search applications" placeholder="Student, parent or course" maxLength={60} value={text} onChangeText={t=>{type(t);skip(0)}}/>
 <View style={{marginHorizontal:-16}}><Chips>{[null,...states].map(s=>{const label=s?sayAs(s[1],s[2]):say('All');return <Tap raw key={s?.[0]??''} style={chipSize} label={label+(d?' '+(s?d.states[s[0]]??0:all):'')} hint={fill('Show applications: *',label)} selected={state===(s?.[0]??null)} press={()=>{pick(s?.[0]??null);skip(0)}}/>})}</Chips></View>
 {list.failed?<><Notice>Could not load applications.</Notice><Row><Tap label="Try again" hint="Load applications again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:<>
 {!d.applications.length&&(search||state?<Muted>No matches</Muted>:<Empty icon="note" title="No applications yet" help="Add a student who wants to join a course, and move them step by step."/>)}
 {d.applications.slice(0,20).map(a=><Line key={a.id+':'+a.version} {...scope} item={a} edit={()=>edit(a)} changed={list.reload}/>)}
 {(offset>0||d.applications.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.applications.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>}</>
}
// The applications of one lead, on the lead page.
export function LeadApplications({client,workspace,lead,name,role,round,denied,changed}:Scope & {lead:string,name:string,role:string,round:number,changed:()=>void}){
 const {on}=useLayout();return on('applications')&&role!=='analyst'?<OfLead key={workspace+lead} {...{client,workspace,lead,name,round,denied,changed}}/>:null
}
function OfLead({lead,name,round,changed,...scope}:Scope & {lead:string,name:string,round:number,changed:()=>void}){
 const {client,workspace}=scope,list=useLoad(async()=>z.array(application).parse((await client.rpc('lead_applications',{workspace,lead}).throwOnError()).data),[workspace,lead,round].join(' ')),[editing,edit]=useState<Application|'new'|null>(null)
 const again=()=>{list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{edit(null);again()}}/>
 return <><Card><Heading>Applications</Heading>{list.failed?<Notice>Could not load applications.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>No applications yet</Muted>}<Row><Tap label="New application" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(a=><Line key={a.id+':'+a.version} {...scope} lead={lead} item={a} edit={()=>edit(a)} changed={again}/>)}</>
}
function Edit({client,workspace,denied,start,buyer,close,done}:Scope & {start:Application|null,buyer?:Buyer,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),courses=useLoad(async()=>courseList.parse((await client.rpc('list_courses',{workspace}).throwOnError()).data),workspace)
 const [lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),[course,study]=useState(start?.course??null),[batch,join]=useState(start?.batch??null)
 const first={student:start?.student??buyer?.name??'',parent:start?.parent??'',phone:start?.parent_phone??''},[f,set]=useState(first),put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v})
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first)||course!==(start?.course??null)||batch!==(start?.batch??null))
 const phone=phoneFrom(f.phone),today=courses.data?.today??'',of=courses.data?.courses.find(c=>c.id===course)
 const save=async()=>{if(lead&&await act(async()=>{await client.rpc('save_application',{workspace,application:id.current,expected:start?.version??null,lead:lead.id,course,batch,student:f.student.trim(),parent:f.parent,parent_phone:phone}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit application':'New application'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&!start&&<><Body strong>Who is the chat with?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row>:<LeadPicker client={client} workspace={workspace} choose={l=>{choose(l);if(!f.student.trim())set({...f,student:l.name})}}/>}</>}
 {!!lead&&<><Field label="Student name" maxLength={80} editable={!busy} value={f.student} onChangeText={put('student')}/>
 <Body strong>Which course?</Body>{courses.failed?<Notice>Could not load courses.</Notice>:!courses.data?<Muted>Loading…</Muted>:!courses.data.courses.length?<Notice tone="warn">Add a course first, under Courses.</Notice>:<Row>{courses.data.courses.map(c=><Tap raw key={c.id} label={c.name} hint={fill('Course: *',c.name)} selected={course===c.id} disabled={busy} press={()=>{study(c.id);join(null)}}/>)}</Row>}
 {!!of?.batches.length&&<><Body strong>Which batch?</Body><Row><Tap label="Decide later" selected={!batch} disabled={busy} press={()=>join(null)}/>{of.batches.filter(b=>b.id===batch||!closed(b,today)).map(b=><Tap raw key={b.id} label={b.name+(b.details.seats?' · '+fill('Seats left: *',String(Math.max(0,b.details.seats-b.taken))):'')} hint={fill('Batch: *',b.name)} selected={batch===b.id} disabled={busy} press={()=>join(b.id)}/>)}</Row></>}
 <Field label="Parent name (optional)" maxLength={80} editable={!busy} value={f.parent} onChangeText={put('parent')}/>
 <Field label="Parent phone (optional)" keyboardType="phone-pad" maxLength={20} editable={!busy} value={f.phone} onChangeText={put('phone')}/>{phone===undefined&&<Notice>Write a 10-digit mobile number, or start with + and the country code.</Notice>}</>}
 <Row><Tap label="Save application" tone="primary" disabled={busy||!lead||!f.student.trim()||!course||phone===undefined} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
