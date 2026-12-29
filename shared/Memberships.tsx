import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import Classes from './Classes'
import DueLine,{DayField,dayOf as day} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {namesOf} from './filing'
import {paySetup} from './due'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {lengthsOf,pass,passList,passStates,planList,type Pass,type Plan} from './membership'
import {fill,say} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {money,paiseOf} from './shop'
import {LeadPicker,type Buyer} from './Units'
import {dayIn} from './visit'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

// An agent sells policies. Everything works the same, only the words differ.
const policy:Record<string,string>={'New membership':'New policy','Renew membership':'Renew policy','Start membership':'Save policy','Cancel membership':'Cancel policy','Memberships':'Policies and renewals','No memberships yet':'No policies yet','Cancel this membership? Its unpaid request is cancelled too.':'Cancel this policy? Its unpaid request is cancelled too.','Add your plans first, then start a membership for a customer.':'Add your plans first, then write down the policy of a customer.','Add a plan first, under Memberships.':'Add a plan first, under Policies and renewals.','For example a gym plan for 3 months, with its price.':'For example a health cover for 12 months, with its company.'}
function useWords(){const {finance}=useLayout();return (text:string)=>finance?policy[text]??text:text}
type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
const lasts=(months:number)=>months===1?say('1 month'):fill('* months',String(months)),plansOf=({client,workspace}:Scope)=>async()=>planList.parse((await client.rpc('list_plans',{workspace}).throwOnError()).data)
function Line({client,workspace,denied,item:p,lead,changed}:Scope & {item:Pass,lead?:boolean,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[mode,go]=useState<''|'renew'|'cancel'>(''),id=useRef(requestId()),{on}=useLayout(),w=useWords(),[word,tone]=passStates[p.state],running=p.state!=='cancelled'
 const setup=useLoad(async()=>p.due?paySetup.parse((await client.rpc('pay_setup',{workspace}).throwOnError()).data):null,workspace+!!p.due,true)
 const send=async(fn:string,args:object)=>{await act(async()=>{await client.rpc(fn,{workspace,pass:p.id,expected:p.version,...args}).throwOnError()},{changed:'This membership just changed. Check it and try again.'});id.current=requestId();changed()}
 if(mode==='renew')return <Start {...{client,workspace,denied}} buyer={{id:p.lead,name:p.lead_name}} after={p} close={()=>go('')} done={()=>{go('');changed()}}/>
 return <><Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?p.plan:p.lead_name}</Body></View><Pill label={word} tone={tone}/></Row>
 <Body raw>{[!lead&&p.plan,p.company,money(p.price)].filter(Boolean).join(' · ')}</Body><Muted raw>{fill('* to *',day(p.starts_on),day(p.ends_on))}</Muted>{!!p.number&&<Muted raw>{fill('Policy: *',p.number)}</Muted>}
 {p.state==='ending'&&!p.renewed&&<Body raw>{p.days_left===0?say('Today is the last day'):fill('Days left: *',String(p.days_left))}</Body>}{p.renewed&&<Muted>Already renewed</Muted>}
 {!!problem&&<Notice>{problem}</Notice>}{!running&&!!p.due&&p.due.paid>0&&<Notice tone="warn">This membership was cancelled, but money is recorded. Send it back if you need to.</Notice>}
 {running&&(mode==='cancel'?<><Notice tone="warn">{w('Cancel this membership? Its unpaid request is cancelled too.')}</Notice><Row><Tap label="Yes, cancel it" tone="danger" disabled={busy} press={()=>void send('cancel_pass',{})}/><Tap label="Keep it" disabled={busy} press={()=>go('')}/></Row></>
 :<Row>{!p.renewed&&on('memberships')&&<Tap tone={p.state==='ending'||p.state==='ended'?'primary':undefined} label="Renew" hint={fill('Renew * for *',p.plan,p.lead_name)} disabled={busy} press={()=>go('renew')}/>}{p.can_ask&&<Tap label="Ask by UPI" hint={fill('Ask * to pay for *',p.lead_name,p.plan)} disabled={busy} press={()=>void send('pass_due',{entry:id.current})}/>}{!p.renewed&&<Tap tone="quiet" label={w('Cancel membership')} disabled={busy} press={()=>go('cancel')}/>}</Row>)}</Card>
 {!!p.due&&setup.data&&<><DueLine key={p.due.id+':'+p.due.version+':'+p.due.paid+':'+p.due.claimed} {...{client,workspace,denied,changed}} writer item={p.due} today={setup.data.today} recorder={setup.data.may_record} boss={false}/>
 {p.due.paid<p.due.amount&&<Muted>To send the QR code, open the chat, tap plus and choose the payment.</Muted>}</>}</>
}
function Start({after,buyer,close,done,...scope}:Scope & {after?:Pass,buyer?:Buyer,close:()=>void,done:()=>void}){
 const {client,workspace,denied}=scope,{finance}=useLayout(),w=useWords(),[cost,charge]=useState(after?String(after.price/100):''),[number,mark]=useState(''),{busy,problem,act}=useAction(denied),id=useRef(requestId()),plans=useLoad(plansOf(scope),workspace),today=dayIn('Asia/Kolkata')
 const [lead,choose]=useState<Buyer|null>(buyer??null),[picked,pick]=useState(after?.plan_id??''),[text,type]=useState(today),plan=plans.data?.find(p=>p.id===picked),price=paiseOf(cost)
 useUnsaved(!!lead&&!buyer||text!==today||!!number)
 const save=async()=>{if(lead&&plan&&await act(async()=>{await client.rpc('start_pass',{workspace,pass:id.current,lead:lead.id,plan_id:plan.id,after_pass:after?.id??null,begins:text,...(finance?{sold_price:price??plan.price,policy_number:number.trim()||null}:{})}).throwOnError()}))done()}
 return <Card><Heading>{w(after?'Renew membership':'New membership')}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<><Body strong>Which plan?</Body>{plans.failed?<Notice>Could not load plans.</Notice>:!plans.data?<Muted>Loading…</Muted>:!plans.data.length?<Notice tone="warn">{w('Add a plan first, under Memberships.')}</Notice>:<Row>{plans.data.map(p=><Tap raw key={p.id} label={[p.company,p.name,money(p.price)].filter(Boolean).join(' · ')} hint={fill('Plan: *',p.name)} selected={picked===p.id} disabled={busy} press={()=>{pick(p.id);if(finance)charge(String(p.price/100))}}/>)}</Row>}
 {after&&after.days_left>=0?<Muted raw>{fill('Starts the day after *, so no day is lost.',day(after.ends_on))}</Muted>:<DayField label="Starts on" text={text} type={type} busy={busy}/>}
 {finance&&!!plan&&<><Field label="Premium in rupees" keyboardType="decimal-pad" maxLength={15} editable={!busy} value={cost} onChangeText={charge}/>{price===undefined&&<Notice>Write the fee as a number, like 45000.</Notice>}<Field label="Policy number (optional)" maxLength={40} editable={!busy} value={number} onChangeText={mark}/></>}</>}
 <Row><Tap label={after?'Renew':w('Start membership')} tone="primary" disabled={busy||!lead||!plan||!goodDate(text)||finance&&price===undefined} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
