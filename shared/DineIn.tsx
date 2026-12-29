import React,{useEffect,useRef,useState} from 'react'
import {Pressable,Text,View} from 'react-native'
import {ProductPicker} from './Order'
import {Told,useBar} from './Shell'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {billLines,floor,goodGst,tableNames,tableNeeds,type DineTable,type Floor,type TableBill,type TableOrder} from './dine'
import {useUnsaved} from './leave'
import {fill,say,when} from './say'
import {money,quote} from './shop'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,color} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
const every=10000
const ways=[['cash','Cash'],['upi','UPI'],['card','Card']] as const
const clock=(at:string)=>when(at,{hour:'numeric',minute:'2-digit'})
const Line=({name,sum,strong}:{name:string,sum:string,strong?:boolean})=><Row between><View style={{flex:1,minWidth:0}}><Body raw strong={strong}>{name}</Body></View><Body raw strong={strong}>{sum}</Body></Row>

// Orders at the tables, for staff: one bill for each table until it is paid.
export default function DineIn({client,workspace,role,denied,back}:Session & {denied:()=>void,back:()=>void}){
 const scope={client,workspace,denied},boss=role==='owner'||role==='manager',[at,open]=useState(''),[page,go]=useState<''|'setup'|'add'>('')
 const list=useLoad(async()=>floor.parse((await client.rpc('table_floor',{workspace}).throwOnError()).data),workspace,true),d=list.data,table=d?.tables.find(t=>t.id===at)
 useEffect(()=>{const timer=setInterval(list.reload,every);return ()=>clearInterval(timer)},[list.reload])
 const home=()=>{open('');go('');list.reload()},adding=page==='add'&&!!table
 useBar(page==='setup'?{title:'Tables and GST',back:home,backLabel:'Back to Table orders'}:adding?{title:'Add dishes',back:()=>go(''),backLabel:'Back to this table'}:table?{title:fill('Table *',table.name),back:home,backLabel:'Back to Table orders',refresh:list.reload,refreshLabel:'Refresh this table'}:{title:'Table orders',back,backLabel:'Back to Table bookings',refresh:list.reload,refreshLabel:'Refresh table orders'})
 if(!d)return list.failed?<><Notice>Could not load the tables.</Notice><Row><Tap label="Try again" hint="Load the tables again" press={list.reload}/></Row></>:<Muted>Loading…</Muted>
 if(page==='setup')return <Setup {...scope} floor={d} changed={list.reload}/>
 if(adding)return <AddDishes {...scope} table={table} close={()=>go('')} done={()=>{go('');list.reload()}}/>
 if(table)return <OneTable {...scope} boss={boss} cashier={d.may_record} table={table} add={()=>go('add')} changed={list.reload}/>
 return <>{list.old&&<Told tone="warn">No connection. This may be out of date.</Told>}
 {!d.tables.length?<><Empty icon="clock" title="No tables yet" help={boss?'Add your tables once. Then every order at a table goes on its bill.':'An owner or manager adds the tables first.'}/>{boss&&<Row><Tap label="Add tables" tone="primary" press={()=>go('setup')}/></Row>}</>:<>
 <Row between><View style={{flex:1,minWidth:0}}><Muted raw>{fill('Paid today: *',money(d.today.total))+' · '+fill('Bills: *',String(d.today.bills))}</Muted></View>{boss&&<Tap label="Tables and GST" tone="quiet" press={()=>go('setup')}/>}</Row>
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>{d.tables.map(t=>{const [word,tone]=tableNeeds(t.bill),busy=tone==='warn';return <Pressable key={t.id} role="button" accessibilityLabel={fill('Table *',t.name)+', '+say(word)} onPress={()=>open(t.id)} style={{flexGrow:1,flexBasis:140,maxWidth:260,minHeight:96,padding:14,gap:6,borderRadius:16,borderWidth:busy?2:1,borderColor:busy?color.ink:color.line,backgroundColor:color.white}}>
  <Text numberOfLines={1} style={{fontSize:22,fontWeight:'600',color:color.ink}}>{t.name}</Text>{t.bill?<><View style={{alignItems:'flex-start'}}><Pill label={word} tone={tone}/></View><Body raw>{money(t.bill.total)}</Body></>:<Muted>{word}</Muted>}</Pressable>})}</View></>}
 {!!d.paid.length&&<Paid {...scope} bills={d.paid} boss={boss} changed={list.reload}/>}</>
}

