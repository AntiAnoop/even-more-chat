import React,{useRef,useState} from 'react'
import {useTell} from './FrontDesk'
import {ProductLine,useTyped,type Shop} from './Order'
import {Told,useBar} from './Shell'
import {shelfOf,type Collection,type Shelf} from './shelf'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {useUnsaved} from './leave'
import {fill} from './say'
import {products} from './shop'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Row,Search,Switch,Tap} from './ui'

type Scope=Shop&{denied:()=>void}
export const useShelf=({client,workspace}:Shop)=>useLoad(async()=>shelfOf.parse((await client.rpc('shelf',{workspace}).throwOnError()).data),workspace+'shelf')
// One switch for the kitchen or the counter. It counts for today only.
export function SoldOut({client,workspace,product,denied,changed}:Scope&{product:string,changed:()=>void}){
 const shelf=useShelf({client,workspace}),{busy,problem,act}=useAction(denied)
 if(!shelf.data)return null
 return <Card>{!!problem&&<Notice>{problem}</Notice>}<Switch label="Sold out for today" help="Nobody can order it today. Tomorrow it is back by itself." on={shelf.data.sold_out.includes(product)} disabled={busy} set={finished=>void act(async()=>{await client.rpc('set_sold_out',{workspace,product,finished}).throwOnError()}).then(()=>{shelf.reload();changed()})}/></Card>
}
export function Asks({asks,changed,...scope}:Scope&{asks:Shelf['asks'],changed:()=>void}){
 const {busy,problem,act,warn,send}=useTell(scope)
 if(!asks.length)return null
 const tell=async(a:Shelf['asks'][number])=>{let ok=false;if(await act(async()=>{ok=await send(a.lead+a.product,'tell_stock',{lead:a.lead,product:a.product})},{changed:'This was just changed. Look at the list again.'})&&!ok)warn('Not sent. This customer has no open chat now. An automation with a template can tell them.');changed()}
 const drop=async(a:Shelf['asks'][number])=>{await act(async()=>{await scope.client.rpc('ask_stock',{workspace:scope.workspace,lead:a.lead,product:a.product,waits:false}).throwOnError()});changed()}
 return <Card><Heading>Asked for these</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {asks.map(a=><React.Fragment key={a.lead+a.product}><Body raw>{a.name+' · '+a.product_name}</Body><Row>{a.told_at?<Muted>Told that it is back</Muted>:a.ready?<Tap label="Tell them it is back" hint={fill('Tell * that * is back',a.name,a.product_name)} disabled={busy} press={()=>void tell(a)}/>:<Muted>Not in stock yet</Muted>}<Tap tone="quiet" label="Take off the list" hint={fill('Take * off the list',a.name)} disabled={busy} press={()=>void drop(a)}/></Row></React.Fragment>)}
 <Muted>To tell everyone by itself, use the automation Back in stock.</Muted></Card>
}
export default function Collections({client,workspace,denied,close}:Scope&{close:()=>void}){
 const shelf=useShelf({client,workspace}),[open,show]=useState<{id:string,start?:Collection}|null>(null)
 useBar(open?{}:{title:'Collections',back:close,backLabel:'Back to Products'})
 if(open)return <Edit key={open.id} client={client} workspace={workspace} denied={denied} id={open.id} start={open.start} close={()=>{show(null);shelf.reload()}}/>
 return <><Row><Tap tone="primary" label="New collection" press={()=>show({id:requestId()})}/></Row><Muted>Put products together, such as New, Festive or Best sellers. Your team can send a whole collection in a chat.</Muted>
 {shelf.failed?<Row><Tap label="Try again" press={shelf.reload}/></Row>:!shelf.data?<Muted>Loading…</Muted>:!shelf.data.collections.length?<Empty icon="bag" title="No collections yet"/>:<Card>{shelf.data.collections.map(c=><Row key={c.id} between><Body strong raw>{c.name+' · '+c.products.length}</Body><Tap tone="quiet" label="Edit" hint={fill('Edit collection *',c.name)} press={()=>show({id:c.id,start:c})}/></Row>)}</Card>}</>
}
function Edit({client,workspace,denied,id,start,close}:Scope&{id:string,start?:Collection,close:()=>void}){
 const {busy,problem,act}=useAction(denied),[called,call]=useState(start?.name??''),[picks,pick]=useState(start?.products??[]),{text,type,search}=useTyped(),[offset,skip]=useState(0),[asking,ask]=useState(false)
 const now=JSON.stringify([called,picks]),first=useRef(now).current;useUnsaved(now!==first)
 const list=useLoad(async()=>products.parse((await client.rpc('list_products',{workspace,search,kind:'',skip:offset}).throwOnError()).data),[workspace,search,offset].join('|'))
 useBar({title:start?'Edit collection':'New collection',back:close,backLabel:'Back to Collections',locked:busy})
 const run=async(fn:string,args:object)=>{if(await act(async()=>{await client.rpc(fn,{workspace,collection:id,expected:start?.version??null,...args}).throwOnError()},{same:'Another collection already has this name.'}))close()}
 return <>{!!problem&&<Told>{problem}</Told>}<Card><Field label="Collection name" placeholder="Festive" maxLength={40} editable={!busy} value={called} onChangeText={call}/><Muted raw>{fill('Products chosen: *',String(picks.length))}</Muted></Card>
 <Card><Search label="Search products" placeholder="Name or code" maxLength={60} value={text} onChangeText={v=>{type(v);skip(0)}}/>
 {list.failed?<Row><Tap label="Try again" press={list.reload}/></Row>:!list.data?<Muted>Loading…</Muted>:list.data.slice(0,20).map(p=>{const on=picks.includes(p.id);return <ProductLine key={p.id} client={client} workspace={workspace} p={p}><Tap label={on?'Chosen':'Choose'} hint={fill(on?'Take out *':'Put in *',p.name)} selected={on} disabled={busy} press={()=>pick(on?picks.filter(x=>x!==p.id):[...picks,p.id])}/></ProductLine>})}
 {(offset>0||(list.data?.length??0)>20)&&<Row>{offset>0&&<Tap label="Previous" press={()=>skip(offset-20)}/>}{(list.data?.length??0)>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}</Card>
 <Row><Tap tone="primary" label="Save collection" disabled={busy||!called.trim()||picks.length>500} press={()=>void run('save_collection',{called:called.trim(),picks})}/>{start&&<Tap tone={asking?'danger':'quiet'} label={asking?'Yes, remove collection':'Remove collection'} disabled={busy} press={()=>asking?void run('remove_collection',{}):ask(true)}/>}</Row>{asking&&<Muted>The products stay. Only the collection goes.</Muted>}</>
}
