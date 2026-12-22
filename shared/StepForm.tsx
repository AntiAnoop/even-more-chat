import React from 'react'
import {View} from 'react-native'
import {type Graph,type Step} from './automation'
import type {Config} from './crm'
import type {Template} from './marketing'
import TemplateStep from './TemplateStep'
import type {Place} from './TemplateHeader'
import {Body,Field,Muted,Row,Tap} from './ui'

function Jump({label,steps,here,value,busy,pick}:{label:string,steps:Step[],here:number,value:string,busy:boolean,pick:(go:string)=>void}){
 const choices:[string,string][]=[['next','Next step'],...steps.slice(here+2).map((s,i)=>[s.id,`Step ${here+3+i}`] as [string,string]),['end','End']]
 return <View style={{gap:6}}><Muted>{label}</Muted><Row>{choices.map(([id,text])=><Tap key={id} label={text} hint={label+': '+text} selected={value===id||id==='next'&&steps[here+1]?.id===value} disabled={busy} press={()=>pick(id)}/>)}</Row></View>
}
type Props={scope:Place,steps:Step[],i:number,config:Config,templates:Template[],busy:boolean,drawn?:boolean,put:(s:Step)=>void}
// The settings of one step. The list and the drag-and-drop page share them.
export default function StepForm({scope,steps,i,config,templates,busy,drawn=false,put}:Props){
 const s=steps[i],plain=s.type!=='ask'&&s.type!=='condition'&&s.type!=='handoff'
 return <>{(s.type==='message'||s.type==='ask')&&<Field label={`Text for step ${i+1}`} placeholder="Hello {{name}}, ..." multiline maxLength={1000} editable={!busy} value={s.text} onChangeText={text=>put({...s,text})} style={{minHeight:72,textAlignVertical:'top'}}/>}
 {s.type==='template'&&<TemplateStep scope={scope} step={s} number={i+1} templates={templates} fields={config.fields} busy={busy} put={next=>put(next)}/>}
 {s.type==='ask'&&<>{s.options.map((o,n)=>{const fix=(part:Partial<typeof o>)=>put({...s,options:s.options.map((x,m)=>m===n?{...x,...part}:x)});return <View key={n} style={{gap:6}}>
   <Field label={`Answer ${n+1} for step ${i+1}`} maxLength={24} editable={!busy} value={o.label} onChangeText={label=>fix({label})}/><Jump label={`Answer ${n+1} goes to`} steps={steps} here={i} value={o.go} busy={busy} pick={go=>fix({go})}/>
   {s.options.length>1&&<Row><Tap tone="quiet" label="Remove answer" hint={`Remove answer ${n+1} from step ${i+1}`} disabled={busy} press={()=>put({...s,options:s.options.filter((_,m)=>m!==n)})}/></Row>}</View>})}
   {s.options.length<10&&<Tap label="Add answer" hint={`Add answer to step ${i+1}`} disabled={busy} press={()=>put({...s,options:[...s.options,{label:'',go:drawn?'end':'next'}]})}/>}<Muted>After two unclear answers, a person takes over.</Muted></>}
 {s.type==='condition'&&<><Row>{([['hours','Office hours','9-18'],['stage','Lead stage',''],['tag','Lead tag','']] as const).map(([kind,label,value])=><Tap key={kind} label={label} hint={`Step ${i+1} checks ${label}`} selected={s.test===kind} disabled={busy} press={()=>put({...s,test:kind,value})}/>)}</Row>
   {s.test==='stage'?<Row>{config.stages.map(x=><Tap key={x.id} label={x.name} hint={`Step ${i+1} checks for ${x.name}`} selected={s.value===x.id} disabled={busy} press={()=>put({...s,value:x.id})}/>)}</Row>:<Field label={s.test==='hours'?'From and to hour, workspace time':'Tag'} placeholder={s.test==='hours'?'9-18':'hot'} autoCapitalize="none" maxLength={30} editable={!busy} value={s.value} onChangeText={value=>put({...s,value})}/>}
   <Jump label="If yes" steps={steps} here={i} value={s.yes} busy={busy} pick={yes=>put({...s,yes})}/><Jump label="If no" steps={steps} here={i} value={s.no} busy={busy} pick={no=>put({...s,no})}/></>}
 {s.type==='wait'&&<Row>{([['1 hour',60],['3 hours',180],['1 day',1440],['2 days',2880],['1 week',10080]] as const).map(([label,minutes])=><Tap key={label} label={label} hint={`Step ${i+1} waits ${label}`} selected={s.minutes===minutes} disabled={busy} press={()=>put({...s,minutes})}/>)}</Row>}
 {s.type==='tag'&&<Field label={`Tag for step ${i+1}`} autoCapitalize="none" maxLength={30} editable={!busy} value={s.tag} onChangeText={tag=>put({...s,tag})}/>}
 {s.type==='stage'&&<Row>{config.stages.map(x=><Tap key={x.id} label={x.name} hint={`Step ${i+1} moves to ${x.name}`} selected={s.stage===x.id} disabled={busy} press={()=>put({...s,stage:x.id})}/>)}</Row>}
 {s.type==='task'&&<><Field label={`Follow-up for step ${i+1}`} maxLength={200} editable={!busy} value={s.title} onChangeText={title=>put({...s,title})}/><Row>{([['Now',0],['Next day',1],['In 3 days',3],['In a week',7]] as const).map(([label,days])=><Tap key={label} label={label} hint={`Step ${i+1} due ${label}`} selected={s.days===days} disabled={busy} press={()=>put({...s,days})}/>)}</Row></>}
 {s.type==='handoff'&&<Muted>The bot stops and adds a follow-up for your team.</Muted>}
 {plain&&steps.length>i+1&&(drawn||s.go!==undefined||steps.length>i+2)&&<Jump label="Then" steps={steps} here={i} value={s.go??'next'} busy={busy} pick={go=>put({...s,go})}/>}</>
}
export function TriggerForm({graph,config,busy,change}:{graph:Graph,config:Config,busy:boolean,change:(g:Graph)=>void}){
 const {trigger}=graph
 return <><Body strong>Start when</Body><Row>{([['inbound','A customer writes'],['created','A lead is added'],['stage','A lead reaches a stage']] as const).map(([type,label])=><Tap key={type} label={label} selected={trigger.type===type} disabled={busy} press={()=>change({...graph,trigger:type==='inbound'?{type,keyword:''}:{type}})}/>)}</Row>
 {trigger.type==='inbound'&&<><Field label="Only if the message contains (optional)" maxLength={40} editable={!busy} value={trigger.keyword??''} onChangeText={keyword=>change({...graph,trigger:{type:'inbound',keyword}})}/><Muted>Without a word, it runs at most once a day in each conversation.</Muted></>}
 {trigger.type==='stage'&&<Row>{config.stages.map(s=><Tap key={s.id} label={s.name} hint={'Start at '+s.name} selected={trigger.stage===s.id} disabled={busy} press={()=>change({...graph,trigger:{type:'stage',stage:s.id}})}/>)}</Row>}</>
}
