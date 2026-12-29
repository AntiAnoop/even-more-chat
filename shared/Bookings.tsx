import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {booking,bookingList,bookingStates,monthDays,type Booking} from './booking'
import {DayField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {quote as quoteRow} from './quote'
import {fill,say,when} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {LeadPicker,type Buyer} from './Units'
import {addDays,dayIn} from './visit'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
const span=(a:string,b:string)=>a===b?dayOf(a):dayOf(a)+' – '+dayOf(b)
export function BookingFacts({item:b}:{item:Booking}){
 return <><Body raw>{span(b.first_day,b.last_day)}</Body>{(!!b.place||b.people!=null)&&<Muted raw>{[b.place,b.people!=null&&fill('People: *',String(b.people))].filter(Boolean).join(' · ')}</Muted>}</>
}
function Item({client,workspace,denied,item:b,lead,edit,changed}:Scope & {item:Booking,lead?:boolean,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),[sure,ask]=useState(false),[word,tone]=bookingStates[b.state],open=b.state==='hold'||b.state==='booked',begun=b.first_day<=b.today
 const move=async(booking_state:string)=>{await act(async()=>{await client.rpc('move_booking',{workspace,booking:b.id,expected:b.version,booking_state}).throwOnError()},{changed:'This booking just changed. Check it and try again.'});changed()}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?b.title:b.lead_name}</Body></View><Pill label={b.hold_over?'Hold is over':word} tone={b.hold_over?'bad':tone}/></Row><Muted raw>{[fill('Booking *','#'+b.number),!lead&&b.title,b.quote_number!=null&&fill('Quote *','#'+b.quote_number)].filter(Boolean).join(' · ')}</Muted><BookingFacts item={b}/>
 {!!b.held_until&&!b.hold_over&&<Muted raw>{fill('Held until *',when(b.held_until,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}))}</Muted>}{!!b.note&&<Muted raw>{b.note}</Muted>}{!!problem&&<Notice>{problem}</Notice>}
 {sure?<><Notice tone="warn">Cancel this booking? The date is free for others at once.</Notice><Row><Tap label="Yes, cancel it" tone="danger" disabled={busy} press={()=>void move('cancelled')}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>
 :on('bookings')&&<Row>{(b.state==='hold'||b.state==='cancelled')&&<Tap label={b.state==='hold'?'Confirm booking':'Book it again'} tone={b.state==='hold'?'primary':'quiet'} disabled={busy} press={()=>void move('booked')}/>}{b.state==='booked'&&begun&&<Tap label="It has started" tone="primary" disabled={busy} press={()=>void move('running')}/>}{(b.state==='running'||b.state==='booked'&&begun)&&<Tap label="It is finished" tone={b.state==='running'?'primary':undefined} disabled={busy} press={()=>void move('done')}/>}
 {b.state==='done'&&<Tap label="Not finished yet" tone="quiet" disabled={busy} press={()=>void move('running')}/>}{b.state==='running'&&<Tap label="Not started yet" tone="quiet" disabled={busy} press={()=>void move('booked')}/>}{open&&<Tap label="Change booking" tone="quiet" hint={fill('Change booking *','#'+b.number)} disabled={busy} press={edit}/>}{open&&<Tap label="Cancel booking" tone="quiet" hint={fill('Cancel booking *','#'+b.number)} disabled={busy} press={()=>ask(true)}/>}</Row>}</Card>
}
function Edit({client,workspace,denied,start,day,buyer,close,done}:Scope & {start:Booking|null,day?:string,buyer?:Buyer,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),id=useRef(start?.id??requestId()),[lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),today=start?.today??dayIn('Asia/Kolkata')
 const [first]=useState({title:start?.title??'',place:start?.place??'',from:start?.first_day??day??addDays(today,7),to:start?.last_day??day??addDays(today,7),people:start?.people?String(start.people):'',quote:start?.quote??null as string|null,hold:start&&start.state!=='hold'?'':'24',note:start?.note??''}),[f,set]=useState(first)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const quotes=useLoad(async()=>lead&&on('quotes')?z.array(quoteRow).parse((await client.rpc('lead_quotes',{workspace,lead:lead.id}).throwOnError()).data):[],workspace+lead?.id+on('quotes')),usable=quotes.data?.filter(q=>q.state!=='refused'),picked=usable?.find(q=>q.id===f.quote)
 const put=(k:'title'|'place'|'from'|'to'|'people'|'note')=>(v:string)=>set({...f,[k]:v}),from=f.from.trim(),to=f.to.trim(),dates=goodDate(from)&&goodDate(to),fits=dates&&to>=from&&to<=addDays(from,60),count=f.people.trim(),people=!count?null:/^[1-9]\d{0,4}$/.test(count)?Number(count):0,early=!f.hold&&!!picked&&picked.state!=='accepted'
 const save=async()=>{if(lead&&await act(async()=>{await client.rpc('save_booking',{workspace,booking:id.current,expected:start?.version??null,lead:lead.id,title:f.title.trim(),booking_place:f.place,first_day:from,last_day:to,people_count:people,for_quote:f.quote,hold_hours:f.hold?Number(f.hold):null,note:f.note}).throwOnError()},{changed:'This booking just changed. Check it and try again.'}))done()}
 return <Card><Heading>{start?'Change booking':'New booking'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&!start&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>{choose(null);set({...f,quote:null})}}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<>{!!usable?.length&&<><Body strong>From a quote (optional)</Body><Row>{usable.map(q=><Tap raw key={q.id} label={'#'+q.number+' '+q.title} hint={fill('Use quote *','#'+q.number)} selected={f.quote===q.id} disabled={busy} press={()=>set(f.quote===q.id?{...f,quote:null}:{...f,quote:q.id,title:q.title,place:q.place??f.place,to:goodDate(from)&&q.day_plan.length?addDays(from,q.day_plan.length-1):f.to})}/>)}</Row></>}
 <Field label="Name of the booking" placeholder="Goa trip or Sharma wedding" maxLength={60} editable={!busy} value={f.title} onChangeText={put('title')}/><Field label="Place (optional)" maxLength={60} editable={!busy} value={f.place} onChangeText={put('place')}/>
 <DayField label="First day" text={f.from} type={v=>set({...f,from:v,to:f.to===f.from?v:f.to})} busy={busy}/><DayField label="Last day" text={f.to} type={put('to')} busy={busy}/>{dates&&!fits&&<Notice>The last day must be on or after the first, at most 61 days in all.</Notice>}
 <Field label="How many people (optional)" keyboardType="number-pad" maxLength={5} editable={!busy} value={f.people} onChangeText={put('people')}/>
 <Choice label="Confirm or only hold?" options={[['',say('Confirm now')],['2',say('Hold 2 hours')],['24',say('Hold 1 day')],['72',say('Hold 3 days')],['168',say('Hold 7 days')]] as const} value={f.hold} disabled={busy} pick={hold=>set({...f,hold})}/>{early?<Notice>The customer has not accepted this quote yet. You can hold the date.</Notice>:<Muted>A hold ends by itself, and the date is free again.</Muted>}
 <Field label="Note for your team (optional)" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={put('note')}/></>}
 <Row><Tap label="Save booking" tone="primary" disabled={busy||!lead||!f.title.trim()||!fits||people===0||early} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
