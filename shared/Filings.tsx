import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {attemptStates,filing,filingList,filingStates,namesOf,type Attempt,type Filing} from './filing'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {planList} from './membership'
import {fill,say} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {money,paiseOf} from './shop'
import {LeadPicker,type Buyer} from './Units'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Search,Tap,color} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
const usePlans=(client:Scope['client'],workspace:string)=>useLoad(async()=>planList.parse((await client.rpc('list_plans',{workspace}).throwOnError()).data),workspace,true)
const firmOf=(t:{company:string,plan:string|null})=>[t.company,t.plan].filter(Boolean).join(' · ')
export function FilingFacts({item:f}:{item:Filing}){
 const missing=f.papers.filter(p=>!p.got).length
 return <><Body raw>{[f.purpose,f.amount!==null&&money(f.amount)].filter(Boolean).join(' · ')}</Body>{!!f.papers.length&&<Muted raw>{missing?fill('Papers missing: *',String(missing)):say('All papers are here')}</Muted>}</>
}
function Item({client,workspace,denied,item:f,lead,edit,changed}:Scope & {item:Filing,lead?:boolean,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),[open,look]=useState<Attempt|'new'|null>(null),[sure,ask]=useState(false),[word,tone]=filingStates[f.state],live=f.state==='open'&&on('filings'),n=String(f.number)
 const run=async(fn:string,args:object)=>{const done=await act(async()=>{await client.rpc(fn,{workspace,filing:f.id,expected:f.version,...args}).throwOnError()},{changed:'This application just changed. Check it and try again.'});changed();return done}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?f.purpose:f.lead_name}</Body></View><Pill label={word} tone={tone}/></Row><Muted raw>{'#'+n}</Muted><FilingFacts item={f}/>{!!f.phone&&!lead&&<Body raw>{f.phone}</Body>}{!!f.note&&<Muted raw>{f.note}</Muted>}{!!problem&&<Notice>{problem}</Notice>}
 {!!f.papers.length&&<><Body strong>Papers seen</Body><Row>{f.papers.map(p=><Tap raw key={p.name} label={(p.got?'✓ ':'')+p.name} hint={fill(p.got?'Not seen after all: *':'Seen: *',p.name)} selected={p.got} disabled={busy||!live} press={()=>void run('tick_filing',{paper:p.name,got:!p.got})}/>)}</Row></>}
 {!!f.tries.length&&<Body strong>At the companies</Body>}{f.tries.map(t=><View key={t.id} style={{gap:4,borderTopWidth:1,borderColor:color.line,paddingTop:10}}><Row between><View style={{flex:1,minWidth:0}}><Body raw>{firmOf(t)}</Body></View><Pill label={attemptStates[t.state][0]} tone={attemptStates[t.state][1]}/></Row><Muted raw>{[t.reference&&fill('Their number: *',t.reference),dayOf(t.day)].filter(Boolean).join(' · ')}</Muted>{live&&<Row><Tap tone="quiet" label="Change status" hint={fill('Change status at *',t.company)} disabled={busy} press={()=>look(t)}/></Row>}</View>)}
 {!!open&&<AtCompany key={open==='new'?'new':open.id} {...{client,workspace,busy}} start={open==='new'?null:open} close={()=>look(null)} save={async v=>{if(await run('save_try',v))look(null)}}/>}
 {sure?<><Notice tone="warn">Close this application without a result?</Notice><Row><Tap label="Yes, close it" tone="danger" disabled={busy} press={()=>void run('move_filing',{filing_state:'closed'})}/><Tap label="Keep it open" disabled={busy} press={()=>ask(false)}/></Row></>
 :live?!open&&<Row>{f.tries.length<10&&<Tap label="Add a company" hint={fill('Add a company to #*',n)} disabled={busy} press={()=>look('new')}/>}{f.tries.some(t=>t.state==='approved')&&<Tap label="Work is complete" hint={fill('Work is complete: #*',n)} tone="primary" disabled={busy} press={()=>void run('move_filing',{filing_state:'done'})}/>}<Tap label="Change" tone="quiet" hint={fill('Change application #*',n)} disabled={busy} press={edit}/><Tap label="Close without result" tone="quiet" disabled={busy} press={()=>ask(true)}/></Row>
 :on('filings')&&<Row><Tap label="Open again" tone="quiet" hint={fill('Open #* again',n)} disabled={busy} press={()=>void run('move_filing',{filing_state:'open'})}/></Row>}</Card>
}
function AtCompany({client,workspace,busy,start,close,save}:Pick<Session,'client'|'workspace'> & {busy:boolean,start:Attempt|null,close:()=>void,save:(v:Record<string,unknown>)=>Promise<void>}){
 const id=useRef(start?.id??requestId()),plans=usePlans(client,workspace),[first]=useState({company:start?.company??'',plan:start?.plan??'',state:(start?.state??'ready') as Attempt['state'],reference:start?.reference??''}),[f,set]=useState(first),send=(try_state:string)=>void save({company_try:id.current,filing_company:f.company.trim(),plan_name:f.plan.trim()||null,try_state,reference:f.reference.trim()||null})
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 return <View style={{gap:10}}><Body strong>{start?'Status at this company':'New company'}</Body>
 {!start&&!!plans.data?.some(p=>p.company)&&<Row>{plans.data.filter(p=>p.company).slice(0,12).map(p=><Tap raw key={p.id} label={firmOf({company:p.company!,plan:p.name})} hint={fill('Send to *',firmOf({company:p.company!,plan:p.name}))} selected={f.company===p.company&&f.plan===p.name} disabled={busy} press={()=>set({...f,company:p.company!,plan:p.name})}/>)}</Row>}
 <Field label="Name of the company" placeholder="Bank or insurer" maxLength={60} editable={!busy} value={f.company} onChangeText={company=>set({...f,company})}/><Field label="Their plan (optional)" maxLength={60} editable={!busy} value={f.plan} onChangeText={plan=>set({...f,plan})}/>
 <Choice label="Status there" options={(Object.keys(attemptStates) as Attempt['state'][]).map(k=>[k,say(attemptStates[k][0])] as const)} value={f.state} disabled={busy} pick={state=>set({...f,state:state as Attempt['state']})}/>
 <Field label="Their application number (optional)" maxLength={40} editable={!busy} value={f.reference} onChangeText={reference=>set({...f,reference})}/><Muted>Only the number the company gave. Never an Aadhaar, PAN or account number.</Muted>
 <Row><Tap label="Save status" tone="primary" disabled={busy||!f.company.trim()} press={()=>send(f.state)}/><Tap label="Close" disabled={busy} press={close}/>{!!start&&<Tap label="Take out" tone="quiet" hint={fill('Take out *',start.company)} disabled={busy} press={()=>send('remove')}/>}</Row></View>
}
function Edit({client,workspace,denied,start,buyer,close,done}:Scope & {start:Filing|null,buyer?:Buyer,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),plans=usePlans(client,workspace)
 const [first]=useState({purpose:start?.purpose??'',amount:start?.amount?String(start.amount/100):'',papers:start?.papers.map(p=>p.name).join('\n')??'',note:start?.note??''}),[f,set]=useState(first),put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v}),names=namesOf(f.papers),amount=paiseOf(f.amount)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const good=names.length<=20&&names.every(n=>n.length<=60),money_ok=amount!==undefined&&amount!==0
 const save=async()=>{if(lead&&await act(async()=>{await client.rpc('save_filing',{workspace,filing:id.current,expected:start?.version??null,lead:lead.id,purpose:f.purpose.trim(),filing_amount:amount,needs:names,note:f.note}).throwOnError()},{changed:'This application just changed. Check it and try again.'}))done()}
 return <Card><Heading>{start?'Change application':'New application'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&!start&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<><Field label="What is it for?" placeholder="Home loan, health cover" maxLength={80} editable={!busy} value={f.purpose} onChangeText={put('purpose')}/><Field label="Amount in rupees (optional)" keyboardType="decimal-pad" maxLength={17} editable={!busy} value={f.amount} onChangeText={put('amount')}/>{!money_ok&&<Muted>Enter an amount in rupees, for example 1299 or 1299.50.</Muted>}
 {!!plans.data?.some(p=>p.papers?.length)&&<><Body strong>Copy the papers of a plan</Body><Row>{plans.data.filter(p=>p.papers?.length).slice(0,12).map(p=><Tap raw key={p.id} label={p.name} hint={fill('Copy papers of *',p.name)} disabled={busy} press={()=>set({...f,papers:namesOf([...names,...p.papers!].join('\n')).join('\n')})}/>)}</Row></>}
 <Field label="Papers needed, one on each line" placeholder="Salary slips" multiline maxLength={1300} editable={!busy} value={f.papers} onChangeText={put('papers')} style={{minHeight:110,textAlignVertical:'top'}}/>{!good&&<Notice>Up to 20 papers, each up to 60 letters.</Notice>}<Muted>You only tick a paper when you have seen it. No document is kept here.</Muted>
 <Field label="Note for your team (optional)" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={put('note')}/></>}
 <Row><Tap label="Save application" tone="primary" disabled={busy||!lead||!f.purpose.trim()||!good||!money_ok} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
