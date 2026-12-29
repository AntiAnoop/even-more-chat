import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import DueLine,{DayField,dayOf as day} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {paySetup,shares} from './due'
import {useLayout} from './layout'
import {ProductPicker} from './Order'
import {priceAt,type Tier} from './trade'
import {useUnsaved} from './leave'
import {quote,quoteList,quoteStates,sumOf,type Quote} from './quote'
import {fill,say} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {money,paiseOf} from './shop'
import {LeadPicker,type Buyer} from './Units'
import {addDays,dayIn} from './visit'
import {usePackages} from './Packages'
import type {Package} from './package'
import {useVehicles} from './Vehicles'
import {nameOf,type Vehicle} from './vehicle'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export function QuoteFacts({item:q}:{item:Quote}){
 return <>{q.lines.map((l,i)=><Row between key={i}><View style={{flex:1,minWidth:0}}><Body raw>{l.name+(l.quantity>1?' × '+l.quantity:'')}</Body></View><Body raw>{money(l.quantity*l.price)}</Body></Row>)}
 {q.discount>0&&<Row between><Muted>Discount</Muted><Muted raw>{'-'+money(q.discount)}</Muted></Row>}<Row between><Body strong>Total</Body><Body strong raw>{money(q.total)}</Body></Row></>
}
function Item({client,workspace,denied,item:q,lead,edit,changed}:Scope & {item:Quote,lead?:boolean,edit:()=>void,changed:()=>void}){
 const next=useRef(requestId()),{busy,problem,act}=useAction(denied),[mode,go]=useState<''|'no'|'pay'|'bin'>(''),[why,type]=useState(''),{on}=useLayout(),[word,tone]=quoteStates[q.state],open=q.state==='draft'||q.state==='sent'
 const setup=useLoad(async()=>q.dues.length?paySetup.parse((await client.rpc('pay_setup',{workspace}).throwOnError()).data):null,workspace+q.dues.length,true)
 const run=async(fn:string,args:object)=>{await act(async()=>{await client.rpc(fn,{workspace,quote:q.id,expected:q.version,...args}).throwOnError()},{changed:'This quote just changed. Check it and try again.'});changed()}
 const decide=(decision:string,reason:string|null=null)=>void run('decide_quote',{decision,reason})
 return <><Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?q.title:q.lead_name}</Body></View><Pill label={word} tone={tone}/></Row>
 <Muted raw>{[fill('Quote *','#'+q.number),!lead&&q.title,q.place,q.n>1&&fill('Version *',String(q.n))].filter(Boolean).join(' · ')}</Muted><QuoteFacts item={q}/>
 {q.day_plan.map((d,i)=><Body raw key={i}>{fill('Day *: *',String(i+1),d)}</Body>)}{!!q.note&&<Muted raw>{q.note}</Muted>}
 {!!q.valid_until&&(q.late?<Notice tone="warn">{fill('The last date was *. Change the quote to give a new one.',day(q.valid_until))}</Notice>:open&&<Muted raw>{fill('Valid until *',day(q.valid_until))}</Muted>)}
 {q.older.map(o=><Muted raw key={o.n}>{fill('Version * was *',String(o.n),money(o.total))}</Muted>)}{!!q.reason&&<Body raw>{fill('Reason: *',q.reason)}</Body>}{!!problem&&<Notice>{problem}</Notice>}
 {mode==='no'?<><Field label="Why not? (optional)" placeholder="Too costly, chose someone else" maxLength={200} editable={!busy} value={why} onChangeText={type}/><Row><Tap label="Save as refused" tone="primary" disabled={busy} press={()=>decide('refused',why.trim()||null)}/><Tap label="Back" disabled={busy} press={()=>go('')}/></Row></>
 :mode==='bin'?<><Notice tone="warn">Delete this draft? This cannot be undone.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void run('remove_quote',{})}/><Tap label="Keep it" disabled={busy} press={()=>go('')}/></Row></>
 :mode==='pay'?<Parts item={q} busy={busy} close={()=>go('')} save={due_parts=>void run('quote_dues',{due_parts})}/>
 :on('quotes')&&<Row>{q.state==='draft'&&<Tap label="I sent it myself" disabled={busy} press={()=>decide('sent')}/>}{q.state==='sent'&&<><Tap label="Customer accepted" tone="primary" disabled={busy} press={()=>decide('accepted')}/><Tap label="Customer refused" disabled={busy} press={()=>go('no')}/></>}
 {q.state==='accepted'&&!q.order&&on('orders')&&<Tap label="Make an order" hint={fill('Make an order from quote *','#'+q.number)} tone="primary" disabled={busy} press={()=>void run('order_quote',{purchase:next.current})}/>}{q.can_ask&&<Tap label="Ask by UPI" tone="primary" disabled={busy} press={()=>go('pay')}/>}{q.state!=='accepted'&&<Tap label="Change quote" tone="quiet" hint={fill('Change quote *','#'+q.number)} disabled={busy} press={edit}/>}{!open&&!q.dues.length&&!q.order&&<Tap label="Open again" tone="quiet" disabled={busy} press={()=>decide('sent')}/>}{q.state==='draft'&&q.n===1&&<Tap label="Delete" tone="quiet" hint={fill('Delete quote *','#'+q.number)} disabled={busy} press={()=>go('bin')}/>}</Row>}
 {!!q.order&&<Body raw>{fill('Order from this quote: *','#'+q.order.number)}</Body>}{open&&!mode&&<Muted>To send it, open the chat, tap plus and choose Send a quote.</Muted>}</Card>
 {!!setup.data&&q.dues.map(d=><DueLine key={d.id+':'+d.version+':'+d.paid+':'+d.claimed} {...{client,workspace,denied,changed}} writer item={d} today={setup.data!.today} recorder={setup.data!.may_record} boss={false}/>)}</>
}
// All at once, or an advance now and the rest on a later day.
export function Parts({item:q,busy,close,save}:{item:Pick<Quote,'total'|'title'|'today'>,busy:boolean,close:()=>void,save:(parts:object[])=>void}){
 const ids=useRef([requestId(),requestId()]),[part,pick]=useState('30'),[text,type]=useState(addDays(q.today,15)),now=Number(part),rows=now===100?[q.total]:shares(q.total,[now,100-now]),fits=rows.every(r=>r>=100)
 return <View style={{gap:8}}><Choice label="How much now?" options={[['10','10%'],['25','25%'],['30','30%'],['50','50%'],['100',say('All of it')]] as const} value={part} disabled={busy} pick={pick}/>
 <Body raw>{fill('Now: *',money(rows[0]))}</Body>{rows.length>1&&<><Body raw>{fill('Later: *',money(rows[1]))}</Body><DayField label="Rest is due on" text={text} type={type} busy={busy}/></>}
 <Row><Tap label="Add these payments" tone="primary" disabled={busy||!fits||rows.length>1&&(!goodDate(text)||text<q.today)} press={()=>save(rows.map((amount,i)=>({id:ids.current[i],title:(rows.length===1?q.title:say(i?'Balance payment':'Advance payment')+' · '+q.title).slice(0,80),amount,due_on:i?text:q.today})))}/><Tap label="Back" disabled={busy} press={close}/></Row></View>
}
// goods: set while the price still follows how many they take.
type Goods={price:number,sale:number|null,tiers:Tier[]}
type Draft={name:string,quantity:string,price:string,goods?:Goods}
function Edit({client,workspace,denied,start,buyer,close,done}:Scope & {start:Quote|null,buyer?:Buyer,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),today=start?.today??dayIn('Asia/Kolkata')
 const [first]=useState({title:start?.title??'',place:start?.place??'',rows:(start?.lines.map(l=>({name:l.name,quantity:String(l.quantity),price:String(l.price/100)}))??[{name:'',quantity:'1',price:''}]) as Draft[],off:start?.discount?String(start.discount/100):'',note:start?.note??'',days:start?.day_plan.join('\n')??'',until:start?(start.late?'':start.valid_until??''):addDays(today,7)}),[f,set]=useState(first)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const {on,trade}=useLayout(),[picking,look]=useState(false),offers=usePackages(client,workspace,!start&&on('packages')),cars=useVehicles(client,workspace,!start&&on('vehicles')),pickCar=(v:Vehicle)=>set({...f,title:nameOf(v).slice(0,60),rows:v.parts.map(p=>({name:p.name,quantity:'1',price:String(p.price/100)}))})
 const take=(p:Package)=>set({...f,title:p.name,place:p.place??f.place,rows:[{name:p.name,quantity:'1',price:p.price===null?'':String(p.price/100)}],days:p.day_plan.join('\n'),note:[p.included&&'Included: '+p.included,p.excluded&&'Not included: '+p.excluded].filter(Boolean).join('\n').slice(0,300)})
 const put=(k:'title'|'place'|'off'|'note'|'days'|'until')=>(v:string)=>set({...f,[k]:v}),row=(i:number,k:'name'|'quantity'|'price')=>(v:string)=>set({...f,rows:f.rows.map((r,j)=>j!==i?r:k==='quantity'&&r.goods&&/^[1-9]\d{0,4}$/.test(v.trim())?{...r,quantity:v,price:String(priceAt(r.goods,Number(v))/100)}:{...r,[k]:v,...(k==='quantity'?{}:{goods:undefined})})})
 const lines=f.rows.map(r=>({name:r.name.trim(),quantity:/^[1-9]\d{0,4}$/.test(r.quantity.trim())?Number(r.quantity):0,price:paiseOf(r.price)})),good=lines.every(l=>l.name&&l.quantity&&l.price!=null),off=paiseOf(f.off),goods=good?sumOf(lines as {name:string,quantity:number,price:number}[]):0,total=goods-(off??0),plan=f.days.split('\n').map(d=>d.trim()).filter(Boolean),long=plan.length>14||plan.some(d=>d.length>120),until=f.until.trim()
 const ready=!!lead&&!!f.title.trim()&&good&&off!==undefined&&total>=0&&!long&&(!until||goodDate(until))
 const save=async()=>{if(lead&&await act(async()=>{await client.rpc('save_quote',{workspace,quote:id.current,expected:start?.version??null,lead:lead.id,title:f.title.trim(),quote_lines:lines,discount:off??0,note:f.note,day_plan:plan,valid_until:until||null,agreed:total,quote_place:f.place}).throwOnError()},{changed:'This quote just changed. Check it and try again.'}))done()}
 return <Card><Heading>{start?'Change quote':'New quote'}</Heading>{!!problem&&<Notice>{problem}</Notice>}{!!start&&start.state!=='draft'&&<Muted>The customer already has the old one. This becomes a new version.</Muted>}
 {!buyer&&!start&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<>{!!offers.data?.length&&<><Body strong>Start from a package</Body><Row>{offers.data.map(p=><Tap raw key={p.id} label={p.name} hint={fill('Start from package *',p.name)} disabled={busy} press={()=>take(p)}/>)}</Row><Muted>This fills the lines, days and note below. You can change everything.</Muted></>}{!!cars.data?.length&&<><Body strong>Start from a vehicle</Body><Row>{cars.data.map(v=><Tap raw key={v.id} label={nameOf(v)} hint={fill('Start from vehicle *',nameOf(v))} disabled={busy} press={()=>pickCar(v)}/>)}</Row><Muted>This fills the price in parts. You can change everything.</Muted></>}<Field label="What is it for?" placeholder="Goa trip, 4 days" maxLength={60} editable={!busy} value={f.title} onChangeText={put('title')}/><Field label="Place (optional)" maxLength={60} editable={!busy} value={f.place} onChangeText={put('place')}/>
 {f.rows.map((r,i)=><View key={i} style={{gap:8,paddingTop:8}}><Row between><Body strong raw>{fill('Line *',String(i+1))}</Body>{f.rows.length>1&&<Tap tone="quiet" label="Remove" hint={fill('Remove line *',String(i+1))} disabled={busy} press={()=>set({...f,rows:f.rows.filter((_,j)=>j!==i)})}/>}</Row>
 <Field label={fill('Name of line *',String(i+1))} placeholder="Hotel, 3 nights" maxLength={60} editable={!busy} value={r.name} onChangeText={row(i,'name')}/><View style={{flexDirection:'row',gap:8}}><View style={{flex:1}}><Field label={fill('How many in line *',String(i+1))} keyboardType="number-pad" maxLength={5} editable={!busy} value={r.quantity} onChangeText={row(i,'quantity')}/></View><View style={{flex:2}}><Field label={fill('Price of one in line *',String(i+1))} keyboardType="decimal-pad" maxLength={13} editable={!busy} value={r.price} onChangeText={row(i,'price')}/></View></View></View>)}
 {f.rows.length<15&&<Row><Tap label="Add a line" disabled={busy} press={()=>set({...f,rows:[...f.rows,{name:'',quantity:'1',price:''}]})}/>{on('products')&&!picking&&<Tap label="Add a product" disabled={busy} press={()=>look(true)}/>}</Row>}{picking&&<><ProductPicker client={client} workspace={workspace} word="Add" disabled={busy||f.rows.length>=15} choose={p=>{const quantity=p.minimum??1,goods={price:p.price,sale:p.sale,tiers:p.tiers};set({...f,title:f.title||p.name.slice(0,60),rows:[...f.rows.filter(r=>r.name.trim()||r.price.trim()),{name:p.name.slice(0,60).trim(),quantity:String(quantity),price:String(priceAt(goods,quantity)/100),goods}]});look(false)}}/><Row><Tap label="Close" hint="Close products" disabled={busy} press={()=>look(false)}/></Row></>}{f.rows.some(r=>r.goods?.tiers.length)&&<Muted>The price follows how many they take. You can change it.</Muted>}
 <Field label="Discount in rupees (optional)" keyboardType="decimal-pad" maxLength={13} editable={!busy} value={f.off} onChangeText={put('off')}/>{good&&<Body strong raw>{fill('Total: *',money(Math.max(0,total)))}</Body>}{total<0&&<Notice>The discount is more than the total.</Notice>}
 {!(trade&&!f.days)&&<Field label="Day by day (optional)" placeholder="One day on each line" multiline maxLength={1800} editable={!busy} value={f.days} onChangeText={put('days')}/>}{long&&<Notice>At most 14 days, each up to 120 letters.</Notice>}
 <Field label="Note for the customer (optional)" placeholder="What is included or not" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={put('note')}/><DayField label="Valid until (optional)" text={f.until} type={put('until')} busy={busy}/></>}
 <Row><Tap label="Save quote" tone="primary" disabled={busy||!ready} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
const tabs=[['open','Open quotes'],['accepted','Accepted quotes'],['refused','Refused quotes']] as const
export default function Quotes({client,workspace,denied}:Session & {denied:()=>void}){
 const scope={client,workspace,denied},[tab,show]=useState<typeof tabs[number][0]>('open'),[offset,skip]=useState(0),[editing,edit]=useState<Quote|'new'|null>(null)
 const list=useLoad(async()=>quoteList.parse((await client.rpc('list_quotes',{workspace,quote_tab:tab,skip:offset}).throwOnError()).data),[workspace,tab,offset].join('|')),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh quotes'})
 if(editing)return <Edit {...scope} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{edit(null);show('open');skip(0);list.reload()}}/>
 return <><Row><Tap label="New quote" tone="primary" press={()=>edit('new')}/></Row>
 <View style={{marginHorizontal:-16}}><Chips>{tabs.map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>{show(key);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load quotes.</Notice><Row><Tap label="Try again" hint="Load quotes again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.quotes.length?<Empty icon="note" title={tab==='open'?'No open quotes':'Nothing here yet'} help="Write what you offer line by line, send it in the chat, and note what the customer says."/>:d.quotes.slice(0,20).map(q=><Item key={q.id+':'+q.version+':'+q.dues.length} {...scope} item={q} edit={()=>edit(q)} changed={list.reload}/>)}
 {!!d&&(offset>0||d.quotes.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.quotes.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>
}
export const useLeadQuotes=(client:Scope['client'],workspace:string,lead:string)=>useLoad(async()=>z.array(quote).parse((await client.rpc('lead_quotes',{workspace,lead}).throwOnError()).data),workspace+lead)
// The quotes of one lead, on the lead page.
export function LeadQuotes(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('quotes')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLeadQuotes(client,workspace,lead),[editing,edit]=useState<Quote|'new'|null>(null),again=()=>{edit(null);list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={again}/>
 return <><Card><Heading>Quotes</Heading>{list.failed?<Notice>Could not load quotes.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>No quotes yet</Muted>}<Row><Tap label="New quote" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(q=><Item key={q.id+':'+q.version+':'+q.dues.length} {...scope} lead item={q} edit={()=>edit(q)} changed={again}/>)}</>
}