function Dates({client,workspace,denied,role,round,start}:Scope & {role:string,round:number,start:(day:string)=>void}){
 const [month,go]=useState(()=>dayIn('Asia/Kolkata').slice(0,7)+'-01'),{busy,problem,act}=useAction(denied),list=useLoad(async()=>monthDays.parse((await client.rpc('booking_days',{workspace,month_of:month}).throwOnError()).data),[workspace,month,round].join('|')),d=list.data,most=d?.per_day??null
 const step=(n:number)=>go(addDays(n>0?addDays(month,31):addDays(month,-1),0).slice(0,7)+'-01'),set=async(n:string)=>{await act(async()=>{await client.rpc('set_day_limit',{workspace,per_day:n?Number(n):null}).throwOnError()});list.reload()}
 const lead=new Date(month+'T00:00:00Z').getUTCDay(),cells=d?[...Array.from({length:lead},()=>null),...d.days]:[],weeks=Array.from({length:Math.ceil(cells.length/7)},(_,i)=>[...cells.slice(i*7,i*7+7),...Array(7).fill(null)].slice(0,7) as typeof cells)
 return <Card><Row between><Tap label="Earlier" hint="Earlier month" press={()=>step(-1)}/><Body strong raw>{when(month+'T00:00:00Z',{timeZone:'UTC',month:'long',year:'numeric'})}</Body><Tap label="Later" hint="Later month" press={()=>step(1)}/></Row>{!!problem&&<Notice>{problem}</Notice>}
 {list.failed?<><Notice>Could not load bookings.</Notice><Row><Tap label="Try again" hint="Load bookings again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:<View style={{gap:4}}>
 <View style={{flexDirection:'row',gap:4}}>{[0,1,2,3,4,5,6].map(n=><View key={n} style={{flex:1,alignItems:'center'}}><Muted raw>{when(addDays('2026-01-04',n)+'T00:00:00Z',{timeZone:'UTC',weekday:'narrow'})}</Muted></View>)}</View>
 {weeks.map((week,i)=><View key={i} style={{flexDirection:'row',gap:4}}>{week.map((c,j)=>{if(!c)return <View key={j} style={{flex:1}}/>
  const used=c.booked+c.held,full=most!=null&&used>=most,past=c.day<d.today,word=full?c.booked>=most!?'Full':'On hold':used?fill('* taken',String(used)):'Free day'
  return <Tap key={c.day} raw style={{flex:1,minHeight:52,paddingHorizontal:0,borderRadius:12}} label={Number(c.day.slice(-2))+'\n'+(used?full&&c.booked>=most!?'●':full?'◐':String(used):' ')} hint={dayOf(c.day)+': '+say(word)} selected={used>0} disabled={busy||past||full} press={()=>start(c.day)}/>})}</View>)}
 </View>}<Muted>● full, ◐ on hold, a number shows how many are taken. Tap a free day to book it.</Muted>
 {!!d&&(role==='owner'||role==='manager')&&<Choice label="Bookings allowed on one day" options={[['',say('No limit')],...['1','2','3','4','5','10'].concat(most&&![1,2,3,4,5,10].includes(most)?[String(most)]:[]).map(n=>[n,n] as const)]} value={most===null?'':String(most)} disabled={busy} pick={n=>void set(n)}/>}</Card>
}
const tabs=[['coming','Coming bookings'],['held','Held dates'],['now','Going on now'],['past','Past bookings']] as const
export default function Bookings({client,workspace,role,denied}:Session & {denied:()=>void}){
 const scope={client,workspace,denied},[tab,show]=useState<typeof tabs[number][0]>('coming'),[grid,see]=useState(false),[round,again]=useState(0),[offset,skip]=useState(0),[editing,edit]=useState<Booking|{day?:string}|null>(null)
 const list=useLoad(async()=>bookingList.parse((await client.rpc('list_bookings',{workspace,booking_tab:tab,skip:offset}).throwOnError()).data),[workspace,tab,offset].join('|')),d=list.data
 useBar({refresh:()=>{list.reload();again(n=>n+1)},refreshLabel:'Refresh bookings'})
 if(editing)return <Edit {...scope} start={'id' in editing?editing:null} day={'day' in editing?editing.day:undefined} close={()=>edit(null)} done={()=>{edit(null);skip(0);list.reload()}}/>
 return <><Row><Tap label="New booking" tone="primary" press={()=>edit({})}/><Tap label={grid?'Show list':'Show dates'} press={()=>{see(!grid);list.reload()}}/></Row>
 {grid?<Dates {...scope} role={role} round={round} start={day=>edit({day})}/>:<><View style={{marginHorizontal:-16}}><Chips>{tabs.map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>{show(key);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load bookings.</Notice><Row><Tap label="Try again" hint="Load bookings again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.bookings.length?<Empty icon="calendar" title={tab==='coming'?'No coming bookings':'Nothing here yet'} help="Hold a date while the customer thinks, and confirm it when they say yes."/>:d.bookings.slice(0,20).map(b=><Item key={b.id+':'+b.version} {...scope} item={b} edit={()=>edit(b)} changed={list.reload}/>)}
 {!!d&&(offset>0||d.bookings.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.bookings.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>}</>
}
export const useLeadBookings=(client:Scope['client'],workspace:string,lead:string)=>useLoad(async()=>z.array(booking).parse((await client.rpc('lead_bookings',{workspace,lead}).throwOnError()).data),workspace+lead)
// The bookings of one lead, on the lead page.
export function LeadBookings(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('bookings')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLeadBookings(client,workspace,lead),[editing,edit]=useState<Booking|'new'|null>(null),again=()=>{edit(null);list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={again}/>
 return <><Card><Heading>Trips and events</Heading>{list.failed?<Notice>Could not load bookings.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>No bookings yet</Muted>}<Row><Tap label="New booking" hint="New trip or event booking" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(b=><Item key={b.id+':'+b.version} {...scope} lead item={b} edit={()=>edit(b)} changed={again}/>)}</>
}
