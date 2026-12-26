import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {sumOf} from './quote'
import {fill,say} from './say'
import {useBar} from './Shell'
import {money,paiseOf} from './shop'
import {nameOf,vehicleList,type Vehicle} from './vehicle'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Row,Search,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export function VehicleFacts({item:v}:{item:Vehicle}){
 return <>{!!v.colours&&<Muted raw>{fill('Colours: *',v.colours)}</Muted>}{v.parts.map((p,i)=><Row between key={i}><View style={{flex:1,minWidth:0}}><Body raw>{p.name}</Body></View><Body raw>{money(p.price)}</Body></Row>)}<Row between><Body strong>On-road price</Body><Body strong raw>{money(sumOf(v.parts))}</Body></Row></>
}
export const useVehicles=(client:Scope['client'],workspace:string,wanted=true)=>useLoad(async()=>wanted?vehicleList.parse((await client.rpc('list_vehicles',{workspace}).throwOnError()).data):[],workspace+wanted)
export default function Vehicles({client,workspace,role,denied}:Session & {denied:()=>void}){
 const list=useVehicles(client,workspace),[open,go]=useState<{item:Vehicle|null}|null>(null),[typed,type]=useState('')
 useBar({refresh:list.reload,refreshLabel:'Refresh vehicles'})
 if(list.failed)return <><Notice>Could not load vehicles.</Notice><Row><Tap label="Try again" hint="Load vehicles again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 const boss=role==='owner'||role==='manager',words=typed.trim().toLowerCase(),shown=list.data.filter(v=>[nameOf(v),v.colours].join(' ').toLowerCase().includes(words))
 if(open)return <Edit {...{client,workspace,denied}} start={open.item} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 return <>{boss&&<Row><Tap label="New vehicle" tone="primary" press={()=>go({item:null})}/></Row>}{list.data.length>5&&<Search label="Search vehicles" value={typed} onChangeText={type}/>}
 {!list.data.length?<Empty icon="key" title="No vehicles yet" help="Add each model with its variant, colours and price in parts. Send it in a chat or start a quote from it."/>:!shown.length?<Muted>No matches</Muted>:shown.map(v=><Card key={v.id}><Body strong raw>{nameOf(v)}</Body><VehicleFacts item={v}/>{!!v.about&&<Body raw>{v.about}</Body>}<Muted raw>{fill('Cars for test drives: *',String(v.test_cars))}</Muted>
 {boss&&<Row><Tap label="Edit" hint={fill('Edit vehicle *',nameOf(v))} press={()=>go({item:v})}/></Row>}</Card>)}</>
}
type Part={name:string,price:string}
function Edit({client,workspace,denied,start,close,done}:Scope & {start:Vehicle|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[first]=useState({name:start?.name??'',variant:start?.variant??'',colours:start?.colours??'',about:start?.about??'',cars:String(start?.test_cars??1),parts:(start?.parts.map(p=>({name:p.name,price:String(p.price/100)}))??[say('Ex-showroom price'),say('Road tax'),say('Insurance cover')].map(name=>({name,price:''}))) as Part[]}),[f,set]=useState(first),[sure,ask]=useState(false)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const put=(k:'name'|'variant'|'colours'|'about'|'cars')=>(v:string)=>set({...f,[k]:v}),row=(i:number,k:keyof Part)=>(v:string)=>set({...f,parts:f.parts.map((p,j)=>j===i?{...p,[k]:v}:p)})
 // A part without a price is left out.
 const used=f.parts.filter(p=>p.price.trim()).map(p=>({name:p.name.trim(),quantity:1,price:paiseOf(p.price)})),good=used.length>0&&used.every(p=>p.name&&p.price!=null),cars=/^\d{1,2}$/.test(f.cars.trim())&&Number(f.cars)<=20?Number(f.cars):null
 const save=async()=>{if(await act(async()=>{await client.rpc('save_vehicle',{workspace,vehicle:id.current,expected:start?.version??null,model:f.name.trim(),facts:{variant:f.variant,colours:f.colours,about:f.about},price_parts:used,test_cars:cars}).throwOnError()}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_vehicle',{workspace,vehicle:start.id,expected:start.version}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit vehicle':'New vehicle'}</Heading>{!!problem&&<Notice>{problem}</Notice>}<Field label="Model name" placeholder="City Hatch" maxLength={40} editable={!busy} value={f.name} onChangeText={put('name')}/><Field label="Variant (optional)" placeholder="VX petrol" maxLength={40} editable={!busy} value={f.variant} onChangeText={put('variant')}/>
 <Field label="Colours (optional)" placeholder="Red, white, blue" maxLength={200} editable={!busy} value={f.colours} onChangeText={put('colours')}/><Field label="About the vehicle (optional)" placeholder="Mileage, waiting time" multiline maxLength={300} editable={!busy} value={f.about} onChangeText={put('about')}/>
 <Body strong>On-road price in parts</Body>{f.parts.map((p,i)=><View key={i} style={{gap:8,paddingTop:8}}><Row between><Body strong raw>{fill('Part *',String(i+1))}</Body>{f.parts.length>1&&<Tap tone="quiet" label="Remove" hint={fill('Remove part *',String(i+1))} disabled={busy} press={()=>set({...f,parts:f.parts.filter((_,j)=>j!==i)})}/>}</Row><View style={{flexDirection:'row',gap:8}}><View style={{flex:1}}><Field label={fill('Name of part *',String(i+1))} maxLength={60} editable={!busy} value={p.name} onChangeText={row(i,'name')}/></View><View style={{flex:1}}><Field label={fill('Rupees for part *',String(i+1))} keyboardType="decimal-pad" maxLength={13} editable={!busy} value={p.price} onChangeText={row(i,'price')}/></View></View></View>)}
 {f.parts.length<12&&<Row><Tap label="Add a part" disabled={busy} press={()=>set({...f,parts:[...f.parts,{name:'',price:''}]})}/></Row>}{good&&<Body strong raw>{fill('On-road price: *',money(sumOf(used as Vehicle['parts'])))}</Body>}
 <Field label="How many cars for test drives" keyboardType="number-pad" maxLength={2} editable={!busy} value={f.cars} onChangeText={put('cars')}/><Muted>Write 0 when nobody can test drive it.</Muted>
 <Row><Tap label="Save vehicle" tone="primary" disabled={busy||!f.name.trim()||!good||cars===null} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&(sure?<><Notice tone="warn">Delete this vehicle? Old quotes and test drives keep its name.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete vehicle" disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
