import React from 'react'
import type {Step} from './automation'
import type {CustomField} from './crm'
import {useLoad} from './data'
import {useLayout} from './layout'
import {orderParts,type Rule,type Template} from './marketing'
import {offerList} from './offer'
import {Framed,type Place} from './TemplateHeader'
import {Buttons} from './Templates'
import Variables from './Variables'
import {Body,Card,Muted,Notice,Row,Tap} from './ui'

type Sending=Extract<Step,{type:'template'}>
export default function TemplateStep({scope,step,number,templates,fields,busy,start,section,put}:{scope:Place,step:Sending,number:number,templates:Template[],fields:CustomField[],busy:boolean,start:string,section?:string,put:(next:Sending)=>void}){
 const chosen=templates.find(t=>t.id===step.template)
 // An own section also offers its fields, by their ID.
 const {own,on}=useLayout(),coupons=useLoad(async()=>start==='cart'&&on('offers')?offerList.parse((await scope.client.rpc('list_offers',{workspace:scope.workspace}).throwOnError()).data).offers.filter(o=>o.coupon):[],scope.workspace+start)
 const running=(coupons.data??[]).filter(o=>o.state==='live'||o.state==='soon'),ended=!!coupons.data&&Object.values(step.mapping).some(r=>r.from==='order'&&r.part.startsWith('coupon:')&&!running.some(o=>'coupon:'+o.id===r.part))
 const parts:[string,string][]=[...orderParts[start]??[],...start==='own'?(own.find(s=>s.id===section)?.fields??[]).map(f=>[f.id,f.label] as [string,string]):[],...running.map(o=>['coupon:'+o.id,o.coupon!.code] as [string,string])]
 // Every variable gets a rule at once, so nothing can be left out without being shown.
 const guess=(v:string):Rule=>v==='name'?{from:'name'}:parts.some(p=>p[0]===v)?{from:'order',part:v}:v==='coupon'&&running.length===1?{from:'order',part:'coupon:'+running[0].id}:{from:'text',text:''}
 const pick=(t:Template)=>put({...step,template:t.id,mapping:Object.fromEntries(t.variables.map(v=>[v,step.mapping[v]??guess(v)]))})
 return <><Muted>Works when the reply window is closed or there is no chat yet. Only leads with a phone number and recorded marketing permission receive it.</Muted>
 {!templates.length?<Notice tone="warn">You need an approved template first. Create one in Templates.</Notice>:<Row>{templates.map(t=><Tap raw key={t.id} label={t.name} hint={`Step ${number} uses template ${t.name}`} selected={t.id===step.template} disabled={busy} press={()=>pick(t)}/>)}</Row>}
 {!chosen&&!!step.template&&!!templates.length&&<Notice tone="warn">The template used here is not available any more. Choose another one.</Notice>}
 {chosen&&<><Card><Framed {...scope} of={chosen}><Body raw>{chosen.body}</Body></Framed><Buttons list={chosen.buttons}/></Card>
 <Variables names={chosen.variables} rule={v=>step.mapping[v]??{from:'text',text:''}} put={(v,next)=>put({...step,mapping:{...step.mapping,[v]:next}})} fields={fields} parts={parts} busy={busy}/>
 {ended&&<Notice tone="warn">The coupon chosen here has ended. This message is not sent any more. Choose another one.</Notice>}
 {start==='cart'&&running.length>0&&<Muted>The code is checked again before each message. A code that ended is never sent.</Muted>}
 <Muted>If a lead has no value for one of these, the message is not sent.</Muted></>}</>
}
