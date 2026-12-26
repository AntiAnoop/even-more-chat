import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {useShelf} from './Collections'
import {useTell} from './FrontDesk'
import Icon from './Icon'
import {OrderForm,OrderView,Photo,ProductLine,ProductPicker} from './Order'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {useUnsaved} from './leave'
import {fill} from './say'
import {money,type Product} from './shop'
import {Body,Field,Muted,Notice,Row,Tap,color} from './ui'

// What a product looked like when it was sent.
export const productFrame=z.object({id:z.uuid(),name:z.string(),price:z.number(),image:z.boolean()})
type Tool=Place & {linked:boolean,close:()=>void,changed:()=>void}
const refused:Record<string,string>={blocked:'Replies to this contact are blocked. Nothing was sent.',conflict:'This message could not be matched. Check the chat before sending again.',disabled:'Sending is turned off for now.',
 tenant_limit:'This workspace reached its daily limit, which resets at midnight UTC.',global_limit:'Shared sending capacity is full. Try again later.'}
const Inset=({children}:{children:React.ReactNode})=><View style={{paddingHorizontal:16,gap:12}}>{children}</View>
export function SendProduct({client,workspace,thread,linked,close,changed}:Tool){
 const shelf=useShelf({client,workspace}),[listed,list]=useState(false),group=useTell({client,workspace,denied:changed})
 const {busy,problem,act,warn}=useAction(changed)
 const [picked,pick]=useState<Product|null>(null),[words,write]=useState(''),[note,tell]=useState(''),[unconfirmed,hold]=useState(false)
 useUnsaved(!!words.trim())
 // Kept until the server gives a definite answer, so retrying cannot send twice.
 const request=useRef(requestId())
 const send=async()=>{
   if(!picked)return
   let lost=false,result='';tell('')
   const done=await act(async()=>{
     try{result=z.string().parse((await client.rpc('send_product',{workspace,thread,request:request.current,product:picked.id,words:words.trim()}).throwOnError()).data)}
     catch(error){lost=!(error instanceof Object&&'code' in error&&error.code);throw error}
   },{changed:'This product was just changed or hidden. Choose it again.'})
   hold(lost)
   if(lost)return warn('No confirmation received. Check again safely. The same product will not be sent twice.')
   if(!done)return pick(null)
   if(refused[result]||result==='cancelled')return tell(refused[result]??'This product was not sent.')
   close();changed()
 }
 const locked=busy||unconfirmed,out=!!picked&&(picked.stock===0||!!shelf.data?.sold_out.includes(picked.id))
 const wait=async()=>{if(await act(async()=>{const who=buyer.parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data);if(who)await client.rpc('ask_stock',{workspace,lead:who.id,product:picked!.id,waits:true}).throwOnError()},{changed:'This product was just changed or hidden. Choose it again.'}))list(true)}
 const sendAll=async(id:string)=>{let ok=false;if(await group.act(async()=>{ok=await group.send(id,'send_collection',{thread,collection:id})},{changed:'Nothing in this collection is in stock now.'})){if(ok){close();changed()}else group.warn('This product was not sent.')}}
 return <Inset>{!picked?<>{!!shelf.data?.collections.length&&<><Muted>Or send a whole collection</Muted><Row>{shelf.data.collections.map(c=><Tap raw key={c.id} label={c.name} hint={fill('Send collection *',c.name)} disabled={group.busy} press={()=>void sendAll(c.id)}/>)}</Row>{!!group.problem&&<Notice>{group.problem}</Notice>}</>}<ProductPicker whole client={client} workspace={workspace} word="Choose" choose={p=>{pick(p);list(false);request.current=requestId();tell('');warn('')}}/></>:<>
 <ProductLine client={client} workspace={workspace} p={picked}/>{out&&<Notice tone="warn">This product is out of stock.</Notice>}{out&&linked&&(listed?<Muted>They are on the list. You see them in Products.</Muted>:<Row><Tap label="Tell them when it is back" disabled={locked} press={()=>void wait()}/></Row>)}
 <Field label="Add a few words (optional)" multiline maxLength={1000} editable={!locked} value={words} onChangeText={write}/>
 <Row><Tap tone="primary" label={busy?'Sending…':unconfirmed?'Check again':'Send product'} disabled={busy} press={()=>void send()}/><Tap label="Choose another" disabled={locked} press={()=>pick(null)}/></Row></>}
 {[note,problem].filter(Boolean).map(t=><Notice key={t}>{t}</Notice>)}</Inset>
}
const buyer=z.object({id:z.uuid(),name:z.string()}).nullable()
export function NewOrder({client,workspace,thread,close,changed}:Tool){
 const who=useLoad(async()=>buyer.parse((await client.rpc('chat_buyer',{workspace,thread}).throwOnError()).data),workspace+thread,true),[made,open]=useState<{id:string,told:string}|null>(null)
 if(made)return <Inset><OrderView client={client} workspace={workspace} id={made.id} thread={thread} writer first={made.told} denied={changed} changed={changed}/></Inset>
 return <Inset>{who.failed?<Notice>Could not load this lead. You may no longer have access.</Notice>:!who.data?<Muted>{who.loading?'Loading…':'This chat is not linked to a lead yet.'}</Muted>:
 <OrderForm client={client} workspace={workspace} lead={who.data.id} name={who.data.name} close={close} denied={changed} saved={(id,told)=>{open({id,told:told??''});changed()}}/>}</Inset>
}
// Above the words of the message. The name, price and link are in the words themselves.
export function ProductView({client,workspace,thread,message,product}:Place & {message:string,product:z.infer<typeof productFrame>}){
 if(product.image)return <View style={{width:260,maxWidth:'100%'}}><Photo client={client} fn="sent_product_photo" args={{workspace,thread,message}} of={message} label={fill('Picture of *',product.name)}/></View>
 return <View style={{width:260,maxWidth:'100%',flexDirection:'row',alignItems:'center',gap:10,padding:10,borderRadius:8,backgroundColor:color.hover}}><Icon name="bag" size={24} tint={color.muted}/><View style={{flex:1,minWidth:0}}><Muted lines={1} raw>{product.name}</Muted><Body strong raw>{money(product.price)}</Body></View></View>
}
