import React,{useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useTell} from './FrontDesk'
import {ProductPicker,type Shop} from './Order'
import {useAction,useLoad} from './data'
import {fill} from './say'
import {money,paiseOf,typed} from './shop'
import type {Dealer} from './trade'
import {Body,Field,Muted,Notice,Row,Tap,color} from './ui'

type Scope=Shop&{denied:()=>void}
const rows=z.array(z.object({product:z.uuid(),name:z.string(),usual:z.number(),price:z.number()}))
type Line={product:string,name:string,usual:number,price?:number}
// The prices of one company. Everybody who sells sees them; an owner or manager sets them.
export default function DealerPrices({client,workspace,denied,item:d,boss,close,changed}:Scope&{item:Dealer,boss:boolean,close:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),list=useLoad(async()=>rows.parse((await client.rpc('dealer_prices',{workspace,dealer:d.id}).throwOnError()).data),workspace+d.id+'prices'),[one,open]=useState<Line|null>(null),[price,type]=useState(''),[adding,add]=useState(false),[credit,limit]=useState(typed(d.credit))
 const cost=paiseOf(price),most=paiseOf(credit)
 const set=async(product:string,price:number|null)=>{if(await act(async()=>{await client.rpc('set_dealer_price',{workspace,dealer:d.id,product,price}).throwOnError()}))open(null);list.reload()}
 const cap=async()=>{await act(async()=>{await client.rpc('set_credit',{workspace,dealer:d.id,expected:d.version,credit_limit:most??null}).throwOnError()});changed()}
 const look=(l:Line)=>{add(false);open(l);type(l.price===undefined?'':typed(l.price))}
 return <View style={{gap:10,borderTopWidth:1,borderColor:color.line,paddingTop:10}}>{!!problem&&<Notice>{problem}</Notice>}
 <Body strong>Prices for this company</Body><Muted>Orders for its people use these by themselves. When your usual price or bulk price is lower, they get that one.</Muted>
 {one?<><Body raw>{one.name}</Body><Muted raw>{fill('Usual price: *',money(one.usual))}</Muted><Field label="Price for this company" placeholder="₹0" keyboardType="decimal-pad" maxLength={14} editable={!busy} value={price} onChangeText={type}/>{typeof cost==='number'&&cost>=one.usual&&<Muted>This is not lower than the usual price, so it changes nothing.</Muted>}
 <Row><Tap tone="primary" label="Save price" disabled={busy||typeof cost!=='number'||cost>1e9} press={()=>void set(one.product,cost!)}/>{one.price!==undefined&&<Tap tone="quiet" label="Back to the usual price" disabled={busy} press={()=>void set(one.product,null)}/>}<Tap label="Cancel" disabled={busy} press={()=>open(null)}/></Row></>
 :adding?<><ProductPicker client={client} workspace={workspace} word="Choose" choose={p=>look({product:p.id,name:p.name,usual:p.sale??p.price,price:list.data?.find(l=>l.product===p.id)?.price})}/><Row><Tap label="Cancel" press={()=>add(false)}/></Row></>
 :<>{list.failed?<Row><Tap label="Try again" press={list.reload}/></Row>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Muted>No own prices yet.</Muted>:list.data.map(l=><Row key={l.product} between><View style={{flex:1,minWidth:0}}><Body raw>{l.name}</Body><Muted raw>{fill('* instead of *',money(l.price),money(l.usual))}</Muted></View>{boss&&<Tap tone="quiet" label="Change" hint={fill('Change the price of *',l.name)} disabled={busy} press={()=>look(l)}/>}</Row>)}
 {boss&&<><Row><Tap label="Add a price" disabled={busy} press={()=>add(true)}/></Row><Field label="Credit limit (optional)" placeholder="₹50,000" keyboardType="decimal-pad" maxLength={16} editable={!busy} value={credit} onChangeText={limit}/><Muted>The team sees a warning when an order goes over it. They can still save the order.</Muted><Row><Tap label="Save credit limit" disabled={busy||most===undefined||most===d.credit} press={()=>void cap()}/></Row></>}<Row><Tap label="Close" hint="Close prices and credit" disabled={busy} press={close}/></Row></>}</View>
}
export function SendPrices({lead,...scope}:Scope&{lead:string}){
 const {busy,problem,act,warn,send}=useTell(scope),[done,sent]=useState(false)
 const go=async()=>{let ok=false;if(await act(async()=>{ok=await send('prices','send_prices',{lead})},{changed:'This company has no own prices yet.'})){if(ok)sent(true);else warn('Not sent. This customer has no open chat now. Call them instead.')}}
 return <>{!!problem&&<Notice>{problem}</Notice>}<Row><Tap label={done?'Price list sent':'Send their price list'} disabled={busy||done} press={()=>void go()}/></Row></>
}