const tabs=[['ending','Ending in 30 days'],['running','Running now'],['ended','Ended, not renewed'],['plans','Plans'],['classes','Classes']] as const
export default function Memberships({client,workspace,role,denied}:Session & {denied:()=>void}){
 const w=useWords(),scope={client,workspace,denied},[tab,show]=useState<typeof tabs[number][0]>('ending'),[adding,add]=useState(false),{finance}=useLayout(),shown=tab==='plans'||tab==='classes'?'ending':tab
 const list=useLoad(async()=>passList.parse((await client.rpc('list_passes',{workspace,pass_tab:shown}).throwOnError()).data),workspace+shown),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh memberships'})
 if(adding)return <Start {...scope} close={()=>add(false)} done={()=>{add(false);show('running');list.reload()}}/>
 return <><Row><Tap label={w('New membership')} tone="primary" press={()=>add(true)}/></Row>
 <View style={{marginHorizontal:-16}}><Chips>{tabs.filter(([key])=>!finance||key!=='classes').map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d&&key!=='plans'&&key!=='classes'?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>show(key)}/>)}</Chips></View>
 {tab==='classes'?<Classes {...scope} boss={role==='owner'||role==='manager'}/>:tab==='plans'?<Plans {...scope} boss={role==='owner'||role==='manager'}/>:list.failed?<><Notice>Could not load memberships.</Notice><Row><Tap label="Try again" hint="Load memberships again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:
 !d.passes.length?<Empty icon="person" title={tab==='ending'?'Nothing ends in the next 30 days':tab==='running'?w('No memberships yet'):'Nobody to win back'} help={w('Add your plans first, then start a membership for a customer.')}/>:d.passes.map(p=><Line key={p.id+':'+p.version+':'+p.due?.version} {...scope} item={p} changed={list.reload}/>)}</>
}
function Plans({boss,...scope}:Scope & {boss:boolean}){
 const w=useWords(),list=useLoad(plansOf(scope),scope.workspace),[open,go]=useState<{plan:Plan|null}|null>(null)
 if(list.failed)return <><Notice>Could not load plans.</Notice><Row><Tap label="Try again" hint="Load plans again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 if(open)return <EditPlan {...scope} start={open.plan} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 return <>{boss&&<Row><Tap label="New plan" press={()=>go({plan:null})}/></Row>}{!list.data.length?<Empty icon="tag" title="No plans yet" help={w('For example a gym plan for 3 months, with its price.')}/>:list.data.map(p=><Card key={p.id}><Body strong raw>{p.name}</Body><Body raw>{[p.company,money(p.price),lasts(p.months)].filter(Boolean).join(' · ')}</Body>{!!p.about&&<Muted raw>{p.about}</Muted>}{!!p.papers?.length&&<Muted raw>{p.papers.join(' · ')}</Muted>}{boss&&<Row><Tap label="Edit" hint={fill('Edit plan *',p.name)} press={()=>go({plan:p})}/></Row>}</Card>)}</>
}
function EditPlan({client,workspace,denied,start,close,done}:Scope & {start:Plan|null,close:()=>void,done:()=>void}){
 const {finance}=useLayout(),{busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),first={name:start?.name??'',price:start?String(start.price/100):'',months:String(start?.months??(finance?12:1)),about:start?.about??'',company:start?.company??'',papers:start?.papers?.join('\n')??''},[f,set]=useState(first),[sure,ask]=useState(false),put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v}),price=paiseOf(f.price)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const save=async()=>{if(await act(async()=>{await client.rpc('save_plan',{workspace,plan_id:id.current,expected:start?.version??null,called:f.name.trim(),price,months:Number(f.months),about:f.about,...(finance?{extras:{company:f.company.trim()||null,papers:namesOf(f.papers)}}:{})}).throwOnError()}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_plan',{workspace,plan_id:start.id,expected:start.version}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit plan':'New plan'}</Heading>{!!problem&&<Notice>{problem}</Notice>}<Field label="Plan name" placeholder="For example Gym 3 months" maxLength={60} editable={!busy} value={f.name} onChangeText={put('name')}/>
 <Field label="Price in rupees" keyboardType="decimal-pad" maxLength={15} editable={!busy} value={f.price} onChangeText={put('price')}/>{price===undefined&&<Notice>Write the fee as a number, like 45000.</Notice>}
 <Choice label="How long does it last?" options={[...new Set([...lengthsOf,Number(first.months)])].sort((a,b)=>a-b).map(n=>[String(n),lasts(n)] as const)} value={f.months} disabled={busy} pick={put('months')}/><Field label="What it includes (optional)" multiline maxLength={400} editable={!busy} value={f.about} onChangeText={put('about')}/>
 {finance&&<><Field label="Company (optional)" placeholder="Bank or insurer" maxLength={60} editable={!busy} value={f.company} onChangeText={put('company')}/><Field label="Papers a customer must show, one on each line" placeholder="Salary slips" multiline maxLength={1300} editable={!busy} value={f.papers} onChangeText={put('papers')} style={{minHeight:96,textAlignVertical:'top'}}/></>}
 {!!start&&<Muted>Memberships already sold keep their price and last day.</Muted>}<Row><Tap label="Save plan" tone="primary" disabled={busy||!f.name.trim()||price==null} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&(sure?<><Notice tone="warn">Delete this plan? Memberships already sold stay.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete plan" disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
// The memberships of one lead, on the lead page.
export function LeadPasses(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('memberships')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLoad(async()=>z.array(pass).parse((await client.rpc('lead_passes',{workspace,lead}).throwOnError()).data),workspace+lead),[adding,add]=useState(false),again=()=>{add(false);list.reload();changed()},w=useWords()
 if(adding)return <Start {...scope} buyer={{id:lead,name}} close={()=>add(false)} done={again}/>
 return <><Card><Heading>{w('Memberships')}</Heading>{list.failed?<Notice>Could not load memberships.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>{w('No memberships yet')}</Muted>}<Row><Tap label={w('New membership')} press={()=>add(true)}/></Row></Card>
 {(list.data??[]).map(p=><Line key={p.id+':'+p.version+':'+p.due?.version} {...scope} lead item={p} changed={again}/>)}</>
}
