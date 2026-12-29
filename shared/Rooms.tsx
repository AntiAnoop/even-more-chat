import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {DayField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {useUnsaved} from './leave'
import {fill} from './say'
import {money,paiseOf} from './shop'
import {roomRow,type Room} from './stay'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'> & {denied:()=>void}
export default function Rooms({client,workspace,role,denied}:Scope & {role:string}){
 const list=useLoad(async()=>z.array(roomRow).parse((await client.rpc('list_rooms',{workspace}).throwOnError()).data),workspace),[open,go]=useState<{item:Room|null}|null>(null),boss=role==='owner'||role==='manager'
 if(list.failed)return <><Notice>Could not load rooms.</Notice><Row><Tap label="Try again" hint="Load rooms again" press={list.reload}/></Row></>
 if(!list.data)return <Muted>Loading…</Muted>
 if(open)return <Edit {...{client,workspace,denied}} start={open.item} close={()=>go(null)} done={()=>{go(null);list.reload()}}/>
 return <>{boss&&<Row><Tap label="New room type" tone="primary" press={()=>go({item:null})}/></Row>}
 {!list.data.length?<Empty icon="home" title="No rooms yet" help="Add each kind of room once: how many you have, how many guests fit, and the price of a night."/>:list.data.map(r=><Card key={r.id}><Row between><View style={{flex:1,minWidth:0}}><Body strong raw>{r.name}</Body></View><Pill raw label={fill('* of * free tonight',String(r.free_today),String(r.total))} tone={r.free_today?'good':'bad'}/></Row>
 <Body raw>{fill('* a night, up to * guests',money(r.price),String(r.guests))}</Body>{r.seasons.map(s=><Muted raw key={s.from}>{s.name+': '+dayOf(s.from)+' – '+dayOf(s.to)+' · '+money(s.price)}</Muted>)}{!!r.about&&<Body raw>{r.about}</Body>}{boss&&<Row><Tap label="Edit" hint={fill('Edit room *',r.name)} press={()=>go({item:r})}/></Row>}</Card>)}</>
}
type Line={name:string,from:string,to:string,price:string}
function Edit({client,workspace,denied,start,close,done}:Scope & {start:Room|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),[first]=useState({name:start?.name??'',total:String(start?.total??1),guests:String(start?.guests??2),price:start?String(start.price/100):'',about:start?.about??'',seasons:(start?.seasons.map(s=>({...s,price:String(s.price/100)}))??[]) as Line[]}),[f,set]=useState(first),[sure,ask]=useState(false)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const put=(k:'name'|'total'|'guests'|'price'|'about')=>(v:string)=>set({...f,[k]:v}),row=(i:number,k:keyof Line)=>(v:string)=>set({...f,seasons:f.seasons.map((s,j)=>j===i?{...s,[k]:v}:s)}),whole=(t:string,most:number)=>/^[1-9]\d{0,2}$/.test(t.trim())&&Number(t)<=most?Number(t):0
 const price=paiseOf(f.price),total=whole(f.total,999),guests=whole(f.guests,20),seasons=f.seasons.map(s=>({name:s.name.trim(),from:s.from.trim(),to:s.to.trim(),price:paiseOf(s.price)})),good=seasons.every(s=>s.name&&goodDate(s.from)&&goodDate(s.to)&&s.from<=s.to&&s.price!=null),cross=good&&seasons.some((s,i)=>seasons.some((o,j)=>j>i&&o.from<=s.to&&o.to>=s.from))
 const save=async()=>{if(await act(async()=>{await client.rpc('save_room',{workspace,room:id.current,expected:start?.version??null,title:f.name.trim(),room_total:total,room_guests:guests,night_price:price,about:f.about,seasons}).throwOnError()}))done()}
 const remove=async()=>{if(start&&await act(async()=>{await client.rpc('remove_room',{workspace,room:start.id,expected:start.version}).throwOnError()}))done()}
 return <Card><Heading>{start?'Edit room type':'New room type'}</Heading>{!!problem&&<Notice>{problem}</Notice>}<Field label="Room name" placeholder="Sea view double" maxLength={60} editable={!busy} value={f.name} onChangeText={put('name')}/>
 <View style={{flexDirection:'row',gap:8}}><View style={{flex:1}}><Field label="How many rooms" keyboardType="number-pad" maxLength={3} editable={!busy} value={f.total} onChangeText={put('total')}/></View><View style={{flex:1}}><Field label="Guests in one" keyboardType="number-pad" maxLength={2} editable={!busy} value={f.guests} onChangeText={put('guests')}/></View></View>
 <Field label="Price of one night in rupees" keyboardType="decimal-pad" maxLength={11} editable={!busy} value={f.price} onChangeText={put('price')}/><Field label="About the room (optional)" placeholder="Balcony, breakfast included" multiline maxLength={300} editable={!busy} value={f.about} onChangeText={put('about')}/>
 <Body strong>Other prices by season</Body><Muted>For example Diwali or summer holidays. All other nights cost the usual price.</Muted>
 {f.seasons.map((s,i)=><View key={i} style={{gap:8,paddingTop:8}}><Row between><Body strong raw>{fill('Season *',String(i+1))}</Body><Tap tone="quiet" label="Remove" hint={fill('Remove season *',String(i+1))} disabled={busy} press={()=>set({...f,seasons:f.seasons.filter((_,j)=>j!==i)})}/></Row><Field label={fill('Name of season *',String(i+1))} placeholder="Diwali" maxLength={40} editable={!busy} value={s.name} onChangeText={row(i,'name')}/><DayField label={fill('First night of season *',String(i+1))} text={s.from} type={row(i,'from')} busy={busy}/><DayField label={fill('Last night of season *',String(i+1))} text={s.to} type={row(i,'to')} busy={busy}/><Field label={fill('Price of a night in season *',String(i+1))} keyboardType="decimal-pad" maxLength={11} editable={!busy} value={s.price} onChangeText={row(i,'price')}/></View>)}
 {cross&&<Notice>Two seasons share a night. Change their dates.</Notice>}{f.seasons.length<12&&<Row><Tap label="Add a season" disabled={busy} press={()=>set({...f,seasons:[...f.seasons,{name:'',from:'',to:'',price:''}]})}/></Row>}
 <Row><Tap label="Save room type" tone="primary" disabled={busy||!f.name.trim()||!total||!guests||price==null||!good||cross} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row>
 {start&&(sure?<><Notice tone="warn">Delete this room type? Old stays keep its name.</Notice><Row><Tap label="Yes, delete it" tone="danger" disabled={busy} press={()=>void remove()}/><Tap label="Keep it" disabled={busy} press={()=>ask(false)}/></Row></>:<Row><Tap tone="quiet" label="Delete room type" disabled={busy} press={()=>ask(true)}/></Row>)}</Card>
}
