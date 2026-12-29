import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useLayout} from './layout'
import {useUnsaved} from './leave'
import {useTyped} from './Order'
import {fill,say} from './say'
import Schemes from './Schemes'
import {useBar} from './Shell'
import {money} from './shop'
import {dealer,partWords,type Dealer,type Part} from './trade'
import DealerPrices,{SendPrices} from './DealerPrices'
import {LeadPicker,type Buyer} from './Units'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Search,Tap,color} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
const same={same:'A company with this name and area is already there.',changed:'This company just changed. Check it and try again.'}
const PartChoice=({value,busy,pick}:{value:Part,busy:boolean,pick:(p:Part)=>void})=><Choice label="What do they do there?" options={(Object.keys(partWords) as Part[]).map(k=>[k,say(partWords[k])] as const)} value={value} disabled={busy} pick={v=>pick(v as Part)}/>
function Facts({item:d}:{item:Dealer}){
 return <><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{d.name}</Body></View>{d.owes>0&&<Pill tone="bad" raw label={fill('Overdue *',money(d.owes))}/>}</Row>{!!d.area&&<Muted raw>{d.area}</Muted>}<Body raw>{fill('Orders so far: *',money(d.sold))}</Body>{(d.used>0||d.credit!==null)&&<Muted raw>{d.credit===null?fill('To pay now: *',money(d.used)):fill('To pay now: * of *',money(d.used),money(d.credit))}</Muted>}{!!d.note&&<Muted raw>{d.note}</Muted>}</>
}
function Item({client,workspace,denied,item:d,boss,changed}:Scope & {item:Dealer,boss:boolean,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),{on}=useLayout(),[mode,go]=useState<''|'add'|'edit'|'bin'|'prices'>(''),[who,choose]=useState<Buyer|null>(null),[part,pick]=useState<Part>('buyer'),live=on('dealers')
 const run=async(fn:string,args:object)=>{if(await act(async()=>{await client.rpc(fn,{workspace,dealer:d.id,...args}).throwOnError()},same)){go('');choose(null)}changed()}
 if(mode==='edit')return <Edit {...{client,workspace,denied}} start={d} close={()=>go('')} done={()=>{go('');changed()}}/>
 return <Card><Facts item={d}/>{!!problem&&<Notice>{problem}</Notice>}
 {d.people.map(p=><View key={p.lead} style={{gap:2,borderTopWidth:1,borderColor:color.line,paddingTop:10}}><Row between><View style={{flex:1,minWidth:0}}><Body raw>{p.name}</Body><Muted raw>{[say(partWords[p.part]),p.phone].filter(Boolean).join(' · ')}</Muted></View>{live&&<Tap tone="quiet" label="Take out" hint={'Take out '+p.name} disabled={busy} press={()=>void run('link_dealer',{lead:p.lead,contact_part:null})}/>}</Row></View>)}
 {d.hidden>0&&<Muted raw>{fill('Contacts you may not see: *',String(d.hidden))}</Muted>}
 {mode==='add'?<View style={{gap:10}}>{who?<><Row between><Body raw>{who.name}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row><PartChoice value={part} busy={busy} pick={pick}/><Muted>A person who is in another company moves to this one.</Muted></>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}<Row>{!!who&&<Tap tone="primary" label="Save contact" disabled={busy} press={()=>void run('link_dealer',{lead:who.id,contact_part:part})}/>}<Tap label="Close" disabled={busy} press={()=>{go('');choose(null)}}/></Row></View>
 :mode==='prices'?<DealerPrices {...{client,workspace,denied,boss,changed}} item={d} close={()=>go('')}/>
 :mode==='bin'?<><Notice tone="warn">Remove this company? Its people, orders and payments stay.</Notice><Row><Tap tone="danger" label="Yes, remove company" disabled={busy} press={()=>void run('remove_dealer',{expected:d.version})}/><Tap label="Keep it" disabled={busy} press={()=>go('')}/></Row></>
 :live&&<Row><Tap label="Add a contact" hint={fill('Add a contact to *',d.name)} disabled={busy} press={()=>go('add')}/><Tap label="Prices and credit" hint={fill('Prices and credit of *',d.name)} disabled={busy} press={()=>go('prices')}/><Tap tone="quiet" label="Change" hint={fill('Change company *',d.name)} disabled={busy} press={()=>go('edit')}/>{boss&&<Tap tone="quiet" label="Remove" hint={fill('Remove company *',d.name)} disabled={busy} press={()=>go('bin')}/>}</Row>}</Card>
}
function Edit({client,workspace,denied,start,close,done}:Scope & {start:Dealer|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[first]=useState({name:start?.name??'',area:start?.area??'',note:start?.note??''}),[f,set]=useState(first),put=(k:keyof typeof first)=>(v:string)=>set({...f,[k]:v})
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const save=async()=>{if(await act(async()=>{await client.rpc('save_dealer',{workspace,dealer:id.current,expected:start?.version??null,dealer_name:f.name.trim(),area:f.area,note:f.note}).throwOnError()},same))done()}
 return <Card><Heading>{start?'Change dealer company':'New dealer company'}</Heading>{!!problem&&<Notice>{problem}</Notice>}<Field label="Company name" placeholder="Example Traders" maxLength={80} editable={!busy} value={f.name} onChangeText={put('name')}/><Field label="City or area (optional)" maxLength={60} editable={!busy} value={f.area} onChangeText={put('area')}/><Muted>Write the same area the same way, so the report can add it up.</Muted>
 <Field label="Note for your team (optional)" multiline maxLength={300} editable={!busy} value={f.note} onChangeText={put('note')}/><Row><Tap tone="primary" label="Save company" disabled={busy||!f.name.trim()} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
export default function Dealers({client,workspace,role,denied}:Session & {denied:()=>void}){
 const scope={client,workspace,denied},{text,type,search}=useTyped(),[offset,skip]=useState(0),[adding,add]=useState(false),list=useLoad(async()=>z.array(dealer).parse((await client.rpc('list_dealers',{workspace,search,skip:offset}).throwOnError()).data),[workspace,search,offset].join('|')),d=list.data
 useBar({refresh:list.reload,refreshLabel:'Refresh dealers'})
 if(adding)return <Edit {...scope} start={null} close={()=>add(false)} done={()=>{add(false);list.reload()}}/>
 return <><Row><Tap label="New company" hint="New dealer company" tone="primary" press={()=>add(true)}/></Row><Card style={{padding:6,borderRadius:26}}><Search label="Search dealers" placeholder="Company, area or person" maxLength={60} value={text} onChangeText={v=>{type(v);skip(0)}}/></Card>
 {list.failed?<><Notice>Could not load dealers.</Notice><Row><Tap label="Try again" hint="Load dealers again" press={list.reload}/></Row></>:!d?<Muted>Loading…</Muted>:!d.length?<Empty icon="shop" title={search?'No matches':'No dealers yet'} help={search?undefined:'Add a company, then its owner, buyer and accounts person from your leads.'}/>:d.slice(0,20).map(x=><Item key={x.id+':'+x.version+':'+x.people.length} {...scope} item={x} boss={role==='owner'||role==='manager'} changed={list.reload}/>)}
 {!!d&&(offset>0||d.length>20)&&<Row between>{offset>0?<Tap label="Previous" press={()=>skip(offset-20)}/>:<View/>}{d.length>20&&<Tap label="Next" press={()=>skip(offset+20)}/>}</Row>}<Schemes {...scope} boss={role==='owner'||role==='manager'}/></>
}
// The company of one lead, on the lead page.
export function LeadDealer(props:Scope & {lead:string,role:string,changed:()=>void}){
 const {on}=useLayout();return on('dealers')&&props.role!=='analyst'?<OfLead key={props.workspace+props.lead} {...props}/>:null
}
function OfLead({client,workspace,denied,lead,changed}:Scope & {lead:string,changed:()=>void}){
 const mine=useLoad(async()=>dealer.nullable().parse((await client.rpc('lead_dealer',{workspace,lead}).throwOnError()).data),workspace+lead),{busy,problem,act}=useAction(denied),{text,type,search}=useTyped(),[open,look]=useState(false),[part,pick]=useState<Part>('buyer'),d=mine.data
 const found=useLoad(async()=>open?z.array(dealer).parse((await client.rpc('list_dealers',{workspace,search,skip:0}).throwOnError()).data):[],[workspace,open,search].join('|'))
 const link=async(id:string,contact_part:Part|null)=>{if(await act(async()=>{await client.rpc('link_dealer',{workspace,lead,dealer:id,contact_part}).throwOnError()},same))look(false);mine.reload();changed()}
 return <Card><Heading>Dealer company</Heading>{!!problem&&<Notice>{problem}</Notice>}{mine.failed?<Notice>Could not load dealers.</Notice>:mine.loading&&!d?<Muted>Loading…</Muted>:d?<><Facts item={d}/>{d.people.map(p=><Muted raw key={p.lead}>{p.name+' · '+say(partWords[p.part])}</Muted>)}</>:<Muted>Not in a company yet.</Muted>}{!!d&&!open&&<SendPrices {...{client,workspace,denied,lead}}/>}
 {open?<View style={{gap:10}}><PartChoice value={part} busy={busy} pick={pick}/><Search label="Search dealers" placeholder="Company, area or person" maxLength={60} value={text} onChangeText={type}/>{!found.data?<Muted>Loading…</Muted>:!found.data.length?<Muted>No matches</Muted>:<Row>{found.data.slice(0,8).map(x=><Tap raw key={x.id} label={[x.name,x.area].filter(Boolean).join(' · ')} hint={fill('Choose company *',x.name)} disabled={busy} press={()=>void link(x.id,part)}/>)}</Row>}<Row><Tap label="Close" disabled={busy} press={()=>look(false)}/></Row></View>
 :<Row><Tap label={d?'Change company':'Choose a company'} disabled={busy} press={()=>look(true)}/>{!!d&&<Tap tone="quiet" label="Leave this company" disabled={busy} press={()=>void link(d.id,null)}/>}</Row>}</Card>
}
