import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Session} from './data'
import {useAction,useLoad} from './data'
import {requestId} from './crm'
import {amountOf,goodDate,rupees} from './deal'
import {fill,when} from './say'
import {Body,Card,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'
import {useUnsaved} from './leave'
import {UnitFinder,placeOf} from './Units'
import {useLayout} from './layout'
import {Told} from './Shell'

const deals=z.array(z.object({id:z.uuid(),title:z.string(),amount:z.number().nullable(),state:z.enum(['open','won','lost']),expected:z.string().nullable(),version:z.number(),kind:z.enum(['deal','booking']).default('deal'),step:z.enum(['enquiry','visited','negotiating','booked','withdrawn']).nullish(),unit:z.uuid().nullish(),unit_version:z.number().nullish()}))
type Deal=z.infer<typeof deals>[number]
const day=(d:string)=>when(d+'T00:00:00',{day:'numeric',month:'short',year:'numeric'})
const tones={open:'warn',won:'good',lost:'bad'} as const,words={open:'Open',won:'Won',lost:'Lost'}
export default function Deals({buyer,client,workspace,lead,writer,denied,changed}:Pick<Session,'client'|'workspace'> & {buyer:string,lead:string,writer:boolean,denied:()=>void,changed:()=>void}){
 const {on}=useLayout()
 const [finding,find]=useState(false),[confirm,ask]=useState<{id:string,step:'booked'|'withdrawn'}|null>(null)
 const requests=useRef(new Map<string,string>())
 const list=useLoad(async()=>deals.parse((await client.rpc('lead_deals',{workspace,lead}).throwOnError()).data),workspace+lead)
 const {busy,problem,act}=useAction(denied),[editing,edit]=useState('')
 const run=async(fn:string,args:Record<string,unknown>)=>{const done=await act(async()=>{await client.rpc(fn,{workspace,lead,...args}).throwOnError()},fn==='advance_booking'?{same:'There is already an open enquiry for this property.'}:{});list.reload();if(done)changed();return done}
 const close=(d:Deal,result:Deal['state'])=>void run('close_deal',{deal:d.id,expected:d.version,result})
 const enquire=async(unit:string,unit_version:number)=>{
   const deal=requests.current.get(unit)??requestId()
   requests.current.set(unit,deal)
   if(await run('advance_booking',{deal,unit,unit_version,expected:null,next_step:'enquiry'})){
     requests.current.delete(unit);find(false)
   }
 }
 const advance=async(d:Deal,next_step:string)=>{
   ask(null)
   await run('advance_booking',{deal:d.id,unit:d.unit,unit_version:d.unit_version,expected:d.version,next_step})
 }
 const steps={enquiry:'Booking enquiry',visited:'Visit recorded',negotiating:'In negotiation',booked:'Booking confirmed',withdrawn:'Booking withdrawn'}
 const open=(list.data??[]).filter(d=>d.state==='open'),sum=open.reduce((n,d)=>n+(d.amount??0),0)
 return <Card><Row between><Heading>Deals</Heading>{sum>0&&<Muted>{rupees(sum)+' open'}</Muted>}</Row>
 {!!problem&&<Told>{problem}</Told>}
 {list.failed?<><Notice>Could not load deals.</Notice><Row><Tap label="Try again" hint="Load deals again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:<>
 {!list.data.length&&<Muted>No deals yet. Add one for each thing this person may buy.</Muted>}
 {writer&&on('properties')&&list.data.length<50&&(finding?<><Muted>An enquiry does not put the property on hold.</Muted>
 <UnitFinder client={client} workspace={workspace}>{u=><Tap label="Start enquiry" hint={fill('Start enquiry for *',placeOf(u))} disabled={busy} press={()=>void enquire(u.id,u.version)}/>}</UnitFinder>
 <Tap label="Close property search" disabled={busy} press={()=>find(false)}/></>:<Row><Tap label="Track a flat booking" disabled={busy} press={()=>find(true)}/></Row>)}
 {list.data.map(d=>d.kind==='booking'&&d.step?<View key={d.id} style={{gap:8}}>
 <Body strong raw>{d.title}</Body><Pill tone={tones[d.state]} label={steps[d.step]}/>
 {writer&&d.state==='open'&&(confirm?.id===d.id?<><Body strong raw>{fill(confirm.step==='booked'?'Book this flat for *?':'Withdraw the enquiry for *?',buyer)}</Body><Row>
 <Tap label={confirm.step==='booked'?'Confirm flat booking':'Confirm withdrawal'} tone={confirm.step==='booked'?'primary':'danger'} disabled={busy} press={()=>void advance(d,confirm.step)}/>
 <Tap label="Cancel" disabled={busy} press={()=>ask(null)}/></Row></>:<Row>
 {d.step==='enquiry'&&<Tap label="Record visit" disabled={busy} press={()=>void advance(d,'visited')}/>}
 {d.step==='visited'&&<Tap label="Start negotiation" disabled={busy} press={()=>void advance(d,'negotiating')}/>}
 {d.step==='negotiating'&&<Tap label="Book this flat" disabled={busy} press={()=>ask({id:d.id,step:'booked'})}/>}
 <Tap label="Withdraw enquiry" disabled={busy} press={()=>ask({id:d.id,step:'withdrawn'})}/></Row>)}
 </View>:editing===d.id?<Form key={d.id+d.version} deal={d} busy={busy} close={()=>edit('')} save={async v=>{if(await run('save_deal',{deal:d.id,expected:d.version,...v}))edit('')}}/>:<View key={d.id} style={{gap:6}}>
 <Row between><View style={{flex:1,minWidth:140}}><Body strong raw>{d.title}</Body><Muted>{[d.amount===null?'No amount':rupees(d.amount),d.expected&&fill('Expected *',day(d.expected))].filter(Boolean).join(' · ')}</Muted></View><Pill tone={tones[d.state]} label={words[d.state]}/></Row>
 {writer&&<Row>{d.state==='open'?<><Tap label="Won" hint={'Mark won '+d.title} disabled={busy} press={()=>close(d,'won')}/><Tap label="Lost" hint={'Mark lost '+d.title} disabled={busy} press={()=>close(d,'lost')}/></>:<Tap label="Reopen" hint={'Reopen deal '+d.title} disabled={busy} press={()=>close(d,'open')}/>}<Tap label="Edit" hint={'Edit deal '+d.title} tone="quiet" disabled={busy} press={()=>edit(d.id)}/></Row>}</View>)}
 {writer&&(editing==='new'?<Form busy={busy} close={()=>edit('')} save={async (v,id)=>{if(await run('save_deal',{deal:id,expected:null,...v}))edit('')}}/>:list.data.length<50&&<Row><Tap label="Add deal" disabled={busy} press={()=>edit('new')}/></Row>)}</>}</Card>
}
type Values={label:string,rupees:number|null,due:string|null}
function Form({deal,busy,close,save}:{deal?:Deal,busy:boolean,close:()=>void,save:(v:Values,id:string)=>Promise<void>}){
 const [title,name]=useState(deal?.title??''),[amount,price]=useState(deal?.amount?.toString()??''),[date,by]=useState(deal?.expected??'')
 useUnsaved(title!==(deal?.title??'')||amount!==(deal?.amount?.toString()??'')||date!==(deal?.expected??''))
 // The same number is used again when the answer to a new deal is lost.
 const id=useRef(requestId()),value=amountOf(amount),wrong=!!date.trim()&&!goodDate(date.trim())
 return <View style={{gap:8}}><Field label="Deal name" placeholder="BBA admission" maxLength={100} editable={!busy} value={title} onChangeText={name}/>
 <Field label="Amount in rupees (optional)" keyboardType="numeric" maxLength={16} editable={!busy} value={amount} onChangeText={price}/>{value===undefined&&<Muted>Enter whole rupees, for example 45000.</Muted>}
 <Field label="Expected date (optional)" placeholder="2027-01-15" maxLength={10} editable={!busy} value={date} onChangeText={by}/>{wrong&&<Muted>Use year-month-day, for example 2027-01-15.</Muted>}
 <Row><Tap tone="primary" label="Save deal" disabled={busy||!title.trim()||value===undefined||wrong} press={()=>void save({label:title.trim(),rupees:value??null,due:date.trim()||null},id.current)}/><Tap label="Cancel" hint="Cancel deal" disabled={busy} press={close}/></Row></View>
}
const totals=z.object({open:z.number(),open_amount:z.number(),won:z.number(),won_amount:z.number(),lost:z.number()})
export function DealReport({client,workspace,days,round}:Pick<Session,'client'|'workspace'> & {days:number,round:number}){
 const t=useLoad(async()=>totals.parse((await client.rpc('deal_report',{workspace,days}).throwOnError()).data),[workspace,days,round].join(' ')),d=t.data
 return <Card><Heading>Deals</Heading>{t.failed?<Notice>Could not load deals.</Notice>:!d?<Muted>Loading…</Muted>:<>
 <Body>{`Open now: ${d.open} · ${rupees(d.open_amount)}`}</Body><Body>{`Won in ${days} days: ${d.won} · ${rupees(d.won_amount)}`}</Body><Body>{`Lost in ${days} days: ${d.lost}`}</Body><Muted>Amounts are what your team typed in. No payment is made here.</Muted></>}</Card>
}
