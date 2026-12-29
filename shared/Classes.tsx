import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useTell} from './FrontDesk'
import {useUnsaved} from './leave'
import {fill,when} from './say'
import {LeadPicker,type Buyer} from './Units'
import {addDays,dayIn,lengths,timeIn,weekday} from './visit'
import {dayWord} from './VisitTime'
import {times} from './Visits'
import Week from './Week'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

// The weekly classes with their seats (121_classes.sql), a tab of Memberships.
const classList=z.object({today:z.string(),classes:z.array(z.object({id:z.uuid(),version:z.number(),name:z.string(),teacher:z.string(),days:z.array(z.number()),opens:z.number(),minutes:z.number(),seats:z.number(),off:z.boolean(),taken:z.number(),people:z.array(z.object({lead:z.uuid(),name:z.string(),came:z.boolean().nullable(),member:z.boolean()}))}))})
type Class=z.infer<typeof classList>['classes'][number]
type Scope=Pick<Session,'client'|'workspace'>&{denied:()=>void}
const clock=(n:number)=>timeIn('UTC',new Date(n*6e4).toISOString()),dayShort=(n:number)=>when(addDays('2026-01-04',n)+'T00:00:00Z',{weekday:'short',timeZone:'UTC'}),changedWord={changed:'This class just changed. Check it and try again.'}
export default function Classes({boss,...scope}:Scope&{boss:boolean}){
 const {client,workspace}=scope,[picked,pick]=useState(''),day=picked||dayIn('Asia/Kolkata'),[edit,go]=useState<{item:Class|null}|null>(null)
 const list=useLoad(async()=>classList.parse((await client.rpc('list_classes',{workspace,on_day:day}).throwOnError()).data),workspace+day),d=list.of===workspace+day?list.data:null
 if(edit)return <Edit {...scope} start={edit.item} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 const here=d?.classes.filter(c=>c.days.includes(weekday(day))||c.taken>0)??[],other=d?.classes.filter(c=>!here.includes(c))??[]
 return <>{boss&&<Row><Tap label="New class" press={()=>go({item:null})}/></Row>}<Card><Week day={day} pick={pick}/></Card>
 {list.failed?<><Notice>Could not load classes.</Notice><Row><Tap label="Try again" hint="Load classes again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.classes.length?<Empty icon="clock" title="No classes yet" help="Add a class with its days, time and seats. Then book customers into it."/>:<>
 <Heading raw>{dayWord(day,d.today)}</Heading>{!here.length&&<Muted>No class on this day.</Muted>}{here.map(c=><One key={c.id+day+c.version} {...{...scope,boss,day}} today={d.today} item={c} edit={()=>go({item:c})} changed={list.reload}/>)}
 {boss&&other.length>0&&<Card><Heading>On other days</Heading>{other.map(c=><Row key={c.id} between><View style={{flex:1,minWidth:0}}><Body raw>{c.name}</Body><Muted raw>{c.days.map(dayShort).join(', ')+' · '+clock(c.opens)}</Muted></View><Tap tone="quiet" label="Edit" hint={fill('Edit class *',c.name)} press={()=>go({item:c})}/></Row>)}</Card>}</>}</>
}
function One({boss,day,today,item:c,edit,changed,...scope}:Scope&{boss:boolean,day:string,today:string,item:Class,edit:()=>void,changed:()=>void}){
 const {client,workspace}=scope,{busy,problem,act,warn,send}=useTell(scope),[mode,go]=useState<''|'add'|'off'>(''),[told,tell]=useState<string[]>([]),past=day<today,left=Math.max(0,c.seats-c.taken),args={class_id:c.id,on_day:day}
 const run=async(fn:string,more:object)=>{if(await act(async()=>{await client.rpc(fn,{workspace,...args,...more}).throwOnError()},changedWord))go('');changed()}
 const write=async(lead:string)=>{const key=lead+c.off;let ok=false;if(await act(async()=>{ok=await send(key,'tell_seat',{...args,lead})},changedWord)){if(ok)tell(t=>[...t,key]);else warn('Not sent. This customer has no open chat now. Call them instead.')}else changed()}
 return <Card><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{c.name}</Body></View><Pill label={c.off?'No class this day':left?'Has seats':'Class is full'} tone={c.off?'bad':left?'good':'warn'}/></Row>
 <Body raw>{[clock(c.opens)+' – '+clock(c.opens+c.minutes),c.teacher].filter(Boolean).join(' · ')}</Body><Muted raw>{fill('Booked: * of *',String(c.taken),String(c.seats))}</Muted>{!!problem&&<Notice>{problem}</Notice>}
 {c.off&&c.people.length>0&&<Notice tone="warn">These people are still booked. Tell them there is no class.</Notice>}
 {c.people.map(p=><View key={p.lead} style={{gap:6}}><Row between><View style={{flex:1,minWidth:0}}><Body raw>{p.name}</Body>{!p.member&&<Muted>No running membership</Muted>}</View>{p.came!==null&&<Muted>{p.came?'Came to class':'Missed the class'}</Muted>}</Row>
 <Row>{!past&&<Tap label={told.includes(p.lead+c.off)?'Told':c.off?'Tell: no class':'Send seat'} hint={fill(c.off?'Tell * there is no class':'Send the seat to *',p.name)} disabled={busy||told.includes(p.lead+c.off)} press={()=>void write(p.lead)}/>}{day<=today&&!c.off&&p.came!==true&&<Tap label="Came" hint={fill('* came to class',p.name)} disabled={busy} press={()=>void run('mark_seat',{lead:p.lead,came_in:true})}/>}{day<=today&&!c.off&&p.came!==false&&<Tap tone="quiet" label="Missed" hint={fill('* missed the class',p.name)} disabled={busy} press={()=>void run('mark_seat',{lead:p.lead,came_in:false})}/>}{!past&&<Tap tone="quiet" label="Free the seat" hint={fill('Free the seat of *',p.name)} disabled={busy} press={()=>void run('leave_seat',{lead:p.lead})}/>}</Row></View>)}
 {c.people.length<c.taken&&<Muted raw>{fill('Booked by colleagues: *',String(c.taken-c.people.length))}</Muted>}
 {mode==='add'?<><Body strong>Who takes the seat?</Body><LeadPicker client={client} workspace={workspace} choose={(l:Buyer)=>void run('book_seat',{lead:l.id})}/><Row><Tap label="Close" hint="Close booking" disabled={busy} press={()=>go('')}/></Row></>:
 mode==='off'?<><Notice tone="warn">No class on this day? Nobody can book it. The other weeks stay.</Notice><Row><Tap tone="danger" label="Yes, no class" disabled={busy} press={()=>void run('class_break',{closed_day:true})}/><Tap label="Keep it" disabled={busy} press={()=>go('')}/></Row></>:
 <Row>{!past&&!c.off&&left>0&&<Tap label="Book a seat" hint={fill('Book a seat in *',c.name)} disabled={busy} press={()=>go('add')}/>}{boss&&!past&&(c.off?<Tap label="Class takes place" disabled={busy} press={()=>void run('class_break',{closed_day:false})}/>:<Tap tone="quiet" label="No class this day" disabled={busy} press={()=>go('off')}/>)}{boss&&<Tap tone="quiet" label="Edit" hint={fill('Edit class *',c.name)} disabled={busy} press={edit}/>}</Row>}</Card>
}
function Edit({client,workspace,denied,start,close,done}:Scope&{start:Class|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[name,call]=useState(start?.name??''),[teacher,by]=useState(start?.teacher??''),[days,on]=useState(start?.days??[]),[opens,open]=useState(start?.opens??420),[minutes,last]=useState(start?.minutes??60),[seats,sit]=useState(String(start?.seats??20)),[sure,ask]=useState(false),n=Number(seats)
 const now=JSON.stringify([name,teacher,days,opens,minutes,seats]),first=useRef(now).current;useUnsaved(now!==first)
 const save=async()=>{if(await act(async()=>{await client.rpc('save_class',{workspace,class_id:id.current,expected:start?.version??null,called:name.trim(),teacher:teacher.trim(),weekdays:days,opens,minutes,seats:n}).throwOnError()},changedWord))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_class',{workspace,class_id:start.id,expected:start.version}).throwOnError()},changedWord))done()}
 return <Card><Heading>{start?'Edit class':'New class'}</Heading><Field label="Class name" placeholder="Morning yoga" maxLength={60} editable={!busy} value={name} onChangeText={call}/><Field label="Teacher or trainer (optional)" maxLength={60} editable={!busy} value={teacher} onChangeText={by}/>
 <Body strong>On which days?</Body><Row>{[1,2,3,4,5,6,7].map(d=><Tap key={d} raw label={dayShort(d)} selected={days.includes(d)} disabled={busy} press={()=>on(days.includes(d)?days.filter(x=>x!==d):[...days,d].sort())}/>)}</Row>
 <Choice label="Starts at" options={times.slice(0,-1)} value={String(opens)} disabled={busy} pick={v=>open(Number(v))}/><Choice label="Minutes" options={lengths.map(l=>[String(l),String(l)] as const)} value={String(minutes)} disabled={busy} pick={v=>last(Number(v))}/><Field label="Seats" keyboardType="number-pad" maxLength={3} editable={!busy} value={seats} onChangeText={t=>sit(t.replace(/\D/g,''))}/>
 {opens+minutes>1440&&<Notice>The class must end by midnight.</Notice>}{!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap tone="primary" label="Save class" disabled={busy||!name.trim()||!days.length||!n||n>500||opens+minutes>1440} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&(sure?<><Notice tone="warn">Delete this class for good? Its past bookings go too.</Notice><Row><Tap tone="danger" label="Yes, delete it" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete class" disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
