import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {DayField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {windowWord} from './job'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {fill,say} from './say'
import {Chips,chipSize,useBar} from './Shell'
import {LeadPicker,type Buyer} from './Units'
import {clockOf,drive,driveList,driveStates,freeAt,minutesOf,nameOf,taken,type Drive} from './vehicle'
import {useVehicles} from './Vehicles'
import {addDays,dayIn,visitHosts} from './visit'
import {hostWord} from './VisitTime'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export const driveKind=(d:Drive)=>say(d.kind==='drive'?'For a test drive':'For a service')
export function DriveFacts({item:d}:{item:Drive}){
 return <><Body raw>{dayOf(d.day)+' · '+windowWord(d.from_time,d.till_time)}</Body>{!!d.address&&<Body raw>{fill(!d.pickup?'Address: *':d.kind==='drive'?'Bring the car to: *':'Pick up and bring back: *',d.address)}</Body>}</>
}
function Item({client,workspace,denied,item:d,lead,edit,changed}:Scope & {item:Drive,lead?:boolean,edit:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),[sure,ask]=useState(false),[word,tone]=driveStates[d.state],open=d.state==='planned',due=d.day<=d.today
 const move=async(drive_state:string)=>{await act(async()=>{await client.rpc('move_drive',{workspace,drive:d.id,expected:d.version,drive_state}).throwOnError()},{changed:'This time just changed. Check it and try again.'});changed()}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{lead?d.title:d.lead_name}</Body></View><Pill label={word} tone={tone}/></Row><Muted raw>{['#'+d.number,!lead&&d.title,driveKind(d)].filter(Boolean).join(' · ')}</Muted><DriveFacts item={d}/>{!!d.phone&&!lead&&<Body raw>{d.phone}</Body>}
 <Body raw>{d.worker_name?fill('With: *',hostWord(d.worker_name,d.mine)):say('Nobody chosen yet')}</Body>{!!d.note&&<Muted raw>{d.note}</Muted>}{open&&d.day<d.today&&<Notice tone="warn">This day has passed. Write what happened.</Notice>}{open&&!d.worker_ok&&<Notice>This person can no longer see this lead. Choose another.</Notice>}{!!problem&&<Notice>{problem}</Notice>}
 {sure?<><Notice tone="warn">Cancel this time?</Notice><Row><Tap label="Yes, cancel it" tone="danger" disabled={busy} press={()=>void move('cancelled')}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>
 :on('drives')&&<Row>{open&&due&&<><Tap label={d.kind==='drive'?'Drive done':'Service is done'} hint={fill(d.kind==='drive'?'Drive done: #*':'Service is done: #*',String(d.number))} tone="primary" disabled={busy} press={()=>void move('done')}/><Tap label="Customer did not come" disabled={busy} press={()=>void move('missed')}/></>}
 {open?<><Tap label="Change time" tone="quiet" hint={fill('Change time of #*',String(d.number))} disabled={busy} press={edit}/><Tap label="Cancel" tone="quiet" hint={fill('Cancel #*',String(d.number))} disabled={busy} press={()=>ask(true)}/></>:<Tap label="Plan it again" tone="quiet" disabled={busy} press={()=>void move('planned')}/>}</Row>}</Card>
}
function Edit({client,workspace,denied,start,buyer,close,done}:Scope & {start:Drive|null,buyer?:Buyer,close:()=>void,done:(day:string)=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[lead,choose]=useState<Buyer|null>(buyer??(start?{id:start.lead,name:start.lead_name}:null)),today=start?.today??dayIn('Asia/Kolkata')
 const [first]=useState({kind:(start?.kind??'drive') as Drive['kind'],car:start?.vehicle??'',name:start?.kind==='service'?start.title:'',worker:start?.worker??'',day:start?.day??today,from:start?.from_time??'',length:String(start?minutesOf(start.till_time)-minutesOf(start.from_time):60),pickup:start?.pickup??false,address:start?.address??'',note:start?.note??''}),[f,set]=useState(first)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const cars=useVehicles(client,workspace),day=f.day.trim(),good=goodDate(day),driving=f.kind==='drive',car=cars.data?.find(v=>v.id===f.car),length=Number(f.length)
 const team=useLoad(async()=>lead?visitHosts.parse((await client.rpc('visit_hosts',{workspace,lead:lead.id}).throwOnError()).data):[],workspace+lead?.id),hosts=team.data??[],gone=!!f.worker&&!!team.data&&!hosts.some(h=>h.id===f.worker)
 const busyAt=useLoad(async()=>good?taken.parse((await client.rpc('drive_times',{workspace,vehicle:driving&&f.car?f.car:null,drive_day:day,drive:start?.id??null}).throwOnError()).data):[],[workspace,day,driving?f.car:'',good].join('|'),true)
 const starts=Array.from({length:23},(_,i)=>540+i*30);if(f.from&&!starts.includes(minutesOf(f.from)))starts.push(minutesOf(f.from))
 const free=(at:number)=>!!busyAt.data&&freeAt(at,length,busyAt.data,driving?car?.test_cars??0:null,f.worker),fits=!!f.from&&free(minutesOf(f.from)),ready=!!lead&&good&&fits&&!gone&&(driving?!!car:!!f.name.trim())&&(!f.pickup||!!f.address.trim())
 const put=(k:'name'|'day'|'address'|'note')=>(v:string)=>set({...f,[k]:v})
 const save=async()=>{if(lead&&await act(async()=>{await client.rpc('save_drive',{workspace,drive:id.current,expected:start?.version??null,lead:lead.id,drive_kind:f.kind,vehicle:driving?f.car:null,car_name:driving?null:f.name.trim(),worker:f.worker||null,drive_day:day,from_time:f.from,till_time:clockOf(minutesOf(f.from)+length),pickup:f.pickup,address:f.pickup?f.address:null,note:f.note}).throwOnError()},{changed:'This time just changed. Check it and try again.'}))done(day);else busyAt.reload()}
 return <Card><Heading>{start?'Change time':'New time'}</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {!buyer&&!start&&<><Body strong>Who is it for?</Body>{lead?<Row between><Body raw>{lead.name||say('Another lead')}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>{choose(null);set({...f,worker:''})}}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}</>}
 {!!lead&&<><Row><Tap label="For a test drive" selected={driving} disabled={busy} press={()=>set({...f,kind:'drive',pickup:false})}/><Tap label="For a service" selected={!driving} disabled={busy} press={()=>set({...f,kind:'service',pickup:false})}/></Row>
 {driving?<><Body strong>Which vehicle?</Body>{cars.failed?<><Notice>Could not load vehicles.</Notice><Row><Tap label="Try again" hint="Load vehicles again" press={cars.reload}/></Row></>:!cars.data?<Muted>Loading…</Muted>:!cars.data.some(v=>v.test_cars)?<Muted>No vehicle has a car for test drives. An owner or manager sets it in Vehicles.</Muted>:<Row>{cars.data.filter(v=>v.test_cars||v.id===f.car).map(v=><Tap raw key={v.id} label={nameOf(v)} hint={fill('Drive the *',nameOf(v))} selected={f.car===v.id} disabled={busy} press={()=>set({...f,car:v.id})}/>)}</Row>}</>
 :<Field label="Which vehicle comes in?" placeholder="Model and number plate" maxLength={90} editable={!busy} value={f.name} onChangeText={put('name')}/>}
 <Row><Tap label="Today" selected={day===today} disabled={busy} press={()=>set({...f,day:today})}/><Tap label="Tomorrow" selected={day===addDays(today,1)} disabled={busy} press={()=>set({...f,day:addDays(today,1)})}/></Row><DayField label="Which day?" text={f.day} type={put('day')} busy={busy}/>
 <Choice label="How long?" options={[...new Set(['30','60','90','120','240',f.length])].map(n=>[n,fill('* minutes long',n)] as const)} value={f.length} disabled={busy} pick={length=>set({...f,length})}/>
 <Body strong>Who is with the customer?</Body>{team.failed?<><Notice>Could not load your team.</Notice><Row><Tap label="Try again" hint="Load the team again" press={team.reload}/></Row></>:!team.data?<Muted>Loading…</Muted>:<Row><Tap label="Choose later" selected={!f.worker} disabled={busy} press={()=>set({...f,worker:''})}/>{hosts.map(h=>{const name=hostWord(h.name,h.mine);return <Tap raw key={h.id} label={name} hint={fill('With: *',name)} selected={f.worker===h.id} disabled={busy} press={()=>set({...f,worker:h.id})}/>})}</Row>}{gone&&<Notice>This person can no longer see this lead. Choose another.</Notice>}
 {good&&(!driving||!!car)&&<><Body strong>Start time</Body>{busyAt.failed?<><Notice>Could not load the free times.</Notice><Row><Tap label="Try again" hint="Load free times again" press={busyAt.reload}/></Row></>:!busyAt.data?<Muted>Loading…</Muted>:<Row>{starts.map(at=>{const t=clockOf(at),word=windowWord(t,t).split(' – ')[0];return <Tap raw key={t} label={word} hint={fill('Start at *',word)} selected={f.from===t} disabled={busy||!free(at)} press={()=>set({...f,from:t})}/>})}</Row>}<Muted>Grey times are taken for this car or this person.</Muted></>}{!!f.from&&!!busyAt.data&&!fits&&<Notice>The chosen time is taken. Choose another one.</Notice>}
 <Row><Tap label={driving?'Bring the car to the customer':'Pick up and bring back'} selected={f.pickup} disabled={busy} press={()=>set({...f,pickup:!f.pickup})}/></Row>{f.pickup&&<Field label="Address of the customer" placeholder="Flat, building, road" maxLength={200} editable={!busy} value={f.address} onChangeText={put('address')}/>}
 <Field label="Note for your team (optional)" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={put('note')}/></>}
 <Row><Tap label="Save time" tone="primary" disabled={busy||!ready} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
const tabs=[['today','On today'],['coming','Coming days'],['open','Write what happened'],['past','Past times']] as const
export default function Drives({client,workspace,denied}:Session & {denied:()=>void}){
 const scope={client,workspace,denied},[tab,show]=useState<typeof tabs[number][0]>('today'),[mine,only]=useState(false),[offset,skip]=useState(0),[editing,edit]=useState<Drive|'new'|null>(null)
 const list=useLoad(async()=>driveList.parse((await client.rpc('list_drives',{workspace,drive_tab:tab,only_mine:mine,skip:offset}).throwOnError()).data),[workspace,tab,mine,offset].join('|')),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh test drives'})
 if(editing)return <Edit {...scope} start={editing==='new'?null:editing} close={()=>edit(null)} done={day=>{const now=dayIn('Asia/Kolkata');edit(null);show(day<now?'open':day===now?'today':'coming');skip(0);list.reload()}}/>
 return <><Row><Tap label="New time" tone="primary" press={()=>edit('new')}/><Tap label="Only mine" selected={mine} press={()=>{only(!mine);skip(0)}}/></Row>
 <View style={{marginHorizontal:-16}}><Chips>{tabs.map(([key,label])=><Tap raw key={key} style={chipSize} label={say(label)+(d?' '+(d.counts[key]??0):'')} hint={fill('Show: *',say(label))} selected={tab===key} press={()=>{show(key);skip(0)}}/>)}</Chips></View>
 {list.failed?<><Notice>Could not load test drives.</Notice><Row><Tap label="Try again" hint="Load test drives again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.drives.length?<Empty icon="key" title={tab==='today'?'Nothing planned today':'Nothing here yet'} help="Choose the car, the day and a free time. The app never gives one car or one person two times at once."/>:d.drives.slice(0,20).map(x=><Item key={x.id+':'+x.version} {...scope} item={x} edit={()=>edit(x)} changed={list.reload}/>)}
 {!!d&&(offset>0||d.drives.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.drives.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>
}
export const useLeadDrives=(client:Scope['client'],workspace:string,lead:string)=>useLoad(async()=>z.array(drive).parse((await client.rpc('lead_drives',{workspace,lead}).throwOnError()).data),workspace+lead)
// The test drives and services of one lead, on the lead page.
export function LeadDrives(props:Scope & {lead:string,name:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('drives')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,name,changed}:Scope & {lead:string,name:string,changed:()=>void}){
 const scope={client,workspace,denied},list=useLeadDrives(client,workspace,lead),[editing,edit]=useState<Drive|'new'|null>(null),again=()=>{edit(null);list.reload();changed()}
 if(editing)return <Edit {...scope} buyer={{id:lead,name}} start={editing==='new'?null:editing} close={()=>edit(null)} done={again}/>
 return <><Card><Heading>Drives and service</Heading>{list.failed?<Notice>Could not load test drives.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>Nothing planned yet</Muted>}<Row><Tap label="New time" hint="New test drive or service" press={()=>edit('new')}/></Row></Card>
 {(list.data??[]).map(x=><Item key={x.id+':'+x.version} {...scope} lead item={x} edit={()=>edit(x)} changed={again}/>)}</>
}
