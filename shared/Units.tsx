import React,{useState} from 'react'
import {View} from 'react-native'
import {day,useTyped,type Shop} from './Order'
import {Chips,chipSize} from './Shell'
import {summary} from './crm'
import {useAction,useLoad} from './data'
import {found,priceOf,unitStates,type Placed,type Unit} from './property'
import {fill,say,sayAs} from './say'
import {money} from './shop'
import {Body,Field,Muted,Notice,Pill,Row,Search,Tap,color} from './ui'

// Shared by the Properties page, the lead page and the chat.
export const stateWord=(state:string)=>{const s=unitStates.find(x=>x[0]===state);return s?sayAs(s[1],s[2]):state}
export const UnitState=({state}:{state:string})=><Pill raw tone={state==='open'?'good':state==='hold'?'warn':'bad'} label={stateWord(state)}/>
export const factsOf=(u:Unit)=>[u.type,u.size&&fill('* sq ft',u.size.toLocaleString('en-IN')),u.facing&&fill('* facing',say(u.facing))].filter(Boolean).join(' · ')
export const placeOf=(u:Placed)=>`${u.tower_name}, ${u.name} · ${u.project}`
export function UnitLine({u,children}:{u:Placed,children?:React.ReactNode}){
 return <View style={{gap:6,borderTopWidth:1,borderColor:color.line,paddingTop:12}}><View style={{flexDirection:'row',gap:8,alignItems:'flex-start'}}><View style={{flex:1,minWidth:0,gap:2}}><Body strong raw>{placeOf(u)}</Body>
 <Muted raw>{[factsOf(u),u.price===null?say('Price on request'):money(u.price)].filter(Boolean).join(' · ')}</Muted>{!!u.area&&<Muted raw>{u.area}</Muted>}{!!u.until&&<Muted raw>{fill('On hold until *',day(u.until))}</Muted>}</View><UnitState state={u.state}/></View>{children}</View>
}
// Only what is available now. start: what the lead asked for.
export function UnitFinder({client,workspace,start,children}:Shop & {start?:{budget:string,type:string,area:string},children:(u:Placed)=>React.ReactNode}){
 const [near,look]=useState(start?.area??''),{type:wait,search}=useTyped(start?.area),[kind,pick]=useState(start?.type??''),[most,limit]=useState(start?.budget??''),[offset,skip]=useState(0)
 const budget=priceOf(most)
 const write=(text:string)=>{look(text);wait(text);skip(0)}
 const list=useLoad(async()=>found.parse((await client.rpc('find_units',{workspace,search,unit_type:kind||null,budget:budget??null,skip:offset}).throwOnError()).data),[workspace,search,kind,budget,offset].join('|'))
 const d=list.data,types=d?[...new Set([...d.types,...kind?[kind]:[]])]:[]
 return <><Search label="Search properties" placeholder="Project, area or number" maxLength={60} value={near} onChangeText={write}/>
 <Field label="Highest price (optional)" placeholder="70 lakh" maxLength={20} value={most} onChangeText={v=>{limit(v);skip(0)}}/>{budget===undefined&&<Muted>Write an amount, for example 65 lakh, 1.2 crore or 6500000.</Muted>}
 {types.length>1&&<View style={{marginHorizontal:-16}}><Chips>{['',...types].map(t=><Tap raw key={t} style={chipSize} label={t||say('All')} hint={'Show type: '+(t||say('All'))} selected={kind===t} press={()=>{pick(t);skip(0)}}/>)}</Chips></View>}
 {list.failed?<><Notice>Could not load properties.</Notice><Row><Tap label="Try again" hint="Load properties again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:<>
 {!d.units.length&&<><Muted>Nothing available matches this.</Muted>{!!(near||kind||most)&&<Row><Tap label="Show everything available" press={()=>{write('');pick('');limit('')}}/></Row>}</>}
 {d.units.slice(0,20).map(u=><UnitLine key={u.id} u={u}>{children(u)}</UnitLine>)}
 {(offset>0||d.units.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.units.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>}</>
}
export type Buyer={id:string,name:string}
export function LeadPicker({client,workspace,choose}:Shop & {choose:(lead:Buyer)=>void}){
 const {text,type,search}=useTyped()
 const list=useLoad(async()=>summary.parse((await client.rpc('find_leads',{workspace,search,in_stage:null,skip:0}).throwOnError()).data),workspace+search)
 return <><Search label="Search leads" placeholder="Name, phone, tag or detail" maxLength={60} value={text} onChangeText={type}/>
 {list.failed?<Notice>Could not load leads. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>No matches</Muted>:<>
 <Row>{list.data.slice(0,8).map(l=><Tap raw key={l.id} label={l.name} hint={'Choose lead '+l.name} selected={false} press={()=>choose({id:l.id,name:l.name})}/>)}</Row>{list.data.length>8&&<Muted>There are more. Search to find the others.</Muted>}</>}</>
}
const spans=[['24','1 day'],['48','2 days'],['72','3 days'],['168','1 week'],['720','30 days']] as const
// Hold, book, sell or open again. buyer: fixed on a lead page, otherwise chosen here.
export function Decide({client,workspace,u,buyer,boss,denied,done}:Shop & {u:Unit,buyer?:Buyer,boss:boolean,denied:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),[doing,start]=useState<''|'hold'|'booked'|'sold'|'open'>(''),[lead,choose]=useState<Buyer|null>(null),[hours,wait]=useState('48')
 const own=u.lead_id?{id:u.lead_id,name:u.lead_name??''}:null,who=buyer??own??lead
 const mark=async(state:string,person:Buyer|null)=>{
   const ok=await act(async()=>{await client.rpc('mark_unit',{workspace,unit:u.id,expected:u.version,next_state:state,lead:person?.id??null,hold_hours:state==='hold'?Number(hours):null}).throwOnError()},{changed:'This property just changed. Look at it again.',lost:'No confirmation received. Try again safely. Nothing is done twice.'})
   if(ok){start('');done()}
 }
 // Held for somebody this person may not see.
 const theirs=u.state!=='open'&&!own&&!boss
 if(theirs)return <Muted>Someone else in your team has this one.</Muted>
 const free=u.state==='open',mine=!!own&&(!buyer||buyer.id===own.id)
 const words={hold:u.state==='hold'?'Hold longer':'Put on hold',booked:'Mark as booked',sold:'Mark as sold',open:u.state==='hold'?'End the hold':'Make available again'} as const
 const can=[...free||u.state==='hold'&&mine?['hold','booked'] as const:[],...boss&&(free||u.state!=='sold'&&(mine||!u.lead_id&&!buyer))?['sold'] as const:[],...!free&&(boss||u.state==='hold')?['open'] as const:[]]
 return <View style={{gap:10}}>{!!problem&&<Notice>{problem}</Notice>}
 {!doing?<Row>{can.map(k=><Tap key={k} tone={k==='open'?'quiet':'soft'} label={words[k]} hint={fill(words[k]+': *',u.name)} disabled={busy} press={()=>start(k)}/>)}</Row>:<View style={{gap:10,padding:12,borderRadius:12,backgroundColor:color.hover}}>
 <Body strong>{words[doing]}</Body>
 {doing==='open'?<Muted>{u.state==='hold'?'Others can hold or book it at once.':'The booking ends here, and others can hold or book it at once.'}</Muted>:<>
 {who?<Row between><Body raw>{fill('For *',who.name||say('Another lead'))}</Body>{!buyer&&!own&&<Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/>}</Row>:<><Muted>{doing==='sold'?'Who bought it? You can also leave this empty.':'Who is it for?'}</Muted><LeadPicker client={client} workspace={workspace} choose={choose}/></>}
 {doing==='hold'&&<><Muted>It becomes available again by itself after this time.</Muted><Row>{spans.map(([id,label])=><Tap key={id} label={label} hint={fill('Hold for *',say(label))} selected={hours===id} disabled={busy} press={()=>wait(id)}/>)}</Row></>}</>}
 <Row><Tap tone={doing==='open'?'danger':'primary'} label={busy?'Saving…':'Confirm'} hint={busy?'Saving…':say('Confirm')+': '+say(words[doing])} disabled={busy||!who&&(doing==='hold'||doing==='booked')} press={()=>void mark(doing,doing==='open'?null:who)}/><Tap label="Cancel" disabled={busy} press={()=>start('')}/></Row></View>}</View>
}
