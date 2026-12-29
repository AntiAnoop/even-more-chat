import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {DayField,MoneyField,dayOf,type Scope} from './DueLine'
import {ProductPicker} from './Order'
import {requestId} from './crm'
import {useAction} from './data'
import {goodDate} from './deal'
import {methods} from './due'
import {useUnsaved} from './leave'
import {priceOf} from './property'
import {fill,say} from './say'
import {money,returnReasons,returnWord,typed,type Order,type Returned} from './shop'
import {addDays} from './visit'
import {Body,Card,Field,Heading,Muted,Notice,Pill,Row,Switch,Tap} from './ui'

type Props=Scope & {o:Order,writer:boolean,locked:boolean,changed:()=>void}
const stale={changed:'This return just changed. Check it and try again.'}
// What came back from an order: asked, approved, picked up, received, then refunded or exchanged.
export default function Returns(props:Props){
 const {o,writer,locked,changed}=props,[adding,add]=useState(false)
 if(!o.returns.length&&!(writer&&o.can_return))return null
 return <>{adding?<Ask {...props} close={()=>add(false)} done={()=>{add(false);changed()}}/>:<Card><Heading>Returns</Heading>{!o.returns.length&&<Muted>Nothing was returned.</Muted>}
 {writer&&o.can_return&&<Row><Tap label="Return or exchange" disabled={locked} press={()=>add(true)}/></Row>}</Card>}
 {o.returns.map(r=><One key={r.id+':'+r.version} {...props} r={r}/>)}</>
}
function Ask({client,workspace,denied,o,close,done}:Props & {close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(requestId()),left=o.lines.filter(l=>l.quantity>l.back)
 const [counts,count]=useState<Record<string,number>>(left.length===1?{[left[0].id]:1}:{}),[kind,want]=useState<'refund'|'exchange'>('refund'),[reason,why]=useState(''),[note,write]=useState(''),[swaps,swap]=useState<Record<string,{id:string,name:string}>>({}),[picking,pick]=useState('')
 useUnsaved(!!reason||!!note)
 const goods=left.filter(l=>counts[l.id]).map(l=>({line:l.id,quantity:counts[l.id],...kind==='exchange'?{swap:swaps[l.id]?.id}:{}})),ready=goods.length>0&&!!reason&&(kind==='refund'||goods.every(g=>g.swap))
 if(picking)return <Card><Heading>Send instead</Heading><ProductPicker client={client} workspace={workspace} word="Choose" choose={p=>{swap({...swaps,[picking]:{id:p.id,name:[p.name,[p.size,p.colour].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}});pick('')}}/><Row><Tap label="Go back" press={()=>pick('')}/></Row></Card>
 return <Card><Heading>Return or exchange</Heading>{!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap label="Money back" selected={kind==='refund'} disabled={busy} press={()=>want('refund')}/><Tap label="Exchange" selected={kind==='exchange'} disabled={busy} press={()=>want('exchange')}/></Row>
 {left.map(l=><View key={l.id} style={{gap:6}}><Body strong raw>{l.name}</Body><Row>{Array.from({length:Math.min(l.quantity-l.back,10)+1},(_,n)=><Tap raw key={n} label={n?String(n):say('None')} hint={fill('Return * of *',String(n),l.name)} selected={(counts[l.id]??0)===n} disabled={busy} press={()=>count({...counts,[l.id]:n})}/>)}</Row>
 {kind==='exchange'&&!!counts[l.id]&&<Row between><Muted raw>{swaps[l.id]?fill('Send instead: *',swaps[l.id].name):say('Choose what you send instead.')}</Muted><Tap label="Choose" hint={fill('Choose what to send instead of *',l.name)} disabled={busy} press={()=>pick(l.id)}/></Row>}</View>)}
 <Body strong>Why?</Body><Row>{returnReasons.map(([key,label])=><Tap key={key} label={label} selected={reason===key} disabled={busy} press={()=>why(key)}/>)}</Row>
 <Field label="Note for your team (optional)" multiline maxLength={500} editable={!busy} value={note} onChangeText={write}/>
 <Row><Tap tone="primary" label="Save return" disabled={busy||!ready} press={()=>void act(async()=>{await client.rpc('ask_return',{workspace,purchase:o.id,expected:o.version,back:id.current,outcome:kind,reason,words:note,goods}).throwOnError()},{changed:'This order just changed. Check it and try again.'}).then(ok=>{if(ok)done()})}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
function One({client,workspace,denied,writer,changed,locked,r}:Props & {r:Returned}){
 const {busy,problem,act}=useAction(denied),[mode,set]=useState<''|'approve'|'receive'|'sent'>(''),[short,lack]=useState(''),[stock,back]=useState(r.reason!=='damaged')
 const [pickup,on]=useState(r.pickup_on??addDays(r.today,1)),[text,type]=useState(typed(r.state==='asked'?r.suggest:r.refund)),[by,until]=useState(r.refund_by??addDays(r.today,7)),[method,how]=useState('upi'),[reference,name]=useState('')
 const amount=/^0*$/.test(text.trim())?0:priceOf(text)??null,money_back=r.kind==='refund',clean=reference.replace(/\s/g,'').toUpperCase(),off=busy||locked
 const move=(next:string,args:Record<string,unknown>={})=>act(async()=>{
   lack('');const {data}=await client.rpc('move_return',{workspace,back:r.id,expected:r.version,next_state:next,pickup_on:null,amount:null,due_on:null,restock:null,method:null,reference:null,...args}).throwOnError()
   if(Array.isArray(data)&&data.length){lack(data.join(', '));return}
   changed()
 },stale)
 const step=r.state==='asked'||r.state==='approved'||r.state==='picked'||r.state==='received'
 return <Card><Row between><Heading>{money_back?'Return':'Exchange'}</Heading><Pill label={returnWord(r)} tone={r.state==='done'?'good':r.state==='refused'||r.state==='closed'?'bad':'warn'}/></Row>
 {!!problem&&<Notice>{problem}</Notice>}{!!short&&<Notice>{fill('Not enough in stock: *. Nothing was changed.',short)}</Notice>}
 {r.lines.map((l,i)=><Body raw key={i}>{l.quantity+' × '+l.name+(l.swap?' → '+l.swap:'')}</Body>)}
 <Muted raw>{[say(returnReasons.find(x=>x[0]===r.reason)?.[1]??r.reason),r.note].filter(Boolean).join(' · ')}</Muted>
 {!!r.pickup_on&&r.state!=='closed'&&<Muted raw>{fill('Pick-up on *',dayOf(r.pickup_on))}</Muted>}
 {r.refund>0&&r.state!=='closed'&&<Body raw>{r.state==='done'?fill('* sent back',money(r.refund)):fill('* to send back by *',money(r.refund),dayOf(r.refund_by!))}</Body>}
 {r.state==='received'&&!!r.refund_by&&r.refund_by<r.today&&<Notice>This refund is late.</Notice>}
 {!!r.reference&&<Muted raw>{fill('Reference *',r.reference)}</Muted>}
 {writer&&step&&(mode==='approve'?<><DayField label="Pick-up day (empty if they send it)" text={pickup} type={on} busy={busy}/>
 {money_back&&<><MoneyField label="Amount to refund" text={text} type={type} busy={busy}/><Muted raw>{fill('At most * can be refunded.',money(r.most))}</Muted>{!!amount&&<DayField label="Refund by" text={by} type={until} busy={busy}/>}</>}
 <Row><Tap tone="primary" label={r.state==='asked'?'Approve':'Save'} hint={r.state==='asked'?'Approve return':'Save return dates'} disabled={off||!!pickup&&!goodDate(pickup)||money_back&&(amount===null||amount>r.most||amount>0&&(amount<100||!goodDate(by)||by<r.today))} press={()=>void move('approved',{pickup_on:pickup||null,...money_back?{amount,due_on:amount?by:null}:{}})}/><Tap label="Close" disabled={busy} press={()=>set('')}/></Row></>:
 mode==='receive'?<><Body>Did you check what came back?</Body><Switch label="Put back in stock" on={stock} set={back} disabled={busy}/><Row><Tap tone="primary" label="Yes, received" disabled={off} press={()=>void move('received',{restock:stock})}/><Tap label="Close" disabled={busy} press={()=>set('')}/></Row></>:
 mode==='sent'?<><Muted>You send the money from your own bank. Write down how.</Muted><Row>{methods.map(([m,label])=><Tap key={m} label={label} selected={method===m} disabled={busy} press={()=>how(m)}/>)}</Row>
 <Field label={method==='cash'?'Receipt number (optional)':'Bank or UPI reference number'} autoCapitalize="characters" maxLength={48} editable={!busy} value={reference} onChangeText={name}/>
 <Row><Tap tone="primary" label="Save refund" disabled={off||(clean?!/^[A-Z0-9/-]{4,40}$/.test(clean):method!=='cash')} press={()=>void move('done',{method,reference:clean||null})}/><Tap label="Close" disabled={busy} press={()=>set('')}/></Row></>:
 <><Row>{r.state==='asked'&&r.boss&&<><Tap tone="primary" label="Approve" hint="Approve this return" disabled={off} press={()=>set('approve')}/><Tap label="Refuse" hint="Refuse this return" disabled={off} press={()=>void move('refused')}/></>}
 {r.state==='approved'&&<Tap tone="primary" label="Picked up" disabled={off} press={()=>void move('picked')}/>}
 {(r.state==='approved'||r.state==='picked')&&<Tap tone={r.state==='picked'?'primary':'soft'} label="Received" disabled={off} press={()=>set('receive')}/>}
 {r.state==='received'&&!money_back&&<Tap tone="primary" label="New item sent" disabled={off} press={()=>void move('done')}/>}
 {r.state==='received'&&money_back&&r.by_hand&&r.boss&&<Tap tone="primary" label={r.refund?'Refund sent':'Finish return'} hint={r.refund?'Record the refund':'Finish this return'} disabled={off} press={()=>{if(r.refund)set('sent');else void move('done')}}/>}
 {(r.state==='approved'||r.state==='picked')&&r.boss&&<Tap tone="quiet" label="Change dates" disabled={off} press={()=>set('approve')}/>}
 {(r.state==='asked'||r.state==='approved')&&<Tap tone="quiet" label="Close return" disabled={off} press={()=>void move('closed')}/>}</Row>
 {r.state==='asked'&&!r.boss&&<Muted>An owner or manager approves it.</Muted>}
 {r.state==='received'&&money_back&&!r.by_hand&&<Muted>Record the refund in Payments on the lead page. This return then finishes by itself.</Muted>}</>)}</Card>
}