const tabs=[['papers','Getting papers'],['sent','At the company'],['approved','Has an approval'],['closed','Finished']] as const
export default function Filings({client,workspace,denied}:Session & {denied:()=>void}){
 const scope={client,workspace,denied},[tab,show]=useState<typeof tabs[number][0]>('papers'),[offset,skip]=useState(0),[text,type]=useState(''),[editing,edit]=useState<Filing|'new'|null>(null)
 const list=useLoad(async()=>filingList.parse((await client.rpc('list_filings',{workspace,filing_tab:tab,search:text,skip:offset}).throwOnError()).data),[workspace,tab,offset,text].join('|')),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh company applications'})
 if(editing)return <Edit {...scope} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{if(editing==='new'){show('papers');skip(0)}edit(null);list.reload()}}/>
 return <><Row><Tap label="New application" tone="primary" press={()=>edit('new')}/></Row><Card style={{padding:6,borderRadius:26}}><Search label="Search applications" placeholder="Name, phone or company" maxLength={60} value={text} onChangeText={v=>{type(v);skip(0)}}/></Card>
 <View style={{marginHorizontal:-16}}><Chips>{tabs.map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>{show(key);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load applications.</Notice><Row><Tap label="Try again" hint="Load applications again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.filings.length?<Empty icon="note" title={text?'No matches':'Nothing here yet'} help={text?undefined:'Write what the customer needs, tick the papers, and follow the answer of each company.'}/>:d.filings.slice(0,20).map(x=><Item key={x.id+':'+x.version} {...scope} item={x} edit={()=>edit(x)} changed={list.reload}/>)}
 {!!d&&(offset>0||d.filings.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.filings.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>
}
export const useLeadFilings=(client:Scope['client'],workspace:string,lead:string)=>useLoad(async()=>z.array(filing).parse((await client.rpc('lead_filings',{workspace,lead}).throwOnError()).data),workspace+lead)
// The company applications of one lead, on the lead page.
export function LeadFilings(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('filings')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLeadFilings(client,workspace,lead),[editing,edit]=useState<Filing|'new'|null>(null),again=()=>{edit(null);list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={again}/>
 return <><Card><Heading>Company applications</Heading>{list.failed?<Notice>Could not load applications.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>Nothing here yet</Muted>}<Row><Tap label="New application" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(x=><Item key={x.id+':'+x.version} {...scope} lead item={x} edit={()=>edit(x)} changed={again}/>)}</>
}
