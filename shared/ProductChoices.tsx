import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {Told,useBar} from './Shell'
import {useAction,useLoad} from './data'
import {useUnsaved} from './leave'
import type {Shop} from './Order'
import {fill} from './say'
import {combine,listed,money,mostChoices,paiseOf,products,typed,wholeOf,type Choice,type Product} from './shop'
import {Body,Card,Field,Heading,Muted,Notice,Row,Tap} from './ui'

const called=(c:Choice)=>[c.size,c.colour].filter(Boolean).join(', ')
// The sizes and colours of one product, each with its own stock and, if it differs, its own price.
export default function ProductChoices({client,workspace,p,close,denied}:Shop & {p:Product,close:()=>void,denied:()=>void}){
 const now=useLoad(async()=>products.parse((await client.rpc('list_choices',{workspace,product:p.id}).throwOnError()).data),workspace+p.id)
 useBar({title:'Sizes and colours',back:close,backLabel:'Back to Products'})
 return now.failed?<><Notice>Could not load products.</Notice><Row><Tap label="Try again" hint="Load products again" press={now.reload}/></Row></>:!now.data?<Muted>Loading…</Muted>:<Rows {...{client,workspace,p,close,denied}} start={now.data}/>
}
function Rows({client,workspace,p,close,denied,start}:Shop & {p:Product,close:()=>void,denied:()=>void,start:Product[]}){
 const {busy,problem,act}=useAction(denied),[rows,set]=useState<Choice[]>(()=>start.map(c=>({id:c.id,version:c.version,size:c.size??null,colour:c.colour??null,stock:c.stock?.toString()??'',price:c.price===p.price&&c.sale===p.sale?'':typed(c.sale??c.price),code:c.code??''})))
 const [sizes,size]=useState(''),[colours,tint]=useState(''),[note,tell]=useState(''),[codes,show]=useState(start.some(c=>c.code))
 const first=useRef(JSON.stringify(rows)).current;useUnsaved(JSON.stringify(rows)!==first||!!sizes.trim()||!!colours.trim())
 const add=()=>{
   const a=listed(sizes),b=listed(colours),next=combine(rows,a,b)
   if([...a,...b].some(t=>t.length>20))return tell('Keep each size and colour to 20 letters.')
   if(!next)return tell('Fill both boxes if the list has sizes and colours, or only the one it has.')
   if(next.length>mostChoices)return tell('A product can have up to 60 sizes and colours.')
   set(next);size('');tint('');tell('')
 }
 const change=(i:number,to:Partial<Choice>)=>set(rows.map((c,n)=>n===i?{...c,...to}:c))
 const wrong=(c:Choice)=>{const n=wholeOf(c.stock,1000000),cost=paiseOf(c.price);return n===undefined||cost===undefined||cost!==null&&cost>1e9}
 const save=async()=>{if(await act(async()=>{await client.rpc('save_choices',{workspace,product:p.id,expected:p.version,choices:rows.map(c=>({...(c.id?{id:c.id,version:c.version}:{size:c.size,colour:c.colour}),stock:wholeOf(c.stock,1000000),price:paiseOf(c.price),code:c.code.trim()||null}))}).throwOnError()},{same:'Another product already has this code. Use a different code.',changed:'The stock or the product changed meanwhile, for example by an order. Go back and open it again.'}))close()}
 return <>{!!problem&&<Told>{problem}</Told>}
 <Card><Heading raw>{p.name}</Heading><Muted>Write them with commas between. Every size is made in every colour; remove what you do not have.</Muted>
 <Field label="Sizes" placeholder="S, M, L, XL" maxLength={300} editable={!busy} value={sizes} onChangeText={size}/><Field label="Colours" placeholder="Red, Blue" maxLength={300} editable={!busy} value={colours} onChangeText={tint}/>{!!note&&<Notice>{note}</Notice>}
 <Row><Tap label="Add to the list" tone={rows.length?undefined:'primary'} disabled={busy||!listed(sizes).length&&!listed(colours).length} press={add}/></Row></Card>
 {!!rows.length&&<Card><Row between><Heading>The list</Heading><Tap tone="quiet" label={codes?'Hide codes':'Show codes'} press={()=>show(!codes)}/></Row><Muted raw>{fill('Leave the price empty to use *. Leave the stock empty if you do not count it.',money(p.sale??p.price))}</Muted>
 {rows.map((c,i)=><View key={c.id??called(c)} style={{gap:8}}><Row between><View style={{flexShrink:1}}><Body strong raw>{called(c)}</Body></View><Tap tone="quiet" label="Remove" hint={fill('Remove *',called(c))} disabled={busy} press={()=>set(rows.filter((_,n)=>n!==i))}/></Row>
 <View style={{flexDirection:'row',gap:12}}><View style={{flex:1}}><Field label="In stock" accessibilityLabel={fill('In stock: *',called(c))} keyboardType="numeric" maxLength={9} editable={!busy} value={c.stock} onChangeText={stock=>change(i,{stock})}/></View><View style={{flex:1}}><Field label="Own price" accessibilityLabel={fill('Own price: *',called(c))} keyboardType="decimal-pad" maxLength={16} editable={!busy} value={c.price} onChangeText={price=>change(i,{price})}/></View></View>
 {codes&&<Field label="Code (optional)" accessibilityLabel={fill('Code: *',called(c))} autoCapitalize="none" maxLength={40} editable={!busy} value={c.code} onChangeText={code=>change(i,{code})}/>}{wrong(c)&&<Notice>Write a whole number for the stock, and an amount like 1299 for the price.</Notice>}</View>)}</Card>}
 {!rows.length&&!!start.length&&<Notice tone="warn">Without sizes and colours, the stock of this product is not counted until you write it on the product.</Notice>}
 <Row><Tap tone="primary" label="Save sizes and colours" disabled={busy||rows.some(wrong)||!rows.length&&!start.length||!!sizes.trim()||!!colours.trim()} press={()=>void save()}/></Row></>
}
