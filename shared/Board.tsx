import React,{useEffect,useRef,useState} from 'react'
import {Platform,ScrollView,Text,View} from 'react-native'
import {z} from 'zod'
import {useAction,useLoad} from './data'
import {dueText,late,shades,summary} from './crm'
import type {Scope} from './Leads'
import {Avatar,Body,Dot,Heading,Muted,Notice,Pill,Row,Tap,color} from './ui'

type Card=z.infer<typeof summary>[number]
const board=z.array(z.object({stage:z.string(),outcome:z.string(),color:z.enum(shades).nullish().catch(null),total:z.number(),leads:summary}))
const web=Platform.OS==='web'
type Held={lead:Card,dx:number,dy:number,width:number}
// Every stage side by side. With a mouse a lead is dragged to another stage; everyone can use Move.
export default function Board({client,workspace,role,denied,search,turn,open,address}:Scope & {search:string,turn:number,open:(id:string)=>void,address:(id:string|null)=>string}){
 const {busy:saving,problem,act}=useAction(denied)
 const list=useLoad(async()=>board.parse((await client.rpc('lead_board',{workspace,search}).throwOnError()).data),[workspace,search,turn].join('|'))
 const [more,extend]=useState<Record<string,Card[]>>({}),[choosing,choose]=useState(''),[held,hold]=useState<Held|null>(null),[over,hover]=useState(''),[going,send]=useState<{id:string,to:string}|null>(null)
 // Until the fresh board arrives, a second move would use an old version and be refused.
 const busy=saving||!!going
 const root=useRef<React.ComponentRef<typeof View>>(null),ghost=useRef<React.ComponentRef<typeof View>>(null)
 const writer=role!=='analyst'
 useEffect(()=>{extend({});send(null)},[list.data])
 const move=async(lead:Card,to:string)=>{
   choose('')
   if(lead.stage===to||busy)return
   send({id:lead.id,to})
   const done=await act(async()=>{await client.rpc('move_lead',{workspace,lead_id:lead.id,expected:lead.version,next_stage:to}).throwOnError()})
   // Kept in its new place until the fresh board arrives; put back at once when the change failed.
   if(!done)send(null)
   list.reload()
 }
 const grab=useRef<(e:PointerEvent)=>void>(()=>{})
 grab.current=e=>{
   if(!writer||busy||e.button||e.pointerType==='touch'||(e.target as Element).closest('button,[role="button"]'))return
   const el=(e.target as Element).closest<HTMLElement>('[data-testid^="lead:"]')
   const lead=el&&columns.flatMap(c=>c.leads).find(l=>'lead:'+l.id===el.dataset.testid)
   if(!el||!lead)return
   const r=el.getBoundingClientRect(),dx=e.clientX-r.left,dy=e.clientY-r.top;let moving=false,to=''
   const put=(x:number,y:number)=>{const g=ghost.current as unknown as HTMLElement|null;if(g)g.style.transform=`translate(${x-dx}px,${y-dy}px) rotate(2deg)`}
   const drag=(m:PointerEvent)=>{
     if(!moving&&Math.hypot(m.clientX-e.clientX,m.clientY-e.clientY)<6)return
     if(!moving){moving=true;hold({lead,dx,dy,width:r.width});requestAnimationFrame(()=>put(m.clientX,m.clientY))}
     m.preventDefault();put(m.clientX,m.clientY)
     const strip=(root.current as unknown as HTMLElement).querySelector<HTMLElement>('[data-testid="stages"]'),edge=strip?.getBoundingClientRect()
     // Near the side of the board, bring the next stages into view.
     if(strip&&edge)strip.scrollLeft+=m.clientX>edge.right-50?14:m.clientX<edge.left+50?-14:0
     to=document.elementsFromPoint(m.clientX,m.clientY).map(x=>x.closest<HTMLElement>('[data-testid^="stage:"]')).find(Boolean)?.dataset.testid?.slice(6)??'';hover(to)
   }
   const end=()=>{window.removeEventListener('pointermove',drag);window.removeEventListener('pointerup',drop);window.removeEventListener('pointercancel',end);window.removeEventListener('keydown',key);hold(null);hover('');stop.current=null}
   const drop=()=>{
     if(moving){
       // Letting go is not a click on the lead underneath.
       const quiet=(c:Event)=>{c.stopPropagation();c.preventDefault()}
       window.addEventListener('click',quiet,{capture:true,once:true});setTimeout(()=>window.removeEventListener('click',quiet,true),50)
       if(to)void move(lead,to)
     }
     end()
   }
   const key=(k:KeyboardEvent)=>{if(k.key==='Escape')end()}
   stop.current=end
   window.addEventListener('pointermove',drag);window.addEventListener('pointerup',drop);window.addEventListener('pointercancel',end);window.addEventListener('keydown',key)
 }
 const stop=useRef<(()=>void)|null>(null),ready=!!list.data
 useEffect(()=>{
   if(!web||!ready)return
   const el=root.current as unknown as HTMLElement,down=(e:PointerEvent)=>grab.current(e)
   el.addEventListener('pointerdown',down)
   return ()=>{el.removeEventListener('pointerdown',down);stop.current?.()}
 },[ready])
 const raw=(list.data??[]).map(c=>{const known=new Set(c.leads.map(l=>l.id));return {...c,leads:[...c.leads,...(more[c.stage]??[]).filter(l=>!known.has(l.id))]}})
 // Show the lead in its new stage while the change is being saved.
 const flying=going&&raw.flatMap(c=>c.leads).find(l=>l.id===going.id)
 const columns=!going||!flying?raw:raw.map(c=>({...c,total:c.total+(c.stage===going.to&&flying.stage!==going.to?1:0)-(c.stage===flying.stage&&flying.stage!==going.to?1:0),leads:c.stage===going.to?[flying,...c.leads.filter(l=>l.id!==flying.id)]:c.leads.filter(l=>l.id!==flying.id)}))
 if(list.failed)return <View style={{padding:16,gap:12}}><Notice>Could not load the board. Refresh to check your access.</Notice><Tap label="Try again" press={list.reload}/></View>
 if(!list.data)return <View style={{padding:16}}><Muted>Loading…</Muted></View>
 const face=(l:Card)=><><View style={{flexDirection:'row',alignItems:'center',gap:10}}><Avatar name={l.name} size={36}/><View style={{flex:1,minWidth:0}}><Text numberOfLines={1} style={{fontSize:15,lineHeight:20,fontWeight:'500',color:color.ink}}>{l.name}</Text>{!!l.phone&&<Muted lines={1} raw>{l.phone}</Muted>}</View></View>
 {role==='owner'&&<Muted lines={1}>{address(l.assigned)}</Muted>}
 {!!l.tags.length&&<Row>{l.tags.slice(0,3).map(t=><Pill key={t} tone="warn" label={t}/>)}</Row>}
 {l.next_due&&<Text style={{fontSize:13,color:late(l.next_due)?color.red:color.amber}}>{dueText(l.next_due)}</Text>}</>
 const shell={backgroundColor:color.card,borderRadius:14,borderWidth:1,borderColor:color.line,padding:12,gap:8}
 return <View ref={root} style={{flex:1,minHeight:0}}>
 {!!problem&&<View style={{padding:16}}><Notice>{problem}</Notice></View>}
 <ScrollView testID="stages" horizontal style={{flex:1}} contentContainerStyle={{gap:12,paddingHorizontal:16,paddingBottom:16}}>{columns.map(c=><View key={c.stage} testID={'stage:'+c.stage} style={{width:280,borderRadius:16,backgroundColor:color.page,borderWidth:2,borderColor:over===c.stage?color.accent:'transparent'}}>
 <View style={{flexDirection:'row',alignItems:'center',gap:8,padding:12,paddingBottom:8}}><Dot shade={c.color} size={10}/><Heading raw>{c.stage}</Heading><Muted>{String(c.total)}</Muted>{c.outcome!=='open'&&<View style={{marginLeft:'auto'}}><Pill tone={c.outcome==='won'?'good':'bad'} label={c.outcome==='won'?'Won':'Lost'}/></View>}</View>
 <ScrollView style={{flex:1}} contentContainerStyle={{gap:8,paddingHorizontal:8,paddingBottom:8}}>
 {c.leads.map(l=><View key={l.id} testID={'lead:'+l.id} style={[shell,held?.lead.id===l.id&&{opacity:.35},web&&writer&&({cursor:'grab',userSelect:'none'} as object)]}>{face(l)}
 {choosing===l.id?<><Body strong>Move to</Body><Row>{columns.filter(x=>x.stage!==c.stage).map(x=><Tap raw key={x.stage} label={x.stage} hint={`Move ${l.name} to ${x.stage}`} disabled={busy} press={()=>void move(l,x.stage)}/>)}<Tap tone="quiet" label="Cancel" press={()=>choose('')}/></Row></>:
 <View style={{flexDirection:'row',gap:4,marginLeft:-10,marginBottom:-6}}><Tap tone="quiet" label="Open" hint={'Open lead '+l.name} press={()=>open(l.id)}/>{writer&&<Tap tone="quiet" label="Move" hint={'Move '+l.name} disabled={busy} press={()=>choose(l.id)}/>}</View>}</View>)}
 {!c.leads.length&&<View style={{padding:16,borderRadius:14,borderWidth:1,borderStyle:'dashed',borderColor:color.outline}}><Muted>No leads here</Muted></View>}
 {c.leads.length<c.total&&<Tap tone="quiet" label="Show more" hint={'Show more in '+c.stage} disabled={busy} press={()=>void act(async()=>{const next=summary.parse((await client.rpc('find_leads',{workspace,search,in_stage:c.stage,skip:c.leads.length}).throwOnError()).data).slice(0,20);extend(m=>({...m,[c.stage]:[...(m[c.stage]??[]),...next]}))})}/>}
 </ScrollView></View>)}</ScrollView>
 {held&&web&&<View ref={ghost} style={[shell,{position:'fixed',left:0,top:0,width:held.width,pointerEvents:'none',zIndex:20,borderColor:color.accent,transform:'translate(-999px,0)'} as object]}>{face(held.lead)}</View>}</View>
}
