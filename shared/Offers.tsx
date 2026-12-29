import React,{useRef,useState} from 'react'
import {DayField,dayOf} from './DueLine'
import GiftCards from './GiftCards'
import Rewards from './Rewards'
import {useBar} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {useUnsaved} from './leave'
import {couponText} from './coupon'
import {offerList,offerStates,type Offer} from './offer'
import {fill} from './say'
import {money,paiseOf,typed,wholeOf} from './shop'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Switch,Tap} from './ui'
import {addDays} from './visit'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export default function Offers({client,workspace,role,denied}:Session & {denied:()=>void}){
 const list=useLoad(async()=>offerList.parse((await client.rpc('list_offers',{workspace}).throwOnError()).data),workspace),[editing,edit]=useState<Offer|'new'|null>(null)
 useBar({refresh:list.reload,refreshLabel:'Refresh offers'})
 if(list.failed)return <><Notice>Could not load offers.</Notice><Row><Tap label="Try again" hint="Load offers again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 const {today,offers,projects}=list.data,boss=role==='owner'||role==='manager'
 if(editing)return <Edit {...{client,workspace,denied,today,projects}} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{edit(null);list.reload()}}/>
 return <>{boss&&<Row><Tap label="New offer" tone="primary" press={()=>edit('new')}/></Row>}
 {!offers.length?<Empty icon="tag" title="No offers yet" help="Add a festival or launch offer. Your team can send it in a chat until its last date."/>:offers.map(o=><One key={o.id+':'+o.version+':'+o.state} {...{client,workspace,denied,boss}} offer={o} edit={()=>edit(o)} changed={list.reload}/>)}<Rewards {...{client,workspace,boss,denied}}/><GiftCards {...{client,workspace,boss,denied}}/></>
}
function One({client,workspace,denied,boss,offer:o,edit,changed}:Scope & {boss:boolean,offer:Offer,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[sure,ask]=useState(false),[word,tone]=offerStates[o.state],gone=o.state==='over'||o.state==='stopped'
 const stop=async()=>{if(await act(async()=>{await client.rpc('stop_offer',{workspace,offer:o.id,expected:o.version}).throwOnError()}))changed()}
 return <Card><Row between><Body strong raw>{o.title}</Body><Pill label={word} tone={tone}/></Row>{!!o.details&&<Body raw>{o.details}</Body>}{!!o.project_name&&<Muted raw>{o.project_name}</Muted>}
 {!!o.coupon&&<><Body raw>{couponText(o.coupon)}</Body><Muted raw>{(o.coupon.uses?fill('Used * of * times',String(o.coupon.used),String(o.coupon.uses)):fill('Used * times',String(o.coupon.used)))+(o.coupon.given?' · '+fill('* given in discounts',money(o.coupon.given)):'')}</Muted></>}
 <Muted raw>{o.state==='soon'?fill('From * to *',dayOf(o.starts_on),dayOf(o.ends_on)):fill('Last date: *',dayOf(o.ends_on))}</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {boss&&(sure?<><Notice tone="warn">{gone?'Remove this offer from the list?':'Stop this offer now? Nobody can send it any more. Customers who already have it keep the message.'}</Notice><Row><Tap label={gone?'Yes, remove it':'Yes, stop it'} tone="danger" disabled={busy} press={()=>void stop()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>
 :<Row><Tap label={gone?'Use again':'Edit'} hint={(gone?'Use again ':'Edit offer ')+o.title} press={edit}/><Tap tone="quiet" label={gone?'Remove':'Stop offer'} hint={(gone?'Remove offer ':'Stop offer ')+o.title} press={()=>ask(true)}/></Row>)}</Card>
}
function Edit({client,workspace,denied,today,projects,start,close,done}:Scope & {today:string,projects:{id:string,name:string}[],start:Offer|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),old=!!start&&start.ends_on<today
 const [title,name]=useState(start?.title??''),[details,tell]=useState(start?.details??''),[from,begin]=useState(!start||old?today:start.starts_on),[to,end]=useState(start?start.ends_on:addDays(today,7)),[project,choose]=useState<string|null>(start?.project??null)
 const c=start?.coupon,[on,put]=useState(!!c),[code,call]=useState(c?.code??''),[part,share]=useState(c?.amount==null),[size,cut]=useState(c?c.percent!==null?String(c.percent):typed(c.amount):''),[most,cap]=useState(typed(c?.most??null)),[minimum,floor]=useState(typed(c?.minimum||null)),[uses,limit]=useState(c?.uses?.toString()??''),[once,single]=useState(c?.once??true)
 const short=code.trim().toUpperCase(),off=part?wholeOf(size,100):paiseOf(size),top=part?paiseOf(most):null,least=paiseOf(minimum),times=wholeOf(uses,1000000),fine=(n:number|null|undefined,low:number)=>n===null||n!==undefined&&n>=low&&n<=1e9
 const goodCode=/^[A-Z0-9]{3,20}$/.test(short),goodOff=!!off&&fine(off,part?1:100),couponOk=!on||goodCode&&goodOff&&fine(top,100)&&fine(least,0)&&fine(times,1)
 const now=JSON.stringify([title,details,on,code,part,size,most,minimum,uses,once]),first=useRef(now).current;useUnsaved(now!==first)
 const dates=goodDate(from)&&goodDate(to),past=dates&&to<today,wrong=dates&&from>to
 const save=async()=>{if(await act(async()=>{await client.rpc('save_offer',{workspace,offer:id.current,expected:start?.version??null,title:title.trim(),details:details.trim(),starts_on:from,ends_on:to,project,coupon:on?{code:short,percent:part?off:null,amount:part?null:off,most:top,minimum:least??0,uses:times,once}:null}).throwOnError()},{same:'Another offer already has this code. Use a different one.'}))done()}
 return <Card><Heading>{start?'Edit offer':'New offer'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <Field label="Offer name" placeholder="For example Diwali offer" maxLength={80} editable={!busy} value={title} onChangeText={name}/>
 <Field label="What the customer gets" multiline maxLength={600} editable={!busy} value={details} onChangeText={tell}/>
 <DayField label="First day" text={from} type={begin} busy={busy}/><DayField label="Last day" text={to} type={end} busy={busy}/>
 {past?<Notice>The last day is already over.</Notice>:wrong&&<Notice>The last day must come after the first day.</Notice>}
 {!!projects.length&&<><Body strong>For which project?</Body><Row><Tap label="All projects" selected={!project} disabled={busy} press={()=>choose(null)}/>{projects.slice(0,30).map(p=><Tap raw key={p.id} label={p.name} selected={project===p.id} disabled={busy} press={()=>choose(p.id)}/>)}</Row></>}
 <Switch label="Coupon code" help="Your team puts it on an order, and the discount is worked out." on={on} set={put} disabled={busy}/>
 {on&&<><Field label="Code" placeholder="DIWALI10" autoCapitalize="characters" maxLength={20} editable={!busy} value={code} onChangeText={call}/>{!!short&&!goodCode&&<Notice>Use 3 to 20 English letters and numbers, without spaces.</Notice>}
 <Row><Tap label="Percent off" selected={part} disabled={busy} press={()=>{share(true);cut('')}}/><Tap label="Rupees off" selected={!part} disabled={busy} press={()=>{share(false);cut('')}}/></Row>
 <Field label={part?'How many percent':'How many rupees'} keyboardType="decimal-pad" maxLength={12} editable={!busy} value={size} onChangeText={cut}/>{!!size.trim()&&!goodOff&&<Notice>{part?'Write a whole number from 1 to 100.':'Write an amount of at least ₹1.'}</Notice>}
 {part&&<Field label="Highest discount (optional)" placeholder="₹500" keyboardType="decimal-pad" maxLength={12} editable={!busy} value={most} onChangeText={cap}/>}
 <Field label="Smallest order (optional)" placeholder="₹999" keyboardType="decimal-pad" maxLength={12} editable={!busy} value={minimum} onChangeText={floor}/><Field label="How many orders may use it (optional)" keyboardType="numeric" maxLength={9} editable={!busy} value={uses} onChangeText={limit}/>
 {!(fine(top,100)&&fine(least,0)&&fine(times,1))&&<Notice>Check the numbers of the code. Leave a box empty for no limit.</Notice>}
 <Switch label="Once for each customer" on={once} set={single} disabled={busy}/></>}
 <Row><Tap label="Save offer" tone="primary" disabled={busy||!couponOk||!title.trim()||!dates||past||wrong} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
