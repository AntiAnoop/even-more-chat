import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import DineIn from './DineIn'
import {DayField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {windowWord} from './job'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {fill,say} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {freeTables,tableBooking,tableKind,tableList,tablesFor,tableStates,type TableBooking,type TableKind} from './table'
import {LeadPicker,type Buyer} from './Units'
import {clockOf,minutesOf} from './vehicle'
import {addDays,dayIn} from './visit'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
const whole=(text:string,most:number)=>/^\d{1,3}$/.test(text.trim())&&Number(text)>0&&Number(text)<=most?Number(text):null
export function TableFacts({item:b}:{item:TableBooking}){
 return <><Body raw>{dayOf(b.day)+' · '+windowWord(b.from_time,b.till_time)}</Body><Body raw>{fill('Guests: *',String(b.guests))+' · '+b.title+(b.count>1?' × '+b.count:'')}</Body></>
}
function Item({client,workspace,denied,item:b,lead,edit,changed}:Scope & {item:TableBooking,lead?:boolean,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),[sure,ask]=useState(false),[word,tone]=tableStates[b.state],open=b.state==='planned',due=b.day<=b.today,n=String(b.number)
 const move=async(table_state:string)=>{await act(async()=>{await client.rpc('move_table_booking',{workspace,table_booking:b.id,expected:b.version,table_state}).throwOnError()},{changed:'This booking just changed. Check it and try again.'});changed()}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?b.title:b.lead_name}</Body></View><Pill label={word} tone={tone}/></Row><Muted raw>{'#'+n}</Muted><TableFacts item={b}/>{!!b.phone&&!lead&&<Body raw>{b.phone}</Body>}{!!b.note&&<Muted raw>{b.note}</Muted>}
 {open&&b.day<b.today&&<Notice tone="warn">This day has passed. Write what happened.</Notice>}{!!problem&&<Notice>{problem}</Notice>}
 {sure?<><Notice tone="warn">Cancel this table?</Notice><Row><Tap label="Yes, cancel it" tone="danger" disabled={busy} press={()=>void move('cancelled')}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>
 :on('tables')&&<Row>{open&&due&&<><Tap label="Guests are here" hint={fill('Guests are here: #*',n)} tone="primary" disabled={busy} press={()=>void move('seated')}/><Tap label="Guests did not come" disabled={busy} press={()=>void move('missed')}/></>}{b.state==='seated'&&<Tap label="Table is free again" hint={fill('Table is free again: #*',n)} tone="primary" disabled={busy} press={()=>void move('done')}/>}
 {open?<><Tap label="Change booking" tone="quiet" hint={fill('Change booking #*',n)} disabled={busy} press={edit}/><Tap label="Cancel" tone="quiet" hint={fill('Cancel #*',n)} disabled={busy} press={()=>ask(true)}/></>:<Tap label="Undo" tone="quiet" hint={fill('Undo for #*',n)} disabled={busy} press={()=>void move('planned')}/>}</Row>}</Card>
}
function Edit({client,workspace,denied,start,buyer,close,done}:Scope & {start:TableBooking|null,buyer?:Buyer,close:()=>void,done:(day:string)=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),today=start?.today??dayIn('Asia/Kolkata')
 const [first]=useState({guests:String(start?.guests??2),day:start?.day??today,length:String(start?minutesOf(start.till_time)-minutesOf(start.from_time):90),from:start?.from_time??'',kind:start?.kind??'',note:start?.note??''}),[f,set]=useState(first)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const day=f.day.trim(),good=goodDate(day),length=Number(f.length),guests=whole(f.guests,500),at=f.from?minutesOf(f.from):0,till=f.from?clockOf(at+length):''
 const starts=Array.from({length:31},(_,i)=>480+i*30);if(f.from&&!starts.includes(at))starts.push(at);starts.sort((a,b)=>a-b)
 const late=at+length>1410,ask=good&&!!f.from&&!late
 const list=useLoad(async()=>ask?freeTables.parse((await client.rpc('free_tables',{workspace,table_day:day,from_time:f.from,till_time:till,table_booking:start?.id??null}).throwOnError()).data):[],[workspace,day,f.from,till,ask].join('|'),true)
 const need=(seats:number)=>guests?tablesFor(guests,seats):0,fits=(k:{seats:number,free:number})=>!!guests&&need(k.seats)<=Math.min(20,k.free),picked=list.data?.find(k=>k.id===f.kind),ready=!!lead&&ask&&!list.loading&&!!picked&&fits(picked)
 const save=async()=>{if(!lead||!picked)return;if(await act(async()=>{await client.rpc('save_table_booking',{workspace,table_booking:id.current,expected:start?.version??null,lead:lead.id,table_kind:picked.id,table_count:need(picked.seats),party:guests,table_day:day,from_time:f.from,till_time:till,note:f.note}).throwOnError()},{changed:'This booking just changed. Check it and try again.'}))done(day);else list.reload()}
 return <Card><Heading>{start?'Change booking':'Book a table'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&!start&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<><Field label="How many guests?" keyboardType="number-pad" maxLength={3} editable={!busy} value={f.guests} onChangeText={guests=>set({...f,guests})}/>{!guests&&<Muted>Write a number from 1 to 500.</Muted>}
 <Row><Tap label="Today" selected={day===today} disabled={busy} press={()=>set({...f,day:today})}/><Tap label="Tomorrow" selected={day===addDays(today,1)} disabled={busy} press={()=>set({...f,day:addDays(today,1)})}/></Row><DayField label="Which day?" text={f.day} type={day=>set({...f,day})} busy={busy}/>
 <Choice label="How long?" options={[...new Set(['60','90','120','180',f.length])].map(n=>[n,fill('* minutes long',n)] as const)} value={f.length} disabled={busy} pick={length=>set({...f,length})}/>
 <Choice label="Start time" options={[...f.from?[]:[['',say('Choose one')] as const],...starts.map(n=>{const t=clockOf(n);return [t,windowWord(t,t).split(' – ')[0]] as const})]} value={f.from} disabled={busy} pick={from=>set({...f,from})}/>{!!f.from&&late&&<Muted>A booking must end by 11:30 pm.</Muted>}
 {ask&&<><Body strong>Which table?</Body>{list.failed?<><Notice>Could not load free tables.</Notice><Row><Tap label="Try again" hint="Load free tables again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>No tables yet. An owner or manager adds them in Table bookings.</Muted>:<View style={{gap:8}}>{list.data.map(k=><View key={k.id} style={{gap:2}}><Row><Tap raw label={k.name+(need(k.seats)>1?' × '+need(k.seats):'')} hint={fill('Choose table *',k.name)} selected={f.kind===k.id} disabled={busy||!fits(k)} press={()=>set({...f,kind:k.id})}/></Row><Muted raw>{fill('Seats: *',String(k.seats))+' · '+fill('Free at this time: *',String(k.free))}</Muted></View>)}</View>}
 {!!picked&&!list.loading&&!fits(picked)&&<Notice>This table is not free at this time. Choose another table or time.</Notice>}</>}
 <Field label="Note for your team (optional)" placeholder="Birthday, high chair" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={note=>set({...f,note})}/></>}
 <Row><Tap label="Save booking" tone="primary" disabled={busy||!ready} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
function Kinds({client,workspace,denied}:Scope){
 const list=useLoad(async()=>z.array(tableKind).parse((await client.rpc('list_table_kinds',{workspace}).throwOnError()).data),workspace),[open,go]=useState<TableKind|'new'|null>(null)
 if(open)return <Kind {...{client,workspace,denied}} start={open==='new'?null:open} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 return <Card><Heading>Your tables</Heading><Muted>Add each size once, with how many you have. The app never books more than that.</Muted>{list.failed?<Notice>Could not load your tables.</Notice>:!list.data?<Muted>Loading…</Muted>:list.data.map(k=><Row between key={k.id}><View style={{flex:1,minWidth:0}}><Body strong raw>{k.name}</Body><Muted raw>{fill('Seats: *',String(k.seats))+' · '+fill('Tables: *',String(k.total))}</Muted></View><Tap tone="quiet" label="Edit" hint={fill('Edit table *',k.name)} press={()=>go(k)}/></Row>)}<Row><Tap label="Add a table size" press={()=>go('new')}/></Row></Card>
}
function Kind({client,workspace,denied,start,close,done}:Scope & {start:TableKind|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[name,call]=useState(start?.name??''),[seats,sit]=useState(String(start?.seats??4)),[total,count]=useState(String(start?.total??1)),[sure,ask]=useState(false),s=whole(seats,100),n=whole(total,200)
 useUnsaved(name!==(start?.name??'')||seats!==String(start?.seats??4)||total!==String(start?.total??1))
 const save=async()=>{if(await act(async()=>{await client.rpc('save_table_kind',{workspace,table_kind:id.current,expected:start?.version??null,kind_name:name.trim(),kind_seats:s,kind_total:n}).throwOnError()},{same:'You already have a table with this name.'}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_table_kind',{workspace,table_kind:start.id,expected:start.version}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit table size':'New table size'}</Heading>{!!problem&&<Notice>{problem}</Notice>}<Field label="Name of this table" placeholder="Family table" maxLength={40} editable={!busy} value={name} onChangeText={call}/><Field label="Seats at one table" keyboardType="number-pad" maxLength={3} editable={!busy} value={seats} onChangeText={sit}/><Field label="How many of these tables" keyboardType="number-pad" maxLength={3} editable={!busy} value={total} onChangeText={count}/>
 <Row><Tap label="Save table" tone="primary" disabled={busy||!name.trim()||!s||!n} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&(sure?<><Notice tone="warn">Delete this table size? Old bookings keep its name.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete table size" disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
const tabs=[['today','On today'],['coming','Coming days'],['past','Past bookings']] as const
export default function Tables(props:Session & {denied:()=>void}){
 const [orders,show]=useState(false);return orders?<DineIn {...props} back={()=>show(false)}/>:<Bookings {...props} orders={()=>show(true)}/>
}
function Bookings({client,workspace,role,denied,orders}:Session & {denied:()=>void,orders:()=>void}){
 const scope={client,workspace,denied},boss=role==='owner'||role==='manager',[tab,show]=useState<typeof tabs[number][0]>('today'),[offset,skip]=useState(0),[editing,edit]=useState<TableBooking|'new'|null>(null),[setup,sort]=useState(false)
 const list=useLoad(async()=>tableList.parse((await client.rpc('list_table_bookings',{workspace,table_tab:tab,skip:offset}).throwOnError()).data),[workspace,tab,offset].join('|')),d=list.data
 useBar(setup?{title:'Your tables',back:()=>sort(false),backLabel:'Back to Table bookings'}:{refresh:list.reload,refreshLabel:'Refresh table bookings'})
 if(setup)return <Kinds {...scope}/>
 if(editing)return <Edit {...scope} start={editing==='new'?null:editing} close={()=>edit(null)} done={day=>{const now=dayIn('Asia/Kolkata');edit(null);show(day<now?'past':day===now?'today':'coming');skip(0);list.reload()}}/>
 return <><Row><Tap label="Book a table" tone="primary" press={()=>edit('new')}/><Tap label="Table orders" press={orders}/>{boss&&<Tap label="Your tables" press={()=>sort(true)}/>}</Row>
 <View style={{marginHorizontal:-16}}><Chips>{tabs.map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>{show(key);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load table bookings.</Notice><Row><Tap label="Try again" hint="Load table bookings again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.bookings.length?<Empty icon="clock" title={tab==='today'?'No tables booked today':'Nothing here yet'} help={boss?'First add your tables. Then choose the guests, the day and a free table.':'Choose the guests, the day and a free table.'}/>:d.bookings.slice(0,20).map(x=><Item key={x.id+':'+x.version} {...scope} item={x} edit={()=>edit(x)} changed={list.reload}/>)}
 {!!d&&(offset>0||d.bookings.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.bookings.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>
}
export const useLeadTables=(client:Scope['client'],workspace:string,lead:string)=>useLoad(async()=>z.array(tableBooking).parse((await client.rpc('lead_tables',{workspace,lead}).throwOnError()).data),workspace+lead)
// The table bookings of one lead, on the lead page.
export function LeadTables(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('tables')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLeadTables(client,workspace,lead),[editing,edit]=useState<TableBooking|'new'|null>(null),again=()=>{edit(null);list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={again}/>
 return <><Card><Heading>Table bookings</Heading>{list.failed?<Notice>Could not load table bookings.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>Nothing planned yet</Muted>}<Row><Tap label="Book a table" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(x=><Item key={x.id+':'+x.version} {...scope} lead item={x} edit={()=>edit(x)} changed={again}/>)}</>
}