function OneTable({client,workspace,denied,boss,cashier,table,add,changed}:Scope & {boss:boolean,cashier:boolean,table:DineTable,add:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[sure,ask]=useState(''),b=table.bill,practice=useRef(requestId())
 const run=async(fn:string,args:Record<string,unknown>,extra={})=>{const ok=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()},extra);ask('');changed();return ok}
 const move=(o:TableOrder,step:string,in_minutes:number|null=null)=>void run('move_table_order',{table_order:o.id,expected:o.version,step,in_minutes},{changed:'This order just changed. Check it and try again.'})
 const bill=(step:string,how:string|null=null)=>void run('move_table_bill',{table_bill:b?.id,expected:b?.version,step,how},{changed:'This bill just changed. Check it and try again.'})
 const tryGuest=async()=>{if(await run('practice_table_order',{dine_table:table.id,request:practice.current}))practice.current=requestId()}
 const problems=!!problem&&<Told>{problem}</Told>
 if(!b)return <>{problems}<Empty icon="clock" title="This table is free" help="Add the first dishes to start its bill."/><Row><Tap label="Add dishes" tone="primary" disabled={busy} press={add}/>{boss&&<Tap label="Try a guest order" disabled={busy} press={()=>void tryGuest()}/>}</Row>{boss&&<Muted>A practice order, as if a guest had scanned the table.</Muted>}</>
 if(b.state==='billed')return <>{problems}<Card><Row between><Heading raw>{fill('Bill *',String(b.number))}</Heading><Pill label="Waiting to pay" tone="warn"/></Row><Sums bill={b}/></Card>
  <Card><Heading>How did they pay?</Heading>{cashier?<><Muted>Take the money first. No payment is made in this app.</Muted><Row>{ways.map(([how,label])=><Tap key={how} label={label} hint={fill('Paid by *',say(label))} tone="primary" disabled={busy} press={()=>bill('paid',how)}/>)}</Row></>:<Muted>Someone who may record payments marks this bill as paid. The owner sets this in Team.</Muted>}</Card>
  <Row><Tap label="Reopen the table" tone="quiet" disabled={busy} press={()=>bill('reopen')}/></Row></>
 const waits=b.orders.some(o=>o.state==='new')
 return <>{problems}{b.orders.map(o=><Card key={o.id}><Row between><Heading raw>{fill('Order *',String(o.number))}</Heading><Pill raw label={o.state==='cooking'?fill('Ready in * minutes',String(o.minutes)):say(o.state==='new'?'New order':'Food is ready')} tone={o.state==='new'?'warn':'good'}/></Row>
  <Muted raw>{say(o.guest?'Sent by the guest':'Added by staff')+' · '+clock(o.created_at)}</Muted>
  <View style={{gap:2}}>{o.lines.map((l,i)=><Line key={i} name={l.quantity+' × '+l.name} sum={money(l.price*l.quantity)}/>)}</View>{!!o.note&&<Notice tone="warn">{fill('Note: *',o.note)}</Notice>}
  {sure===o.id?<><Notice tone="warn">Take this order off the bill?</Notice><Row><Tap label="Yes, take it off" tone="danger" disabled={busy} press={()=>move(o,'cancel')}/><Tap label="Keep it" disabled={busy} press={()=>ask('')}/></Row></>:
  o.state==='new'?<><Body strong>Accept, ready in</Body><Row>{[5,10,20].map(n=><Tap raw key={n} label={fill('* min',String(n))} hint={fill('Accept order *, ready in * minutes',String(o.number),String(n))} tone="primary" disabled={busy} press={()=>move(o,'accept',n)}/>)}</Row><Row><Tap label="Cannot take it" tone="quiet" hint={fill('Cannot take order *',String(o.number))} disabled={busy} press={()=>ask(o.id)}/></Row></>:
  <Row>{o.state==='cooking'&&<Tap label="Food is ready" hint={fill('Food is ready: order *',String(o.number))} tone="primary" disabled={busy} press={()=>move(o,'ready')}/>}{(o.state==='cooking'||boss)&&<Tap label="Take off" tone="quiet" hint={fill('Take off order *',String(o.number))} disabled={busy} press={()=>ask(o.id)}/>}</Row>}</Card>)}
 <Card><Heading>Bill so far</Heading><Sums bill={b} short/></Card>
 {sure==='bill'?<><Notice tone="warn">Make the bill? No more dishes can be added after this.</Notice><Row><Tap label="Yes, make the bill" tone="primary" disabled={busy} press={()=>bill('bill')}/><Tap label="Not yet" disabled={busy} press={()=>ask('')}/></Row></>:<Row><Tap label="Add dishes" tone="primary" disabled={busy} press={add}/><Tap label="Make the bill" disabled={busy||waits} press={()=>ask('bill')}/></Row>}
 {waits&&<Muted>Accept the new order first. Then you can make the bill.</Muted>}</>
}
function Sums({bill:b,short}:{bill:TableBill,short?:boolean}){
 const half=String(b.gst/2)
 return <View style={{gap:6}}>{!short&&billLines(b).map(l=><Line key={l.name+l.price} name={l.quantity+' × '+l.name} sum={money(l.price*l.quantity)}/>)}
 {b.gst>0&&<><Line name={say('Food')} sum={money(b.food)}/><Line name={'CGST '+half+'%'} sum={money(b.tax_half)}/><Line name={'SGST '+half+'%'} sum={money(b.tax_half)}/></>}
 <Line strong name={say('Total')} sum={money(b.total)}/>{!short&&!!b.gst_number&&<Muted raw>{'GSTIN '+b.gst_number}</Muted>}</View>
}
type Chosen={key:string,product:string,name:string,quantity:number,offers:{name:string,price:number}[],extras:string[]}
function AddDishes({client,workspace,denied,table,close,done}:Scope & {table:DineTable,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(requestId()),[picked,set]=useState<Chosen[]>([]),[note,write]=useState('')
 useUnsaved(!!picked.length||!!note.trim())
 const items=picked.map(p=>({product:p.product,quantity:p.quantity,...(p.extras.length?{extras:p.extras}:{})})),key=JSON.stringify(items)
 const sum=useLoad(async()=>items.length?quote.parse((await client.rpc('price_order',{workspace,purchase:null,items,shipping:0,discount:0}).throwOnError()).data):null,key),total=sum.of===key&&!sum.loading?sum.data:null
 const count=(p:Chosen,n:number)=>set(n<1?picked.filter(x=>x!==p):picked.map(x=>x===p?{...x,quantity:Math.min(99,n)}:x))
 const save=async()=>{if(total&&await act(async()=>{await client.rpc('add_table_order',{workspace,dine_table:table.id,request:id.current,items,note:note.trim(),agreed:total.subtotal}).throwOnError()},{changed:'A price or a dish changed meanwhile. Check the new total and send again.',lost:'No confirmation received. Send again safely. The same order will not be added twice.'}))done();else sum.reload()}
 return <>{!!picked.length&&<Card>{picked.map((p,n)=><React.Fragment key={p.key}><View style={{flexDirection:'row',alignItems:'center',gap:4}}><View style={{flex:1,minWidth:0}}><Body strong raw>{p.name}</Body>{!!total?.lines[n]&&<Muted raw>{money(total.lines[n].sum)}</Muted>}</View>
  <Tap raw label="−" hint={fill('One less *',p.name)} disabled={busy} press={()=>count(p,p.quantity-1)}/><Text style={{minWidth:24,textAlign:'center',fontSize:17,color:color.ink}}>{p.quantity}</Text><Tap raw label="+" hint={fill('One more *',p.name)} disabled={busy||p.quantity>=99} press={()=>count(p,p.quantity+1)}/></View>
  {!!p.offers.length&&<Row>{p.offers.map(e=>{const on=p.extras.includes(e.name);return <Tap raw key={e.name} label={e.price?`${e.name} +${money(e.price)}`:e.name} hint={fill('Add * to *',e.name,p.name)} selected={on} disabled={busy||!on&&p.extras.length>=6} press={()=>set(picked.map(x=>x===p?{...x,extras:on?x.extras.filter(v=>v!==e.name):[...x.extras,e.name]}:x))}/>})}</Row>}</React.Fragment>)}
  <Field label="Note for the kitchen (optional)" placeholder="Less spicy, no onion" maxLength={120} editable={!busy} value={note} onChangeText={write}/>
  {sum.failed?<Notice>This order could not be added up. A dish may be hidden or finished.</Notice>:<Row between><Body strong>Food, before GST</Body><Heading raw>{total?money(total.subtotal):'…'}</Heading></Row>}{!!problem&&<Notice>{problem}</Notice>}
  <Row><Tap label="Send to the kitchen" tone="primary" disabled={busy||!total} press={()=>void save()}/><Tap label="Cancel" hint="Cancel these dishes" disabled={busy} press={close}/></Row></Card>}
 {picked.length<50&&<Card><Heading>Choose dishes</Heading><ProductPicker client={client} workspace={workspace} word="Add" disabled={busy} choose={(p,offers)=>{const same=offers.length?undefined:picked.find(x=>x.product===p.id);if(same)count(same,same.quantity+1);else set([...picked,{key:requestId(),product:p.id,name:p.name,quantity:1,offers,extras:[]}])}}/></Card>}</>
}
function Paid({client,workspace,denied,bills,boss,changed}:Scope & {bills:TableBill[],boss:boolean,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[open,show]=useState(''),b=bills.find(x=>x.id===open)
 const undo=async(x:TableBill)=>{if(await act(async()=>{await client.rpc('move_table_bill',{workspace,table_bill:x.id,expected:x.version,step:'unpaid',how:null}).throwOnError()}))show('');changed()}
 return <Card><Heading>Paid bills</Heading>{!!problem&&<Notice>{problem}</Notice>}{bills.map(x=><View key={x.id} style={{gap:8}}><Row between><View style={{flex:1,minWidth:0}}><Body raw>{fill('Bill *',String(x.number))+' · '+fill('Table *',x.table_name)}</Body><Muted raw>{money(x.total)+' · '+say(ways.find(w=>w[0]===x.paid_how)?.[1]??'Paid')+' · '+when(x.paid_at!,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})}</Muted></View><Tap tone="quiet" label={x===b?'Close':'Show'} hint={fill(x===b?'Close bill *':'Show bill *',String(x.number))} press={()=>show(x===b?'':x.id)}/></Row>
  {x===b&&<><Sums bill={x}/>{boss&&!!x.table&&<Row><Tap label="It was not paid" tone="quiet" disabled={busy} press={()=>void undo(x)}/></Row>}</>}</View>)}</Card>
}
function Setup({client,workspace,denied,floor:d,changed}:Scope & {floor:Floor,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[text,type]=useState(''),[name,call]=useState(''),[edit,start]=useState(''),[renamed,rename]=useState(''),[rate,choose]=useState(String(d.gst.rate)),[code,write]=useState(d.gst.number??''),[told,tell]=useState('')
 const many=/^\d{1,3}$/.test(text.trim())&&Number(text)>=1&&Number(text)<=100?Number(text):0,taken=d.tables.map(t=>t.name),fresh=many?tableNames(many,taken):[]
 const run=async(fn:string,args:Record<string,unknown>,done:()=>void,note='')=>{tell('');if(await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()},{same:'You already have a table with this name.'})){done();if(note)tell(note)}changed()}
 const gstChanged=rate!==String(d.gst.rate)||code!==(d.gst.number??'');useUnsaved(gstChanged||!!name.trim()||!!edit)
 return <>{!!problem&&<Told>{problem}</Told>}{!!told&&<Told key={told} tone="warn">{told}</Told>}
 <Card><Heading>Add tables</Heading><Field label="How many tables do you have?" placeholder="12" keyboardType="number-pad" maxLength={3} editable={!busy} value={text} onChangeText={type}/>{!!fresh.length&&<Muted raw>{fill('Adds tables * to *',fresh[0],fresh.at(-1)!)}</Muted>}<Row><Tap label="Add these tables" tone="primary" disabled={busy||!fresh.length} press={()=>void run('add_dine_tables',{names:fresh},()=>type(''))}/></Row>
 <Field label="Or one with its own name" placeholder="Terrace 1" maxLength={20} editable={!busy} value={name} onChangeText={call}/><Row><Tap label="Add this table" disabled={busy||!name.trim()} press={()=>void run('add_dine_tables',{names:[name.trim()]},()=>call(''))}/></Row></Card>
 <Card><Heading>GST on the bill</Heading><Choice label="GST" options={[['0',say('No GST')],['5','5%'],['18','18%']]} value={rate} disabled={busy} pick={choose}/>{rate!=='0'&&<><Field label="Your GST number" autoCapitalize="characters" maxLength={20} editable={!busy} value={code} onChangeText={write}/>{!!code.trim()&&!goodGst(code)&&<Muted>A GST number has 15 letters and numbers, such as 29ABCDE1234F1Z5.</Muted>}</>}
 <Muted>Charge GST only if you are registered. Ask your accountant which rate is yours. Dish prices are taken as before GST.</Muted><Row><Tap label="Save GST" tone="primary" disabled={busy||!gstChanged||rate!=='0'&&!goodGst(code)} press={()=>void run('save_dine_settings',{expected:d.gst.version,gst_rate:Number(rate),gst_code:code.trim()||null},()=>{write(code.replace(/\s/g,'').toUpperCase())},'GST saved')}/></Row></Card>
 {!!d.tables.length&&<Card><Heading>Your tables</Heading>{d.tables.map(t=>edit===t.id?<View key={t.id} style={{gap:8}}><Field label="Name of this table" maxLength={20} editable={!busy} value={renamed} onChangeText={rename}/><Row><Tap label="Save name" tone="primary" disabled={busy||!renamed.trim()||renamed.trim()===t.name} press={()=>void run('rename_dine_table',{dine_table:t.id,expected:t.version,new_name:renamed.trim()},()=>start(''))}/><Tap label="Delete table" tone="danger" disabled={busy||!!t.bill} press={()=>void run('remove_dine_table',{dine_table:t.id,expected:t.version},()=>start(''))}/><Tap label="Close" hint="Close this table name" disabled={busy} press={()=>start('')}/></Row>{!!t.bill&&<Muted>This table is in use, so it cannot be deleted now.</Muted>}</View>:
 <Row between key={t.id}><View style={{flex:1,minWidth:0}}><Body raw>{fill('Table *',t.name)}</Body></View><Tap tone="quiet" label="Edit" hint={fill('Edit table *',t.name)} disabled={busy} press={()=>{start(t.id);rename(t.name)}}/></Row>)}</Card>}</>
}
