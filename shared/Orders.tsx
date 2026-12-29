import PracticeLink from './PracticeLink'
import React,{useRef,useState} from 'react'
import {Text,View} from 'react-native'
import {z} from 'zod'
import {OrderForm,OrderView,StatePill,day,useTyped,type Shop} from './Order'
import {Chips,Told,chipSize,useBar} from './Shell'
import {requestId,summary} from './crm'
import {toCsv} from './csv'
import {useAction,useLoad,type Session} from './data'
import {saveFile} from './files'
import {useLayout} from './layout'
import {leaving} from './leave'
import {stateWord} from './table'
import {fill,say,sayAs} from './say'
import {carts,money,openReturns,returnWord,orders,orderStates,typed} from './shop'
import {Card,Choice,Empty,Heading,Item,Muted,Notice,Pill,Row,Search,Tap,color} from './ui'

const totals=z.object({orders:z.number(),revenue:z.number(),left:z.number(),won:z.number()}),setting=z.object({minutes:z.number(),on:z.boolean(),may_export:z.boolean()})
const row=z.object({id:z.uuid(),number:z.number(),created_at:z.string(),state:z.string(),paid:z.string(),lead_name:z.string(),phone:z.string().nullable(),items:z.string().nullable(),subtotal:z.number(),delivery:z.number(),discount:z.number(),total:z.number(),address:z.string(),note:z.string(),courier:z.string(),tracking:z.string().nullable()})
const waits:[number,string][]=[[15,'15 minutes'],[30,'30 minutes'],[60,'1 hour'],[180,'3 hours'],[720,'12 hours'],[1440,'1 day'],[2880,'2 days'],[4320,'3 days']]
const arrived:Record<string,string>={created:'It arrived, with a new lead.',matched:'It arrived and joined a lead you already have.',updated:'It arrived.',exists:'This one had already arrived.',refused:'It was refused.'}
export default function Orders({client,workspace,role,denied}:Session & {denied:()=>void}){
 const {busy,problem,act}=useAction(denied),{text,type,search}=useTyped(),editor=role==='owner'||role==='manager',{food}=useLayout()
 const [view,filter]=useState(''),[offset,skip]=useState(0),[days,choose]=useState(30),[open,show]=useState(''),[told,warnFirst]=useState(''),[adding,add]=useState(false),[note,tell]=useState('')
 const left=view==='left',backs=view==='returns',asked=[search,view,offset].join('|')
 const list=useLoad(async()=>backs?{orders:[],carts:[],backs:openReturns.parse((await client.rpc('list_returns',{workspace,skip:offset}).throwOnError()).data)}:left?{orders:[],backs:[],carts:carts.parse((await client.rpc('list_carts',{workspace,skip:offset}).throwOnError()).data)}:{carts:[],backs:[],orders:orders.parse((await client.rpc('list_orders',{workspace,search,in_state:view,skip:offset}).throwOnError()).data)},workspace+asked)
 const sums=useLoad(async()=>totals.parse((await client.rpc('shop_summary',{workspace,days}).throwOnError()).data),workspace+days,true),now=useLoad(async()=>setting.parse((await client.rpc('shop_settings',{workspace}).throwOnError()).data),workspace,true)
 const reload=()=>{list.reload();sums.reload();now.reload()}
 // Kept when no answer comes, so pressing again cannot bring a second one.
 const tries=useRef<Record<string,string>>({})
 const practice=async(fn:string,replay?:string)=>{
   let result='';tell('');const request=replay??(tries.current[fn]??=requestId())
   const ok=await act(async()=>{result=z.string().parse((await client.rpc(fn,{workspace,request}).throwOnError()).data)})
   if(ok){if(!replay)delete tries.current[fn];tell(arrived[result]??'It arrived.')}
   reload();return ok?result:''
 }
 const save=()=>void act(async()=>{
   tell('');const rows:z.infer<typeof row>[]=[]
   for(;;){const page=z.array(row).parse((await client.rpc('export_orders',{workspace,after:rows.at(-1)?.id??null}).throwOnError()).data);rows.push(...page);if(page.length<500)break}
   rows.sort((a,b)=>a.number-b.number)
   await saveFile('orders.csv','text/csv','\uFEFF'+toCsv([['Number','Date','State','Payment','Name','Phone','Items','Items total','Delivery','Discount','Total','Address','Note','Courier','Tracking link'],
     ...rows.map(r=>[String(r.number),r.created_at,r.state,r.paid,r.lead_name,r.phone??'',r.items??'',typed(r.subtotal),typed(r.delivery),typed(r.discount),typed(r.total),r.address,r.note,r.courier,r.tracking??''])]))
   tell(rows.length===1?'Exported 1 order.':`Exported ${rows.length} orders.`)
 })
 const back=()=>{show('');warnFirst('');add(false);reload()}
 useBar(open||adding?{title:open?'Order details':'New order',back,backLabel:'Back to Orders'}:{refresh:reload,refreshLabel:'Refresh Orders'})
 if(open)return <OrderView client={client} workspace={workspace} id={open} writer={role!=='analyst'} denied={denied} changed={()=>{}} first={told}/>
 if(adding)return <ForWhom client={client} workspace={workspace} denied={denied} close={back} saved={(id,told='')=>{add(false);warnFirst(told);show(id)}}/>
 const t=sums.data,rows=list.data?backs?list.data.backs:left?list.data.carts:list.data.orders:[]
 return <><Row><Tap tone="primary" label="New order" press={()=>add(true)}/>{now.data?.may_export&&<Tap label="Export orders" disabled={busy} press={save}/>}</Row>
 {!!problem&&<Told>{problem}</Told>}{!!note&&<Told key={note} tone="warn">{note}</Told>}
 <Row>{([[1,'Today'],[7,'7 days'],[30,'30 days'],[90,'90 days']] as const).map(([d,label])=><Tap key={d} style={chipSize} label={label} hint={'Totals for: '+say(label)} selected={days===d} press={()=>choose(d)}/>)}</Row>
 {sums.failed?<Notice>Could not load the totals.</Notice>:<View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>{([['Orders',t&&String(t.orders)],['Sales',t&&money(t.revenue)],['Left carts',t&&String(t.left)],['Bought after a reminder',t&&String(t.won)]] as const).map(([label,value])=><View key={label} style={{flexGrow:1,flexBasis:140,gap:2,padding:14,borderRadius:16,backgroundColor:color.card}}><Muted>{label}</Muted><Text style={{fontSize:24,fontWeight:'500',color:color.ink}}>{value??'…'}</Text></View>)}</View>}
 <Muted>Sales leave out cancelled and returned orders. No payment is made in this app.</Muted>
 {!left&&!backs&&<Card style={{padding:6,borderRadius:26}}><Search label="Search orders" placeholder="Order number, name or phone" maxLength={60} value={text} onChangeText={v=>{type(v);skip(0)}}/></Card>}
 <View style={{marginHorizontal:-16}}><Chips>{([['','All',''],['left','Left carts',''],['returns','Returns',''],...orderStates.map(([id])=>[id,...stateWord(id,food)])] as [string,string,string][]).map(([id,label,key])=>{const word=key?sayAs(label,key):say(label);return <Tap raw key={id} style={chipSize} label={word} hint={'Show orders: '+word} selected={view===id} press={()=>{filter(id);skip(0)}}/>})}</Chips></View>
 {list.failed?<><Notice>Could not load orders.</Notice><Row><Tap label="Try again" hint="Load orders again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:<>
 {!rows.length?<Empty icon="cart" title={backs?'No open returns':left?'No left carts':search||view?'No matching orders':'No orders yet'} help={left||backs||search||view?undefined:'Add one here, in a chat or on a lead.'}/>:<Card style={{paddingHorizontal:0,paddingVertical:8,gap:0}}>
 {backs?list.data.backs.slice(0,20).map(r=><Item raw key={r.id} title={`#${r.number} · ${r.lead_name}`} label={'Open the return of order '+r.number} beside={<Pill label={returnWord(r)} tone={r.late?'bad':'warn'}/>} detail={[r.items,r.refund?fill('Refund *',money(r.refund)):''].filter(Boolean).join(' · ')} press={()=>show(r.order)}/>):
 left?list.data.carts.slice(0,20).map(c=><View key={c.id} style={{paddingHorizontal:16,paddingVertical:10,gap:2}}><Row between><Text style={{fontSize:16,color:color.ink}}>{c.lead_name+' · '+money(c.total)}</Text>{c.reminded&&<Pill label="Reminder sent"/>}</Row><Muted raw>{c.items+' · '+day(c.at)}</Muted></View>):
 list.data.orders.slice(0,20).map(o=><Item raw key={o.id} title={`#${o.number} · ${o.lead_name}`} label={'Open order '+o.number} beside={<StatePill state={o.state} pickup={o.pickup}/>} detail={[money(o.total),o.items].filter(Boolean).join(' · ')} press={()=>show(o.id)}/>)}</Card>}
 {(offset>0||rows.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{rows.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</>}
 {editor&&now.data&&<Card><Heading>Left carts</Heading><Choice label="A cart counts as left after" value={String(now.data.minutes)} options={waits.map(([n,label])=>[String(n),say(label)] as [string,string])} disabled={busy} pick={m=>void act(async()=>{await client.rpc('save_shop_settings',{workspace,minutes:Number(m)}).throwOnError()}).then(()=>now.reload())}/>
 <Muted>Then an automation that starts with a left cart can remind the customer, once. Buying stops the reminder.</Muted></Card>}
 {role==='owner'&&<Card><Heading>Try it</Heading><Muted>No outside shop is connected. These buttons bring a made-up cart or order, as a real shop would.</Muted><Row><Tap label="Try a left cart" disabled={busy} press={()=>void practice('practice_cart')}/><Tap label="Try an order from your shop" disabled={busy} press={()=>void practice('practice_order')}/></Row></Card>}
 {role==='owner'&&<PracticeLink key={workspace} busy={busy} label="Simulate a shop order" run={id=>practice('practice_order',id)}/>}</>
}
// First the person, then the order: an order always belongs to a lead.
function ForWhom({client,workspace,denied,close,saved}:Shop & {denied:()=>void,close:()=>void,saved:(id:string,told?:string)=>void}){
 const {text,type,search}=useTyped(),[lead,pick]=useState<{id:string,name:string}|null>(null)
 const list=useLoad(async()=>summary.parse((await client.rpc('find_leads',{workspace,search,in_stage:null,skip:0}).throwOnError()).data),workspace+search)
 if(lead)return <Card><OrderForm client={client} workspace={workspace} lead={lead.id} name={lead.name} denied={denied} close={()=>leaving(close)} saved={saved}/></Card>
 return <Card><Heading>Who is it for?</Heading><Search label="Search leads" placeholder="Name, phone, tag or detail" maxLength={60} value={text} onChangeText={type}/>
 {list.failed?<Notice>Could not load leads. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>No matching leads</Muted>:<View style={{marginHorizontal:-16}}>{list.data.slice(0,10).map(l=><Item raw avatar key={l.id} title={l.name} label={fill('Order for *',l.name)} detail={l.phone??undefined} press={()=>pick(l)}/>)}</View>}</Card>
}
