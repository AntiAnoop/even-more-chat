import React,{useRef,useState} from 'react'
import {Image,View} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {useTyped} from './Order'
import {requestId} from './crm'
import {useAction} from './data'
import {goodDate} from './deal'
import {askFor,dueStates,methods,upiLink,type Ask,type Due,type LeadDue} from './due'
import {useUnsaved} from './leave'
import {priceOf} from './property'
import {qrPicture} from './qr'
import {fill,say,sayAs,when} from './say'
import {money,typed} from './shop'
import {Body,Card,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

export type Scope={client:SupabaseClient,workspace:string,denied:()=>void}
export const dayOf=(day:string)=>when(day+'T00:00:00Z',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'})
export const dueWords={changed:'This payment just changed. The latest version is shown.'}
// The explanation for each refusal that only payments have.
export const refusal=(error:unknown)=>{const code=error instanceof Object&&'code' in error?String(error.code):'';return code==='PY001'?'This bank reference is already recorded in this workspace. Check the number.':code==='PY003'?'Money is recorded here. Take back the entry or finish the refund first.':''}
const tone=(d:Due)=>d.state==='paid'?'good' as const:d.state==='overdue'||d.state==='cancelled'?'bad' as const:'warn' as const
export function MoneyField({label,text,type,busy}:{label:string,text:string,type:(t:string)=>void,busy:boolean}){
 const amount=priceOf(text)
 return <><Field label={label} maxLength={24} editable={!busy} value={text} onChangeText={type} placeholder={say('For example 50,000 or 5 lakh')}/>{text.trim()!==''&&(amount?<Muted raw>{money(amount)}</Muted>:<Notice>Write an amount, for example 50,000 or 5 lakh.</Notice>)}</>
}
export function DayField({label,text,type,busy,last}:{label:string,text:string,type:(t:string)=>void,busy:boolean,last?:string}){
 return <><Field label={label} autoCapitalize="none" maxLength={10} editable={!busy} value={text} onChangeText={type} placeholder="2027-01-31"/>{text!==''&&(!goodDate(text)?<Notice>Write the date like 2027-01-31.</Notice>:last&&text>last?<Notice>This day has not come yet.</Notice>:<Muted raw>{dayOf(text)}</Muted>)}</>
}
export function useAsk(scope:Scope,changed:()=>void){
 const {busy,problem,act}=useAction(scope.denied),[ask,show]=useState<Ask&{picture:string}|null>(null)
 const load=(due:string)=>act(async()=>{const a=askFor.parse((await scope.client.rpc('ask_payment',{workspace:scope.workspace,due}).throwOnError()).data);show({...a,picture:qrPicture(upiLink(a),'PRACTICE ONLY')})},{changed:'Turn on payments and add your UPI ID first, or refresh: this may be paid already.'}).then(ok=>{if(!ok)changed();return ok})
 return {busy,problem,ask,load,hide:()=>show(null)}
}
export const Code=({ask}:{ask:Ask&{picture:string}})=><View style={{gap:8,alignItems:'center'}}>
 <Image source={{uri:'data:image/png;base64,'+ask.picture}} accessible accessibilityLabel={fill('Practice QR code for *',money(ask.amount))} resizeMode="contain" style={{width:260,height:300,backgroundColor:'#ffffff',borderRadius:12}}/>
 <Body strong raw>{money(ask.amount)}</Body><Muted raw>{ask.payee+' · '+ask.vpa}</Muted><Muted raw>{fill('Reference *',ask.code)}</Muted><Muted>Practice only. No UPI app can pay this code.</Muted></View>

export default function DueLine({item:d,today,writer,recorder,boss,named,changed,...scope}:Scope & {item:Due|LeadDue,today:string,writer:boolean,recorder:boolean,boss:boolean,named?:boolean,changed:()=>void}){
 const {busy,problem,act,warn}=useAction(scope.denied),[mode,set]=useState<'view'|'record'|'refund'|'edit'|'cancel'|'code'>('view'),[undoing,undo]=useState('')
 const code=useAsk(scope,changed),left=d.amount-d.paid,refund=d.kind==='refund',live=d.state!=='cancelled',entries='entries' in d?d.entries:[]
 const run=async(fn:string,args:Record<string,unknown>)=>{
   let why=''
   const done=await act(async()=>{try{await scope.client.rpc(fn,{workspace:scope.workspace,...args}).throwOnError()}catch(error){why=refusal(error);throw error}},dueWords)
   if(done){set('view');undo('');changed()}else if(why)warn(why)
   return done
 }
 const [,word,key]=dueStates.find(([s])=>s===d.state)!
 return <Card>
 <Row between><View style={{flex:1,minWidth:150}}>{named&&<Body strong raw>{d.lead_name}</Body>}<Body strong={!named} raw>{refund?fill('Refund: *',d.title):d.title}</Body>{!!d.for&&<Muted raw>{d.for}</Muted>}</View>
 <Pill raw tone={tone(d)} label={refund&&d.state==='paid'?say('Refund sent'):refund&&d.state==='pending'?say('Refund due'):sayAs(word,key)}/></Row>
 <Body raw>{d.paid>0&&d.paid<d.amount?fill('* of *',money(d.paid),money(d.amount)):money(d.amount)}</Body>
 <Muted raw>{fill(refund?'Send back by *':'Due on *',dayOf(d.due_on))+(d.code&&d.sent_at?' · '+fill('Reference *',d.code):'')}</Muted>
 {d.paid>d.amount&&<Notice tone="warn">{fill('* extra was paid. Refund it or use it for the next payment.',money(d.paid-d.amount))}</Notice>}
 {d.claimed&&<Notice tone="warn">The customer says this is paid. Check your bank before you record it.</Notice>}
 {d.old_id&&<Notice tone="warn">This was sent with your old UPI ID. Send it again.</Notice>}
 {!!(problem||code.problem)&&<Notice>{problem||code.problem}</Notice>}
 {entries.map(e=><View key={e.id} style={{gap:4}}><Row between><Muted raw>{[money(e.amount),say(methods.find(m=>m[0]===e.method)?.[1]??e.method),e.reference,dayOf(e.received_on),e.undone&&say('Taken back')].filter(Boolean).join(' · ')}</Muted>
 {!e.undone&&(refund?boss:writer&&recorder)&&undoing!==e.id&&<Tap label="Take back" hint={fill('Take back the entry of *',money(e.amount))} tone="quiet" disabled={busy} press={()=>undo(e.id)}/>}</Row>
 {undoing===e.id&&<><Muted>Use this only when it was recorded by mistake. Both entries stay in the history.</Muted><Row><Tap label="Yes, take it back" tone="danger" disabled={busy} press={()=>void run('undo_payment',{entry:e.id})}/><Tap label="Keep it" disabled={busy} press={()=>undo('')}/></Row></>}</View>)}
 {mode==='record'?<Record due={d} left={left} today={today} busy={busy} close={()=>set('view')} save={args=>run('record_payment',{due:d.id,...args})}/>:
 mode==='refund'?<Refund due={d} today={today} busy={busy} close={()=>set('view')} save={args=>run('add_refund',{due:d.id,...args})}/>:
 mode==='edit'?<DueForm start={d} busy={busy} close={()=>set('view')} save={args=>run('change_due',{due:d.id,expected:d.version,...args})}/>:
 mode==='cancel'?<><Notice>{refund?'Cancel this refund?':'Cancel this payment? The customer will not be asked for it any more.'}</Notice><Row><Tap label="Yes, cancel it" tone="danger" disabled={busy} press={()=>void run('cancel_due',{due:d.id,expected:d.version})}/><Tap label="Keep it" disabled={busy} press={()=>set('view')}/></Row></>:
 mode==='code'&&code.ask?<><Code ask={code.ask}/><Row><Tap label="Close" hint="Close QR code" press={()=>{set('view');code.hide();changed()}}/></Row></>:
 writer&&live&&<Row>
 {left>0&&(refund?boss:recorder)&&<Tap label={refund?'Record refund sent':'Record payment'} tone="primary" disabled={busy} press={()=>set('record')}/>}
 {!refund&&left>0&&<Tap label="Show QR" disabled={busy||code.busy} press={()=>void code.load(d.id).then(ok=>{if(ok)set('code')})}/>}
 {!refund&&left>0&&!!d.code&&<Tap label={d.claimed?'Not paid after all':'Customer says paid'} disabled={busy} press={()=>void run('claim_payment',{due:d.id,claimed:!d.claimed})}/>}
 {!refund&&boss&&d.paid>d.refunds&&<Tap label="Refund" disabled={busy} press={()=>set('refund')}/>}
 {!refund&&!d.order&&<Tap label="Edit" hint={'Edit payment '+d.title} tone="quiet" disabled={busy} press={()=>set('edit')}/>}
 {d.paid===0&&(!refund||boss)&&<Tap label="Cancel" hint={'Cancel payment '+d.title} tone="quiet" disabled={busy} press={()=>set('cancel')}/>}</Row>}
 </Card>
}
type Save=(args:Record<string,unknown>)=>Promise<boolean>
function Record({due,left,today,busy,close,save}:{due:Due,left:number,today:string,busy:boolean,close:()=>void,save:Save}){
 const id=useRef(requestId()),[text,type]=useState(typed(left)),[method,by]=useState('upi'),[reference,name]=useState(''),[day,on]=useState(today),[sure,extra]=useState(false)
 useUnsaved(!!reference.trim())
 const amount=priceOf(text),more=!!amount&&amount>left,clean=reference.replace(/\s/g,'').toUpperCase(),good=clean===''?method==='cash':/^[A-Z0-9/-]{4,40}$/.test(clean),refund=due.kind==='refund'
 return <><Heading>{refund?'Record refund sent':'Record payment'}</Heading>{!refund&&<Muted>Look in your bank or UPI app first. A screenshot can be faked.</Muted>}
 <MoneyField label={refund?'Amount sent':'Amount received'} text={text} type={t=>{type(t);extra(false)}} busy={busy}/>
 <Row>{methods.map(([m,label])=><Tap key={m} label={label} selected={method===m} disabled={busy} press={()=>by(m)}/>)}</Row>
 <Field label={method==='cash'?'Receipt number (optional)':'Bank or UPI reference number'} autoCapitalize="characters" maxLength={48} editable={!busy} value={reference} onChangeText={name}/>
 {clean!==''&&!good&&<Notice>Use 4 to 40 letters and numbers.</Notice>}
 <DayField label={refund?'Sent on':'Received on'} text={day} type={on} busy={busy} last={today}/>
 {more&&(refund?<Notice>{fill('This is more than the * still to send.',money(left))}</Notice>:<><Notice tone="warn">{fill('This is * more than what is left.',money(amount-left))}</Notice><Row><Tap label="Yes, extra was paid" selected={sure} disabled={busy} press={()=>extra(!sure)}/></Row></>)}
 <Row><Tap label="Save payment" tone="primary" disabled={busy||!amount||amount<100||!good||!goodDate(day)||day>today||more&&(refund||!sure)} press={()=>void save({entry:id.current,amount,method,reference:clean||null,received_on:day,extra:more&&sure})}/><Tap label="Close" disabled={busy} press={close}/></Row></>
}
function Refund({due,today,busy,close,save}:{due:Due,today:string,busy:boolean,close:()=>void,save:Save}){
 const id=useRef(requestId()),most=due.paid-due.refunds,[text,type]=useState(typed(most)),[day,on]=useState(today),amount=priceOf(text)
 return <><Heading>Refund</Heading><Muted>You send the money from your own bank. The app keeps the amount and the date you promised.</Muted><MoneyField label="Amount to refund" text={text} type={type} busy={busy}/>
 {!!amount&&amount>most&&<Notice>{fill('At most * can be refunded.',money(most))}</Notice>}<DayField label="Refund by" text={day} type={on} busy={busy}/>
 <Row><Tap label="Save refund" tone="primary" disabled={busy||!amount||amount<100||amount>most||!goodDate(day)} press={()=>void save({refund:id.current,amount,due_on:day})}/><Tap label="Close" disabled={busy} press={close}/></Row></>
}
export function DueForm({start,day:first='',busy,close,save}:{start?:Due,day?:string,busy:boolean,close:()=>void,save:Save}){
 const {text:title,type:name}=useTyped(start?.title??''),[text,type]=useState(typed(start?.amount??null)),[day,on]=useState(start?.due_on??first),amount=priceOf(text)
 useUnsaved(title!==(start?.title??'')||text!==typed(start?.amount??null))
 return <><Field label="What is it for" maxLength={80} editable={!busy} value={title} onChangeText={name} placeholder={say('For example Booking amount')}/><MoneyField label="Amount" text={text} type={type} busy={busy}/><DayField label="Due date" text={day} type={on} busy={busy}/>
 {!!start&&!!amount&&amount<start.paid&&amount<start.amount&&<Notice>{fill('* is already paid, so the amount cannot be lower.',money(start.paid))}</Notice>}
 <Row><Tap label="Save" hint="Save payment details" tone="primary" disabled={busy||!title.trim()||!amount||amount<Math.max(100,Math.min(start?.paid??0,start?.amount??0))||!goodDate(day)} press={()=>void save({title:title.trim(),amount,due_on:day})}/><Tap label="Close" disabled={busy} press={close}/></Row></>
}
