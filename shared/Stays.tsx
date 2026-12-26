import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import DueLine,{DayField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {paySetup} from './due'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {Parts} from './Quotes'
import Rooms from './Rooms'
import {fill,say} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {money} from './shop'
import {freeRooms,stay,stayList,stayStates,type Stay} from './stay'
import {LeadPicker,type Buyer} from './Units'
import {addDays,dayIn} from './visit'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export function StayFacts({item:s}:{item:Stay}){
 return <><Body raw>{dayOf(s.arrives)+' → '+dayOf(s.leaves)}</Body><Muted raw>{[fill('Nights: *',String(s.nights)),fill('Rooms: *',String(s.count)),fill('Guests: *',String(s.guests))].join(' · ')}</Muted><Body strong raw>{money(s.total)}</Body></>
}
function Item({client,workspace,denied,item:s,lead,edit,changed}:Scope & {item:Stay,lead?:boolean,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),[mode,go]=useState<''|'pay'|'stop'>(''),[word,tone]=stayStates[s.state],open=s.state==='hold'||s.state==='booked'
 const setup=useLoad(async()=>s.dues.length?paySetup.parse((await client.rpc('pay_setup',{workspace}).throwOnError()).data):null,workspace+s.dues.length,true)
 const run=async(fn:string,args:object)=>{await act(async()=>{await client.rpc(fn,{workspace,stay:s.id,expected:s.version,...args}).throwOnError()},{changed:'This booking just changed. Check it and try again.'});changed()},move=(stay_state:string)=>void run('move_stay',{stay_state})
 return <><Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?s.title:s.lead_name}</Body></View><Pill label={s.hold_over?'Hold is over':word} tone={s.hold_over?'bad':tone}/></Row><Muted raw>{[fill('Stay *','#'+s.number),!lead&&s.title].filter(Boolean).join(' · ')}</Muted><StayFacts item={s}/>
 {!!s.held_until&&!s.hold_over&&<Muted raw>{fill('Held until *',new Date(s.held_until).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}))}</Muted>}{!!s.note&&<Muted raw>{s.note}</Muted>}{!!problem&&<Notice>{problem}</Notice>}
 {mode==='stop'?<><Notice tone="warn">Cancel this booking? The room is free for others at once.</Notice><Row><Tap label="Yes, cancel it" tone="danger" disabled={busy} press={()=>move('cancelled')}/><Tap label="Keep it" disabled={busy} press={()=>go('')}/></Row></>
 :mode==='pay'?<Parts item={s} busy={busy} close={()=>go('')} save={due_parts=>void run('stay_dues',{due_parts})}/>
 :on('rooms')&&<Row>{(s.state==='hold'||s.state==='cancelled')&&<Tap label={s.state==='hold'?'Book it':'Book it again'} tone={s.state==='hold'?'primary':'quiet'} disabled={busy} press={()=>move('booked')}/>}{s.state==='booked'&&s.arrives<=s.today&&<Tap label="Guest arrived" tone="primary" disabled={busy} press={()=>move('arrived')}/>}{s.state==='arrived'&&<Tap label="Guest has left" tone="primary" disabled={busy} press={()=>move('left')}/>}
 {s.can_ask&&<Tap label="Ask by UPI" disabled={busy} press={()=>go('pay')}/>}{open&&<Tap label="Change booking" tone="quiet" hint={fill('Change stay *','#'+s.number)} disabled={busy} press={edit}/>}{open&&<Tap label="Cancel booking" tone="quiet" hint={fill('Cancel stay *','#'+s.number)} disabled={busy} press={()=>go('stop')}/>}</Row>}</Card>
 {!!setup.data&&s.dues.map(d=><DueLine key={d.id+':'+d.version+':'+d.paid+':'+d.claimed} {...{client,workspace,denied,changed}} writer item={d} today={setup.data!.today} recorder={setup.data!.may_record} boss={false}/>)}</>
}
function Edit({client,workspace,denied,start,buyer,close,done}:Scope & {start:Stay|null,buyer?:Buyer,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),today=start?.today??dayIn('Asia/Kolkata')
 const [first]=useState({from:start?.arrives??today,to:start?.leaves??addDays(today,1),room:start?.room??'',count:String(start?.count??1),guests:String(start?.guests??2),hold:start?.state==='hold'?'24':'',note:start?.note??''}),[f,set]=useState(first)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const put=(k:'from'|'to'|'count'|'guests'|'note')=>(v:string)=>set({...f,[k]:v}),from=f.from.trim(),to=f.to.trim(),days=goodDate(from)&&goodDate(to)&&to>from&&to<=addDays(from,60),whole=(t:string,most:number)=>/^[1-9]\d{0,2}$/.test(t.trim())&&Number(t)<=most?Number(t):0,count=whole(f.count,50),guests=whole(f.guests,500)
 const list=useLoad(async()=>days?freeRooms.parse((await client.rpc('free_rooms',{workspace,arrives:from,leaves:to,stay:start?.id??null}).throwOnError()).data):[],[workspace,from,to,days].join('|'),true),room=list.data?.find(r=>r.id===f.room),short=!!room&&room.free<count,crowd=!!room&&!!count&&guests>room.guests*count,total=room?room.price*count:0
 const save=async()=>{if(lead&&room&&await act(async()=>{await client.rpc('save_stay',{workspace,stay:id.current,expected:start?.version??null,lead:lead.id,room:room.id,arrives:from,leaves:to,room_count:count,guest_count:guests,hold_hours:f.hold?Number(f.hold):null,agreed:total,note:f.note}).throwOnError()},{changed:'A price or booking just changed. Check it and try again.'}))done();else list.reload()}
 return <Card><Heading>{start?'Change booking':'New room booking'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&!start&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<><DayField label="Arrives on" text={f.from} type={put('from')} busy={busy}/><DayField label="Leaves on" text={f.to} type={put('to')} busy={busy}/>{goodDate(from)&&goodDate(to)&&!days&&<Notice>Leaving must be after arriving, at most 60 nights.</Notice>}
 <View style={{flexDirection:'row',gap:8}}><View style={{flex:1}}><Field label="Rooms needed" keyboardType="number-pad" maxLength={2} editable={!busy} value={f.count} onChangeText={put('count')}/></View><View style={{flex:1}}><Field label="Number of guests" keyboardType="number-pad" maxLength={3} editable={!busy} value={f.guests} onChangeText={put('guests')}/></View></View>
 {days&&<><Body strong>Which room?</Body>{list.failed?<><Notice>Could not load rooms.</Notice><Row><Tap label="Try again" hint="Load rooms again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>There are no rooms yet. An owner or manager adds them in Rooms and prices.</Muted>:list.data.map(r=><Row between key={r.id}><View style={{flex:1,minWidth:0}}><Body raw>{r.name}</Body><Muted raw>{fill('Free: * · one room *',String(r.free),money(r.price))}</Muted></View><Tap label={f.room===r.id?'Chosen':'Choose'} hint={fill('Choose room *',r.name)} selected={f.room===r.id} disabled={busy||r.free<1} press={()=>set({...f,room:r.id})}/></Row>)}</>}
 {short&&<Notice>There are not enough free rooms of this kind on these nights.</Notice>}{crowd&&<Notice>Too many guests for these rooms. Add a room.</Notice>}{!!room&&!!count&&<Body strong raw>{fill('Total: *',money(total))}</Body>}
 <Choice label="Book now or only hold?" options={[['',say('Book now')],['2',say('Hold 2 hours')],['24',say('Hold 1 day')],['48',say('Hold 2 days')]] as const} value={f.hold} disabled={busy} pick={hold=>set({...f,hold})}/><Muted>A hold ends by itself, and the room is free again.</Muted><Field label="Note for your team (optional)" placeholder="Late arrival, extra bed" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={put('note')}/></>}
 <Row><Tap label="Save booking" tone="primary" disabled={busy||!lead||!room||!count||!guests||short||crowd} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
const tabs=[['today','Arriving today'],['coming','Coming guests'],['here','Guests here now'],['past','Past stays']] as const
export default function Stays({client,workspace,role,denied}:Session & {denied:()=>void}){
 const scope={client,workspace,denied},[tab,show]=useState<typeof tabs[number][0]>('today'),[kinds,see]=useState(false),[round,again]=useState(0),[offset,skip]=useState(0),[editing,edit]=useState<Stay|'new'|null>(null)
 const list=useLoad(async()=>stayList.parse((await client.rpc('list_stays',{workspace,stay_tab:tab,skip:offset}).throwOnError()).data),[workspace,tab,offset].join('|')),d=list.data
 useBar({refresh:()=>{list.reload();again(n=>n+1)},refreshLabel:'Refresh rooms'})
 if(editing)return <Edit {...scope} start={editing==='new'?null:editing} close={()=>edit(null)} done={()=>{edit(null);skip(0);list.reload()}}/>
 if(kinds)return <><Row><Tap label="Back to bookings" press={()=>{see(false);list.reload()}}/></Row><Rooms key={round} {...scope} role={role}/></>
 return <><Row><Tap label="New booking" tone="primary" press={()=>edit('new')}/><Tap label="Rooms and prices" press={()=>see(true)}/></Row>
 <View style={{marginHorizontal:-16}}><Chips>{tabs.map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>{show(key);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load bookings.</Notice><Row><Tap label="Try again" hint="Load bookings again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.stays.length?<Empty icon="home" title={tab==='today'?'Nobody arrives today':'Nothing here yet'} help="Choose the days, and the app shows which rooms are free and what they cost."/>:d.stays.slice(0,20).map(s=><Item key={s.id+':'+s.version+':'+s.dues.length} {...scope} item={s} edit={()=>edit(s)} changed={list.reload}/>)}
 {!!d&&(offset>0||d.stays.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.stays.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>
}
export const useLeadStays=(client:Scope['client'],workspace:string,lead:string)=>useLoad(async()=>z.array(stay).parse((await client.rpc('lead_stays',{workspace,lead}).throwOnError()).data),workspace+lead)
// The stays of one lead, on the lead page.
export function LeadStays(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('rooms')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLeadStays(client,workspace,lead),[editing,edit]=useState<Stay|'new'|null>(null),again=()=>{edit(null);list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={again}/>
 return <><Card><Heading>Room bookings</Heading>{list.failed?<Notice>Could not load bookings.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>No bookings yet</Muted>}<Row><Tap label="New booking" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(s=><Item key={s.id+':'+s.version+':'+s.dues.length} {...scope} lead item={s} edit={()=>edit(s)} changed={again}/>)}</>
}
