import React,{useEffect,useRef,useState} from 'react'
import {Image,View} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import Icon from './Icon'
import OrderPay from './OrderPay'
import {useLayout} from './layout'
import SendGoods from './SendGoods'
import {foodMarks,kitchenMoves,stateWord} from './table'
import Returns from './Returns'
import {requestId} from './crm'
import {shelfOf} from './shelf'
import {couponProblems} from './coupon'
import {useAction,useLoad} from './data'
import {useUnsaved} from './leave'
import {picture} from './marketing'
import {fill,say,sayAs,when} from './say'
import {returnSteps,goodSite,money,moveWords,order,orderStates,paidWords,paiseOf,products,quote,stateTone,typed,type Order,type Product} from './shop'
import {Body,Card,Field,Heading,IconTap,Muted,Notice,Pill,Row,Search,Switch,Tap,color} from './ui'

export type Shop={client:SupabaseClient,workspace:string}
export const StatePill=({state,pickup}:{state:string,pickup?:boolean})=>{const {food}=useLayout();return <Pill raw tone={stateTone(state)} label={sayAs(...stateWord(state,food,pickup))}/>}
export const day=(at:string)=>when(at,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'})
export const stockText=(p:{stock:number|null})=>p.stock===null?'':p.stock===0?'Out of stock':p.stock<=5?`Only ${p.stock} left`:p.stock+' in stock'
// A picture that is asked for when it is shown. of: which one, so that a new picture is loaded again.
export function Photo({client,fn,args,of,label,size}:{client:SupabaseClient,fn:string,args:Record<string,unknown>,of:string,label:string,size?:number}){
 const seen=useLoad(async()=>picture.parse((await client.rpc(fn,args).throwOnError()).data),of,true)
 const box=size?{width:size,height:size,borderRadius:8,backgroundColor:color.soft}:{width:'100%' as const,aspectRatio:1.3,borderRadius:8,backgroundColor:color.soft}
 if(!seen.data)return <View style={[box,{alignItems:'center',justifyContent:'center'}]}>{size?<Icon name="picture" tint={color.muted}/>:<Muted>{seen.loading?'Loading picture…':'This picture is not available any more.'}</Muted>}</View>
 return <Image source={{uri:`data:${seen.data.type};base64,${seen.data.data}`}} accessible accessibilityLabel={label} resizeMode="cover" style={box}/>
}
export function ProductLine({client,workspace,p,children,gone}:Shop & {gone?:boolean,p:Product,children?:React.ReactNode}){
 return <View style={{flexDirection:'row',gap:12,alignItems:'center'}}>
 {p.photo?<Photo client={client} fn="product_photo" args={{workspace,product:p.id}} of={p.photo} size={52} label={fill('Picture of *',p.name)}/>:<View aria-hidden style={{width:52,height:52,borderRadius:8,backgroundColor:color.soft,alignItems:'center',justifyContent:'center'}}><Icon name="bag" tint={color.muted}/></View>}
 <View style={{flex:1,minWidth:0,gap:2}}><Body strong raw>{p.name}</Body><Muted raw>{[p.sale===null?money(p.price):fill('* instead of *',money(p.sale),money(p.price)),p.code,p.choices?fill(p.choices===1?'* choice':'* choices',String(p.choices)):''].filter(Boolean).join(' · ')}</Muted>{(!!p.pack||!!p.minimum||!!p.tiers.length)&&<Muted raw>{[p.pack,p.minimum&&fill('Smallest order: *',String(p.minimum)),...p.tiers.map(t=>fill('From *: *',String(t.from),money(t.price)))].filter(Boolean).join(' · ')}</Muted>}
 {(p.stock!==null||!p.shown||!!p.food||gone)&&<Row>{gone&&<Pill tone="bad" label="Sold out for today"/>}{foodMarks.filter(m=>m[0]===p.food).map(([id,label,tone])=><Pill key={id} tone={tone} label={label}/>)}{p.stock!==null&&<Pill tone={p.stock===0?'bad':p.stock<=5?'warn':'good'} label={stockText(p)}/>}{!p.shown&&<Pill tone="warn" label="Hidden"/>}</Row>}</View>{children}</View>
}
// Waits until the person stops typing.
export function useTyped(first=''){
 const [text,type]=useState(first),[search,find]=useState(first.trim())
 useEffect(()=>{if(text.trim()===search)return;const timer=setTimeout(()=>find(text.trim()),350);return ()=>clearTimeout(timer)},[text,search])
 return {text,type,search}
}
// Shown products only: hidden ones are not for customers. whole: a product with sizes and colours is taken as it is; otherwise one of them is asked for.
export function ProductPicker({client,workspace,word,choose,disabled=false,whole=false}:Shop & {word:string,choose:(p:Product,extras:{name:string,price:number}[])=>void,disabled?:boolean,whole?:boolean}){
 const {text,type,search}=useTyped()
 const list=useLoad(async()=>products.parse((await client.rpc('list_products',{workspace,search,kind:'shown',skip:0}).throwOnError()).data),workspace+search)
 const shelf=useLoad(async()=>shelfOf.parse((await client.rpc('shelf',{workspace}).throwOnError()).data),workspace+'shelf',true),more=(p:Product)=>shelf.data?.extras[p.id]?.list??[],gone=(p:Product)=>!!shelf.data?.sold_out.includes(p.id)
 const [open,look]=useState<Product|null>(null),kinds=useLoad(async()=>open?products.parse((await client.rpc('list_choices',{workspace,product:open.id}).throwOnError()).data):[],workspace+(open?.id??''),true)
 if(open)return <><Row between><View style={{flexShrink:1}}><Body strong raw>{fill('Which *?',open.name)}</Body></View><Tap tone="quiet" label="All products" press={()=>look(null)}/></Row>
 {kinds.failed?<><Notice>Could not load products.</Notice><Row><Tap label="Try again" hint="Load products again" press={kinds.reload}/></Row></>:!kinds.data||kinds.loading?<Muted>Loading…</Muted>:kinds.data.map(p=><ProductLine key={p.id} client={client} workspace={workspace} p={p}><Tap label={word} hint={word+' '+p.name} disabled={disabled} press={()=>{const extras=more(open);look(null);choose(p,extras)}}/></ProductLine>)}</>
 return <><Search label="Search products" placeholder="Name or code" maxLength={60} value={text} onChangeText={type}/>
 {list.failed?<><Notice>Could not load products.</Notice><Row><Tap label="Try again" hint="Load products again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:<>
 {!list.data.length&&<Muted>{search?'No matching products':'No shown products yet. An owner or manager adds them in More, Products.'}</Muted>}
 {list.data.slice(0,20).map(p=><ProductLine key={p.id} client={client} workspace={workspace} p={p} gone={gone(p)}><Tap label={word} hint={word+' '+p.name} disabled={disabled||gone(p)&&!whole} press={()=>p.choices&&!whole?look(p):choose(p,more(p))}/></ProductLine>)}
 {list.data.length>20&&<Muted>There are more. Search to find the others.</Muted>}</>}</>
}
type Pick={key:string,line?:string,product?:string,name:string,price:number,quantity:string,least?:number|null,offers?:{name:string,price:number}[],extras?:string[]}
const count=(q:string)=>/^[1-9]\d{0,4}$/.test(q.trim())?Number(q):0
// A new order, or changes to one that is not confirmed yet. The server adds it up; this page only shows the sum.
// look: loads the order again, because somebody may have changed it. latest: starts over from what is saved now.
export function OrderForm({client,workspace,lead,name,start,close,saved,denied,look,latest}:Shop & {lead:string,name:string,start?:Order,close:()=>void,saved:(id:string,told?:string)=>void,denied:()=>void,look?:()=>void,latest?:()=>void}){
 const {busy,problem,act}=useAction(denied),{food}=useLayout(),[pickup,fetch]=useState(start?.pickup??false)
 const [items,set]=useState<Pick[]>(()=>start?.lines.map(l=>({key:l.id,line:l.id,product:l.product_id??undefined,name:l.name,price:l.price,quantity:String(l.quantity)}))??[])
 const [send,deliver]=useState(typed(start?.delivery||null)),[less,reduce]=useState(typed(start?.coupon?null:start?.discount||null)),[address,place]=useState(start?.address??''),[note,write]=useState(start?.note??''),[code,use]=useState(start?.coupon??''),[adding,add]=useState(!start)
 // The same number is used again when the answer to a new order is lost.
 const id=useRef(start?.id??requestId()),version=useRef(start?.version??null).current,stale=!!start&&start.version!==version
 const coupon=code.trim().toUpperCase(),live=useLoad(async()=>z.array(z.string()).parse((await client.rpc('live_coupons',{workspace}).throwOnError()).data),workspace)
 const delivery=paiseOf(send),discount=coupon?0:paiseOf(less),wrong=items.some(i=>!count(i.quantity))||delivery===undefined||discount===undefined
 const sent=items.map(i=>i.line?{line:i.line,quantity:count(i.quantity)}:{product:i.product,quantity:count(i.quantity),...(i.extras?.length?{extras:i.extras}:{})}),ready=!wrong&&!!items.length
 const first=useRef(JSON.stringify([sent,delivery,discount,address,note,coupon,pickup])).current,key=ready?JSON.stringify([sent,delivery,discount,coupon]):''
 useUnsaved(JSON.stringify([sent,delivery,discount,address,note,coupon,pickup])!==first)
 const sum=useLoad(async()=>ready?quote.parse((await client.rpc('price_order',{workspace,purchase:start?.id??null,items:sent,shipping:delivery??0,discount:discount??0,lead,...(coupon?{coupon}:{})}).throwOnError()).data):null,key)
 const total=ready&&sum.of===key&&!sum.loading?sum.data:null
 // A price that changed meanwhile is shown at its line too, not only in the total.
 useEffect(()=>{if(total&&total.lines.some((l,n)=>items[n]&&l.price!==items[n].price))set(items.map((i,n)=>({...i,price:total.lines[n]?.price??i.price})))},[total])
 useEffect(()=>{if(sum.failed)look?.()},[sum.failed])
 // The answer to these changes was lost, but they are what is saved now.
 const tried=useRef('')
 useEffect(()=>{if(stale&&tried.current===JSON.stringify([start!.lines.map(l=>[l.name,l.quantity]),start!.delivery,start!.coupon?0:start!.discount,start!.address,start!.note,start!.coupon??'',start!.pickup]))saved(start!.id)},[stale])
 const nameOf=(i:Pick)=>i.extras?.length?`${i.name} (${i.extras.join(', ')})`:i.name
 const choose=(p:Product,offers:{name:string,price:number}[])=>{
   // With extras each one is its own line, because the next guest may want it another way.
   const at=offers.length?-1:items.findIndex(i=>i.product===p.id)
   set(at<0?[...items,{key:p.id+(offers.length?requestId():''),offers,product:p.id,name:p.name,price:p.sale??p.price,quantity:String(p.minimum??1),least:p.minimum}]:items.map((i,n)=>n===at?{...i,quantity:String(Math.min(99999,count(i.quantity)+1))}:i));add(false)
 }
 const save=async()=>{
   if(!total||total.coupon_problem)return
   let exists=false;tried.current=JSON.stringify([items.map(i=>[nameOf(i),count(i.quantity)]),delivery??0,discount??0,address.trim(),note.trim(),coupon,pickup])
   const done=await act(async()=>{try{await client.rpc('save_order',{workspace,lead,purchase:id.current,expected:version,items:sent,shipping:delivery??0,discount:discount??0,address:address.trim(),note:note.trim(),agreed:total.total,...(coupon?{coupon}:{}),...(food?{pickup}:{})}).throwOnError()}catch(error){exists=error instanceof Object&&'code' in error&&error.code==='23505';if(!exists)throw error}},
     {changed:'A price, a product or this order changed meanwhile. Check the new total and save again.',lost:'No confirmation received. Save again safely. The same order will not be added twice.'})
   if(done)saved(id.current,exists?'This order was already added, without your last changes. This is what was saved.':undefined);else{sum.reload();look?.()}
 }
 return <View style={{gap:12}}><Muted>{fill('For *',name)}</Muted>
 {items.map((i,n)=><React.Fragment key={i.key}><View style={{flexDirection:'row',gap:10,alignItems:'center'}}><View style={{flex:1,minWidth:0}}><Body strong raw>{i.name}</Body><Muted raw>{money(i.price)}</Muted></View>
 <View style={{width:76}}><Field bare label={fill('How many *',i.name)} keyboardType="numeric" maxLength={5} editable={!busy} value={i.quantity} onChangeText={quantity=>set(items.map((x,m)=>m===n?{...x,quantity}:x))} style={{textAlign:'center'}}/></View>
 <IconTap icon="close" label={'Take out '+i.name} tint={color.muted} disabled={busy} press={()=>set(items.filter((_,m)=>m!==n))}/></View>
 {!!i.offers?.length&&!i.line&&<Row>{i.offers.map(e=>{const on=!!i.extras?.includes(e.name);return <Tap raw key={e.name} label={e.price?`${e.name} +${money(e.price)}`:e.name} hint={fill('Add * to *',e.name,i.name)} selected={on} disabled={busy||!on&&(i.extras?.length??0)>=6} press={()=>set(items.map((x,m)=>m===n?{...x,extras:i.offers!.map(o=>o.name).filter(o=>o===e.name?!on:x.extras?.includes(o))}:x))}/>})}</Row>}</React.Fragment>)}
 {items.filter(i=>i.least&&count(i.quantity)&&count(i.quantity)<i.least).map(i=><Notice tone="warn" key={i.key}>{fill('* is below the smallest order of *. You can still save.',i.name,String(i.least))}</Notice>)}
 {adding&&items.length<50?<View style={{gap:12}}><ProductPicker client={client} workspace={workspace} word="Add" disabled={busy} choose={choose}/></View>:items.length<50&&<Row><Tap label={food?'Add a dish':'Add a product'} disabled={busy} press={()=>add(true)}/></Row>}
 {!!items.length&&<>
 {food&&<><Body strong>How does the guest get it?</Body><Row><Tap label="Deliver it" selected={!pickup} disabled={busy} press={()=>fetch(false)}/><Tap label="Guest picks it up" selected={pickup} disabled={busy} press={()=>{fetch(true);deliver('');place('')}}/></Row></>}
 {items.some(i=>!count(i.quantity))&&<Muted>Write how many, from 1 to 99999.</Muted>}
 <View style={{flexDirection:'row',gap:12}}><View style={{flex:1}}><Field label="Delivery charge" placeholder="₹0" keyboardType="decimal-pad" maxLength={16} editable={!busy&&!(food&&pickup)} value={send} onChangeText={deliver}/></View><View style={{flex:1}}><Field label="Discount" placeholder="₹0" keyboardType="decimal-pad" maxLength={16} editable={!busy&&!coupon} value={coupon?typed(total?.discount||null):less} onChangeText={reduce}/></View></View>
 {(!!live.data?.length||!!start?.coupon||!!coupon)&&<><Field label="Coupon code (optional)" autoCapitalize="characters" maxLength={20} editable={!busy} value={code} onChangeText={use}/>
 {coupon?<>{!!total?.coupon_problem?<Notice>{total.coupon_problem==='minimum'?fill('This code needs an order of * or more.',money(total.minimum??0)):couponProblems[total.coupon_problem]??'This code has ended.'}</Notice>:<Muted>The code sets the discount.</Muted>}</>:<Row>{live.data?.slice(0,6).map(c=><Tap raw key={c} label={c} hint={fill('Use code *',c)} disabled={busy} press={()=>use(c)}/>)}</Row>}</>}
 {(delivery===undefined||discount===undefined)&&<Muted>Enter an amount in rupees, for example 1299 or 1299.50.</Muted>}
 {!(food&&pickup)&&<Field label="Delivery address (optional)" multiline maxLength={500} editable={!busy} value={address} onChangeText={place} style={{minHeight:72,textAlignVertical:'top'}}/>}
 <Field label="Note for your team (optional)" multiline maxLength={1000} editable={!busy} value={note} onChangeText={write}/>
 {!!total?.credit?.over&&<Notice tone="warn">{[fill('This order takes the company over its credit limit of *. You can still save.',money(total.credit.limit)),total.credit.used?fill('They still have to pay * for earlier orders.',money(total.credit.used)):''].filter(Boolean).join(' ')}</Notice>}
 {ready&&!stale&&(sum.failed?<Notice>This order could not be added up. The discount may be too high, or a product was hidden.</Notice>:<Row between><Body strong>Total</Body><Heading raw>{total?money(total.total):'…'}</Heading></Row>)}</>}
 {stale?<><Notice>Somebody else changed this order, so your changes cannot be saved.</Notice><Row><Tap tone="primary" label="Show the latest version" press={latest!}/></Row></>:!!problem&&<Notice>{problem}</Notice>}
 <Row><Tap tone="primary" label={start?'Save changes':'Add order'} disabled={busy||!total||!!total.coupon_problem||stale} press={()=>void save()}/><Tap label="Cancel" hint="Cancel this order form" disabled={busy} press={close}/></Row></View>
}
const eventWords:Record<string,string>={made:'Order added',edited:'Items changed',delivery:'Delivery details changed',part:'Goods sent',unpart:'Goods taken back from the list'}
const eventText=(e:Order['events'][number],food:boolean,pickup:boolean)=>{const s=e.kind==='state'&&e.detail?stateWord(e.detail,food,pickup):undefined;return (e.kind==='part'||e.kind==='unpart')&&e.detail?say(eventWords[e.kind])+': '+e.detail:e.kind==='return'?say(returnSteps.find(x=>x[0]===e.detail)?.[1]??'Return closed'):s?sayAs(...s):e.kind==='paid'?say(paidWords.find(x=>x[0]===e.detail)?.[1]??'Paid'):say(e.kind==='made'&&!e.by?'Came from the shop':eventWords[e.kind]??e.kind)}
// Everything about one order. `writer` shows the buttons.
// first: something to say about it when it opens.
export function OrderView({client,workspace,id,writer,denied,changed,first='',thread}:Shop & {thread?:string,id:string,writer:boolean,denied:()=>void,changed:()=>void,first?:string}){
 const {food,trade}=useLayout(),{busy,problem,act}=useAction(denied),[note,tell]=useState(first),[round,again]=useState(0),[asking,ask]=useState(''),[restock,back]=useState(true),[editing,edit]=useState<''|'items'|'delivery'>('')
 const item=useLoad(async()=>order.parse((await client.rpc('get_order',{workspace,purchase:id}).throwOnError()).data),workspace+id,true),o=item.data
 const run=async(fn:string,args:Record<string,unknown>,meanwhile?:string)=>{
   let answer:unknown=null;tell('')
   const done=await act(async()=>{answer=(await client.rpc(fn,{workspace,purchase:id,expected:o?.version,...args}).throwOnError()).data},{changed:meanwhile})
   item.reload();if(done)changed()
   return {done,answer}
 }
 const move=async(next:string)=>{
   const {done,answer}=await run('move_order',{next_state:next,restock});if(!done)return
   ask('');const short=z.array(z.string()).catch([]).parse(answer);if(short.length)tell(fill('Not enough in stock: *. Nothing was changed.',short.join(', ')))
 }
 if(item.failed)return <><Notice>Could not load this order. You may no longer have access.</Notice><Row><Tap label="Try again" hint="Load this order again" press={item.reload}/></Row></>
 if(!o)return <Muted>Loading…</Muted>
 if(editing==='items')return <Card><Heading>Change items</Heading><OrderForm key={round} client={client} workspace={workspace} lead={o.lead_id} name={o.lead_name} start={o} look={item.reload} latest={()=>{if(o.state==='new')again(round+1);else edit('')}} denied={denied} close={()=>{edit('');item.reload()}} saved={()=>{edit('');item.reload();changed()}}/></Card>
 const words=food?{...moveWords,...kitchenMoves(o.pickup)}:moveWords,taken=o.lines.some(l=>l.taken),line=(label:string,value:string)=><Row between><Muted>{label}</Muted><Muted raw>{value}</Muted></Row>
 return <>{[problem,note].filter(Boolean).map(t=><Notice key={t}>{t}</Notice>)}
 <Card><Row between><Heading raw>{fill('Order *','#'+o.number)}</Heading><StatePill state={o.state} pickup={o.pickup}/></Row>{food&&<Row><Pill label={o.pickup?'Picked up here':'Delivery'}/></Row>}<Muted raw>{o.lead_name+' · '+day(o.created_at)}</Muted>{!!o.external&&<Muted raw>{fill('Number in your shop: *',o.external)}</Muted>}
 {o.lines.map(l=><View key={l.id} style={{flexDirection:'row',gap:12}}><View style={{flex:1,minWidth:0}}><Body raw>{l.name}</Body><Muted raw>{`${l.quantity} × ${money(l.price)}`}</Muted></View><Body raw>{money(l.sum)}</Body></View>)}
 <View style={{gap:4,borderTopWidth:1,borderColor:color.line,paddingTop:12}}>{o.delivery>0&&line('Delivery charge',money(o.delivery))}{o.discount>0&&<Row between><Muted raw>{o.coupon?fill('Discount with *',o.coupon):say('Discount')}</Muted><Muted raw>{'− '+money(o.discount)}</Muted></Row>}<Row between><Body strong>Total</Body><Heading raw>{money(o.total)}</Heading></Row></View>
 {writer&&(asking?<View style={{gap:10}}><Body>{asking==='cancelled'?'Cancel this order? This cannot be undone.':'Mark this order as returned? This cannot be undone.'}</Body>{taken&&<Switch label="Put back in stock" on={restock} set={back} disabled={busy}/>}<Row><Tap tone="danger" label={moveWords[asking]} disabled={busy} press={()=>void move(asking)}/><Tap label="Go back" disabled={busy} press={()=>ask('')}/></Row></View>:
 (!!o.moves.length||o.state==='new')&&<Row>{o.moves.filter(m=>(m!=='returned'||!o.can_return)&&!(trade&&(m==='shipped'||m==='delivered'&&o.state!=='shipped'))).map((m,i)=>m==='cancelled'||m==='returned'?<Tap key={m} tone="quiet" label={moveWords[m]} disabled={busy||item.loading} press={()=>{back(true);ask(m)}}/>:<Tap key={m} tone={i?'soft':'primary'} label={words[m]??m} disabled={busy||item.loading} press={()=>void move(m)}/>)}{o.state==='new'&&<Tap label="Change items" disabled={busy} press={()=>edit('items')}/>}</Row>)}
 {writer&&!food&&o.moves.includes('shipped')&&(!o.courier||!o.tracking)&&<Muted>Add the courier and the tracking link first if your automatic message has them. Without them it is not sent.</Muted>}
 {writer&&o.state==='new'&&<Muted>{food?'Accepting takes counted dishes out of your stock.':'Confirming takes the items out of your stock.'}</Muted>}</Card>
 {(trade||!!o.parts.length)&&<SendGoods o={o} writer={writer} busy={busy||item.loading} run={(fn,args)=>run(fn,args,'This order just changed. Check it and try again.')}/>}
 <OrderPay {...{client,workspace,denied,o,writer,thread}} locked={busy||item.loading} note={paid=>void run('mark_order_paid',{paid})} changed={()=>{item.reload();changed()}}/>
 <Returns {...{client,workspace,denied,o,writer}} locked={busy||item.loading} changed={()=>{item.reload();changed()}}/>
 {editing==='delivery'?<Delivery o={o} busy={busy} close={()=>edit('')} save={async v=>{if((await run('save_delivery',v,'Somebody else changed this order. What you typed is still here. Check it and save again.')).done)edit('')}}/>:
 <Card><Row between><Heading>Delivery</Heading>{writer&&<Tap tone="quiet" label="Edit" hint="Edit delivery" disabled={busy} press={()=>edit('delivery')}/>}</Row>
 {!o.address&&!o.courier&&!o.tracking&&!o.note&&<Muted>No address, courier or tracking link yet.</Muted>}
 {([['Address',o.address],['Courier',o.courier],['Tracking link',o.tracking],['Note for your team',o.note]] as const).map(([label,value])=>!!value&&<View key={label} style={{gap:2}}><Muted>{label}</Muted><Body raw>{value}</Body></View>)}</Card>}
 <Card><Heading>History</Heading>{o.events.map(e=><View key={e.id}><Body raw>{eventText(e,food,o.pickup)}</Body><Muted raw>{[day(e.at),e.by==='You'||e.by==='Teammate'?say(e.by):e.by].filter(Boolean).join(' · ')}</Muted></View>)}</Card></>
}
// What was typed stays, whatever happens to the order meanwhile. A field nobody touched follows the order.
function Delivery({o,busy,close,save}:{o:Order,busy:boolean,close:()=>void,save:(v:Record<string,unknown>)=>Promise<void>}){
 type Name='address'|'courier'|'tracking'|'note'
 const now={address:o.address,courier:o.courier,tracking:o.tracking??'',note:o.note},[mine,type]=useState<Partial<Record<Name,string>>>({}),began=useRef(now).current,v={...now,...mine},names=Object.keys(now) as Name[]
 useUnsaved(names.some(n=>v[n]!==now[n]))
 const good=goodSite(v.tracking.trim(),200),field=(n:Name)=>({editable:!busy,value:v[n],onChangeText:(text:string)=>type({...mine,[n]:text})})
 const theirs=(n:Name)=>now[n]!==began[n]&&v[n]!==now[n]&&<Muted raw>{now[n]?fill('Saved by somebody else: *',now[n]):say('Somebody else made this empty.')}</Muted>
 return <Card><Heading>Delivery</Heading><Field label="Address" multiline maxLength={500} {...field('address')} style={{minHeight:72,textAlignVertical:'top'}}/>{theirs('address')}
 <Field label="Courier" maxLength={60} {...field('courier')}/>{theirs('courier')}<Field label="Tracking link" placeholder="https://" autoCapitalize="none" keyboardType="url" maxLength={200} {...field('tracking')}/>{!good&&<Muted>The link must start with https://.</Muted>}{theirs('tracking')}
 <Field label="Note for your team" multiline maxLength={1000} {...field('note')}/>{theirs('note')}
 <Row><Tap tone="primary" label="Save delivery" disabled={busy||!good} press={()=>void save({address:v.address,note:v.note,courier:v.courier,tracking:v.tracking.trim()||null})}/><Tap label="Cancel" hint="Cancel delivery" disabled={busy} press={close}/></Row></Card>
}
