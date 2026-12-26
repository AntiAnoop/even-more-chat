import React from 'react'
import {View} from 'react-native'
import {laterStarts,hourName,weekdays,type AdForm,type Graph,type Step} from './automation'
import type {Config} from './crm'
import type {Member} from './Team'
import type {Template} from './marketing'
import TemplateStep from './TemplateStep'
import type {Place} from './TemplateHeader'
import {Body,Choice,Field,Muted,Row,Tap} from './ui'
import {fill,say,sayAs} from './say'
import {useLayout} from './layout'
import {orderStates,returnSteps} from './shop'
import {stateWord} from './table'
import {backEvent,visitEvents} from './visit'
import {applicationEvents} from './application'
import {passEvents} from './membership'
import {paymentEvents} from './due'

function Jump({label,steps,here,value,busy,pick}:{label:string,steps:Step[],here:number,value:string,busy:boolean,pick:(go:string)=>void}){
 const choices:[string,string][]=[['next','Next step'],...steps.slice(here+2).map((s,i)=>[s.id,`Step ${here+3+i}`] as [string,string]),['end','End']]
 return <View style={{gap:6}}><Muted>{label}</Muted><Row>{choices.map(([id,text])=><Tap key={id} label={text} hint={label+': '+say(text)} selected={value===id||id==='next'&&steps[here+1]?.id===value} disabled={busy} press={()=>pick(id)}/>)}</Row></View>
}
// Which field, and what it should be. Nothing written means "is filled in".
function FieldCheck({s,n,config,busy,put}:{s:Extract<Step,{type:'condition'}>,n:number,config:Config,busy:boolean,put:(s:Step)=>void}){
 const field=config.fields.find(f=>f.id===s.field)
 const choices=field?.kind==='select'?field.options:field?.kind==='checkbox'?['true']:[]
 if(!config.fields.length)return <Muted>Add your own lead fields first, in Pipeline and fields.</Muted>
 return <><Row>{config.fields.map(f=><Tap raw key={f.id} label={f.label} hint={`Step ${n} checks ${f.label}`} selected={f.id===s.field} disabled={busy} press={()=>put({...s,field:f.id,value:f.kind==='checkbox'?'true':''})}/>)}</Row>
 {field&&(choices.length?<Row>{[...(field.kind==='select'?['']:[]),...choices].map(c=><Tap raw={field.kind==='select'&&!!c} key={c} label={c==='true'&&field.kind==='checkbox'?'Ticked':c||'Filled in'} hint={fill(`Step ${n}: * is *`,field.label,c==='true'&&field.kind==='checkbox'?say('Ticked').toLowerCase():c||say('filled in'))} selected={s.value===c} disabled={busy} press={()=>put({...s,value:c})}/>)}</Row>:
   <><Field label={fill('* is',field.label)} placeholder={field.kind==='date'?'2027-01-31':undefined} maxLength={200} editable={!busy} value={s.value} onChangeText={value=>put({...s,value})}/><Muted>Leave this empty to check that anything is filled in.</Muted></>)}</>
}
type Props={scope:Place,steps:Step[],i:number,config:Config,templates:Template[],agents:Member[],busy:boolean,drawn?:boolean,start:string,section?:string,put:(s:Step)=>void}
// The settings of one step. The list and the drag-and-drop page share them.
export default function StepForm({scope,steps,i,config,templates,agents,busy,drawn=false,start,section,put}:Props){
 const s=steps[i],plain=s.type!=='ask'&&s.type!=='condition'&&s.type!=='handoff'
 return <>{(s.type==='message'||s.type==='ask')&&<Field label={`Text for step ${i+1}`} placeholder="Hello {{name}}, ..." multiline maxLength={1000} editable={!busy} value={s.text} onChangeText={text=>put({...s,text})} style={{minHeight:72,textAlignVertical:'top'}}/>}
 {s.type==='template'&&<TemplateStep scope={scope} step={s} number={i+1} templates={templates} fields={config.fields} start={start} section={section} busy={busy} put={next=>put(next)}/>}
 {s.type==='ask'&&<>{s.options.map((o,n)=>{const fix=(part:Partial<typeof o>)=>put({...s,options:s.options.map((x,m)=>m===n?{...x,...part}:x)});return <View key={n} style={{gap:6}}>
   <Field label={`Answer ${n+1} for step ${i+1}`} maxLength={24} editable={!busy} value={o.label} onChangeText={label=>fix({label})}/><Jump label={`Answer ${n+1} goes to`} steps={steps} here={i} value={o.go} busy={busy} pick={go=>fix({go})}/>
   {s.options.length>1&&<Row><Tap tone="quiet" label="Remove answer" hint={`Remove answer ${n+1} from step ${i+1}`} disabled={busy} press={()=>put({...s,options:s.options.filter((_,m)=>m!==n)})}/></Row>}</View>})}
   {s.options.length<10&&<Tap label="Add answer" hint={`Add answer to step ${i+1}`} disabled={busy} press={()=>put({...s,options:[...s.options,{label:'',go:drawn?'end':'next'}]})}/>}<Muted>After two unclear answers, a person takes over.</Muted></>}
 {s.type==='condition'&&<><Row>{([['hours','Office hours','9-18'],['stage','Lead stage',''],['tag','Lead tag',''],['field','Lead field','']] as const).map(([kind,label,value])=><Tap key={kind} label={label} hint={`Step ${i+1} checks ${say(label)}`} selected={s.test===kind} disabled={busy} press={()=>put({...s,test:kind,value,field:undefined})}/>)}</Row>
   {s.test==='stage'?<Row>{config.stages.map(x=><Tap raw key={x.id} label={x.name} hint={`Step ${i+1} checks for ${x.name}`} selected={s.value===x.id} disabled={busy} press={()=>put({...s,value:x.id})}/>)}</Row>:s.test==='field'?<FieldCheck s={s} n={i+1} config={config} busy={busy} put={put}/>:<Field label={s.test==='hours'?'From and to hour, workspace time':'Tag'} placeholder={s.test==='hours'?'9-18':'hot'} autoCapitalize="none" maxLength={30} editable={!busy} value={s.value} onChangeText={value=>put({...s,value})}/>}
   <Jump label="If yes" steps={steps} here={i} value={s.yes} busy={busy} pick={yes=>put({...s,yes})}/><Jump label="If no" steps={steps} here={i} value={s.no} busy={busy} pick={no=>put({...s,no})}/></>}
 {s.type==='wait'&&<Row>{([['1 hour',60],['3 hours',180],['1 day',1440],['2 days',2880],['1 week',10080]] as const).map(([label,minutes])=><Tap key={label} label={label} hint={`Step ${i+1} waits ${say(label)}`} selected={s.minutes===minutes} disabled={busy} press={()=>put({...s,minutes})}/>)}</Row>}
 {s.type==='tag'&&<Field label={`Tag for step ${i+1}`} autoCapitalize="none" maxLength={30} editable={!busy} value={s.tag} onChangeText={tag=>put({...s,tag})}/>}
 {s.type==='stage'&&<Row>{config.stages.map(x=><Tap raw key={x.id} label={x.name} hint={`Step ${i+1} moves to ${x.name}`} selected={s.stage===x.id} disabled={busy} press={()=>put({...s,stage:x.id})}/>)}</Row>}
 {s.type==='task'&&<><Field label={`Follow-up for step ${i+1}`} maxLength={200} editable={!busy} value={s.title} onChangeText={title=>put({...s,title})}/><Row>{([['Now',0],['Next day',1],['In 3 days',3],['In a week',7]] as const).map(([label,days])=><Tap key={label} label={label} hint={`Step ${i+1} due ${say(label)}`} selected={s.days===days} disabled={busy} press={()=>put({...s,days})}/>)}</Row></>}
 {s.type==='assign'&&<><Row>{[{member_id:'least',address:'Whoever has fewest'},...agents.filter(a=>a.member_role==='agent')].map(a=><Tap raw key={a.member_id} label={a.member_id==='least'?say(a.address):a.address} hint={`Step ${i+1} gives the lead to ${a.member_id==='least'?say(a.address):a.address}`} selected={s.agent===a.member_id} disabled={busy} press={()=>put({...s,agent:a.member_id})}/>)}</Row>
   <Row><Tap label="Only if nobody has it" hint={`Step ${i+1}: only if nobody has it`} selected={s.free} disabled={busy} press={()=>put({...s,free:true})}/><Tap label="Always" hint={`Step ${i+1}: always`} selected={!s.free} disabled={busy} press={()=>put({...s,free:false})}/></Row><Muted>The agent sees the lead and its chat at once.</Muted></>}
 {s.type==='booking'&&<><Row>{([['en','English'],['hi','Hindi']] as const).map(([lang,label])=><Tap key={lang} label={label} hint={`Step ${i+1} writes in ${say(label)}`} selected={s.lang===lang} disabled={busy} press={()=>put({...s,lang})}/>)}</Row><Muted>The customer chooses the service, the person, the day and a free time, one question at a time. They can also change or cancel an appointment.</Muted><Muted>A person takes over when no time is free, after two unclear answers, or when the customer asks.</Muted></>}
 {s.type==='handoff'&&<Muted>The bot stops and adds a follow-up for your team.</Muted>}
 {plain&&steps.length>i+1&&(drawn||s.go!==undefined||steps.length>i+2)&&<Jump label="Then" steps={steps} here={i} value={s.go??'next'} busy={busy} pick={go=>put({...s,go})}/>}</>
}
// Each kind counts days from something else, so the words and the limits change with it.
function Later({graph,config,busy,change}:{graph:Graph,config:Config,busy:boolean,change:(g:Graph)=>void}){
 const {trigger}=graph,dates=config.fields.filter(f=>f.kind==='date'),yearly=trigger.status==='date',put=(part:Partial<Graph['trigger']>)=>change({...graph,trigger:{...trigger,...part}})
 return <><Row>{laterStarts.map(([id,label])=><Tap key={id} label={label} hint={'Start when: '+say(label)} selected={trigger.status===id} disabled={busy} press={()=>change({...graph,trigger:{type:'later',status:id,wait:id==='after'?3:id==='quiet'?30:id==='before'?1:0,field:id==='date'?dates[0]?.id:undefined}})}/>)}</Row>
 {yearly&&(dates.length?<Row>{dates.map(f=><Tap raw key={f.id} label={f.label} hint={fill('Use the date *',f.label)} selected={trigger.field===f.id} disabled={busy} press={()=>put({field:f.id})}/>)}</Row>:<Muted>First add a date field for leads, such as Birthday, in Pipeline and fields.</Muted>)}
 <Field label={yearly||trigger.status==='before'?'How many days before? 0 is the same day':'After how many days?'} keyboardType="number-pad" maxLength={3} editable={!busy} value={trigger.wait===undefined?'':String(trigger.wait)} onChangeText={text=>{const n=text.replace(/\D/g,'');put({wait:n?Number(n):undefined})}}/>
 <Muted>{trigger.status==='before'?'For a trip, stay, job, table, test drive, vehicle service or class. Nobody gets it on the day they booked. Appointments and visits have their own reminder.':trigger.status==='after'?'Counts from a delivered order, a finished visit, job, stay, trip, event, service or table. Not after a return.':yearly?'Goes out once a year for each person who has this date.':'Counts from their last order or visit. Nobody gets it who has something booked, an open order or wrote in the last 3 days.'}</Muted><Muted>Goes out between 9 am and 8 pm. Offers and wishes need permission for marketing messages.</Muted></>
}
export function TriggerForm({graph,config,forms,busy,change}:{graph:Graph,config:Config,forms:AdForm[],busy:boolean,change:(g:Graph)=>void}){
 const {trigger}=graph,{on,own,food}=useLayout(),mine=own.filter(s=>s.shown||s.id===trigger.section),section=mine.find(s=>s.id===trigger.section)
 return <><Body strong>Start when</Body><Row>{([['inbound','A customer writes'],['created','A lead is added'],['stage','A lead reaches a stage'],['tag','A tag is added'],['due','A follow-up is due'],['schedule','On chosen days'],['form','An ad form is filled in'],['cart','A cart was left'],['order','An order changes'],['visit','A visit or call changes'],['payment','A payment is due or made'],['application','An application changes'],['membership','A membership starts or ends'],['later','Some time later'],['own','An entry reaches a step']] as const).filter(([type])=>type===trigger.type||(type==='visit'?on('visits'):type==='payment'?on('payments'):type==='application'?on('applications'):type==='membership'?on('memberships'):type==='own'?mine.length>0:type!=='cart'&&type!=='order'||on('orders'))).map(([type,label])=><Tap key={type} label={label} selected={trigger.type===type} disabled={busy} press={()=>change({...graph,trigger:type==='inbound'?{type,keyword:''}:type==='schedule'?{type,days:[1],hour:10}:type==='own'?{type,section:mine[0]?.id}:type==='application'?{type,status:'papers'}:type==='membership'?{type,status:'soon'}:type==='later'?{type,status:'after',wait:3}:{type}})}/>)}</Row>
 {trigger.type==='inbound'&&<><Field label="Only if the message contains (optional)" maxLength={40} editable={!busy} value={trigger.keyword??''} onChangeText={keyword=>change({...graph,trigger:{type:'inbound',keyword}})}/><Muted>Without a word, it runs at most once a day in each conversation.</Muted></>}
 {trigger.type==='tag'&&<><Field label="Tag that starts this" autoCapitalize="none" maxLength={30} editable={!busy} value={trigger.tag??''} onChangeText={tag=>change({...graph,trigger:{type:'tag',tag}})}/><Muted>Starts when a person adds the tag to a lead. Tags added by automations and imports do not count.</Muted></>}
 {trigger.type==='form'&&<><Row>{[{id:'',name:'Any form'},...forms].map(f=><Tap raw={!!f.id} key={f.id} label={f.name} hint={'Start with form: '+(f.id?f.name:say(f.name))} selected={(trigger.form??'')===f.id} disabled={busy} press={()=>change({...graph,trigger:{type:'form',form:f.id||undefined}})}/>)}</Row>
 <Muted>Starts each time somebody fills in an ad form, also when they are a lead already.</Muted>{!forms.length&&<Muted>There are no ad forms yet. An owner adds them in Meta ads.</Muted>}</>}
 {trigger.type==='cart'&&<Muted>Starts once for each cart that was left without an order.</Muted>}
 {trigger.type==='order'&&<Row>{([['','Any change','Any change'],...orderStates.map(([id])=>[id,...stateWord(id,food)]),...returnSteps.map(([id,label])=>[id,label,label])] as typeof orderStates).map(([id,label,key])=><Tap key={id} label={sayAs(label,key)} hint={'Start when: '+sayAs(label,key)} selected={(trigger.status??'')===id} disabled={busy} press={()=>change({...graph,trigger:{type:'order',status:id||undefined}})}/>)}</Row>}
 {trigger.type==='visit'&&<><Row>{([['visit','Visits in person'],['call','Phone calls'],['appointment','Appointments']] as const).map(([id,label])=><Tap key={id} label={label} selected={(trigger.meeting??'visit')===id} disabled={busy} press={()=>change({...graph,trigger:{...trigger,meeting:id==='visit'?undefined:id,status:trigger.status==='back'?undefined:trigger.status}})}/>)}</Row><Row>{([['','Any change','Any change'],...visitEvents,...trigger.meeting==='appointment'?[backEvent]:[]] as typeof visitEvents).map(([id,label,key])=><Tap key={id} label={sayAs(label,key)} hint={'Start when: '+sayAs(label,key)} selected={(trigger.status??'')===id} disabled={busy} press={()=>change({...graph,trigger:{...trigger,status:id||undefined}})}/>)}</Row>
 {trigger.status==='soon'&&<Muted>Starts once before each planned visit. A visit booked later than the reminder time starts nothing.</Muted>}
 {trigger.status==='back'&&<Muted>Starts on the day you chose after an appointment, unless a newer one is booked with the same person.</Muted>}</>}
 {trigger.type==='payment'&&<><Row>{([['','Any change','Any change'],...paymentEvents] as typeof paymentEvents).map(([id,label,key])=><Tap key={id} label={sayAs(label,key)} hint={'Start when: '+sayAs(label,key)} selected={(trigger.status??'')===id} disabled={busy} press={()=>change({...graph,trigger:{type:'payment',status:id||undefined}})}/>)}</Row>
 <Muted>Reminders go out between 9 am and 8 pm, once for each payment. They stop by themselves when the money is recorded or the customer says it is paid.</Muted></>}
 {trigger.type==='application'&&<><Row>{applicationEvents.map(([id,label,key])=><Tap raw key={id} label={sayAs(label,key)} hint={fill('Start when: *',sayAs(label,key))} selected={trigger.status===id} disabled={busy} press={()=>change({...graph,trigger:{type:'application',status:id}})}/>)}</Row>
 <Muted>{trigger.status==='papers'?'Goes out 3 and 7 days after the last change, between 9 am and 8 pm. It stops when all papers came or the student moves on.':'If the student moves on first, the older message is not sent.'}</Muted></>}
 {trigger.type==='membership'&&<><Row>{passEvents.map(([id,label])=><Tap key={id} label={label} hint={'Start when: '+say(label)} selected={trigger.status===id} disabled={busy} press={()=>change({...graph,trigger:{type:'membership',status:id}})}/>)}</Row><Muted>Goes out between 9 am and 8 pm, once for each membership. It stops when the customer renews.</Muted></>}
 {trigger.type==='later'&&<Later {...{graph,config,busy,change}}/>}
 {trigger.type==='own'&&<><Row>{mine.map(s=><Tap raw key={s.id} label={s.name} hint={fill('Start in *',s.name)} selected={s.id===trigger.section} disabled={busy} press={()=>change({...graph,trigger:{type:'own',section:s.id}})}/>)}</Row>
 {!!section?.steps.length&&<><Body strong>Which step?</Body><Row>{[{id:'',name:'Any step'},...section.steps].map(s=><Tap raw={!!s.id} key={s.id} label={s.name} hint={fill('Start at step: *',s.id?s.name:say(s.name))} selected={(trigger.status??'')===s.id} disabled={busy} press={()=>change({...graph,trigger:{...trigger,status:s.id||undefined}})}/>)}</Row></>}
 <Muted>Only entries with a customer start this. If an entry moves on first, its older message is not sent.</Muted></>}
 {trigger.type==='due'&&<Muted>Starts when a follow-up your team added becomes due and is not done. Follow-ups added by automations do not count.</Muted>}
 {trigger.type==='schedule'&&<><Row>{weekdays.map((name,i)=>{const on=!!trigger.days?.includes(i+1);return <Tap key={name} label={name} hint={(on?'Leave out ':'Include ')+say(name)} selected={on} disabled={busy} press={()=>change({...graph,trigger:{...trigger,days:on?trigger.days?.filter(d=>d!==i+1):[...trigger.days??[],i+1].sort()}})}/>})}</Row>
 <Choice label="At" value={String(trigger.hour??10)} options={Array.from({length:24},(_,h)=>[String(h),hourName(h)] as [string,string])} disabled={busy} pick={h=>change({...graph,trigger:{...trigger,hour:Number(h)}})}/>
 <Body strong>For which leads</Body><Row>{[{id:'',name:'Any stage'},...config.stages].map(s=><Tap raw={!!s.id} key={s.id} label={s.name} hint={'Only '+(s.id?s.name:say(s.name))} selected={(trigger.stage??'')===s.id} disabled={busy} press={()=>change({...graph,trigger:{...trigger,stage:s.id||undefined}})}/>)}</Row>
 <Field label="Only leads with this tag (optional)" autoCapitalize="none" maxLength={30} editable={!busy} value={trigger.tag??''} onChangeText={tag=>change({...graph,trigger:{...trigger,tag:tag||undefined}})}/>
 <Muted>Workspace time. It runs once a day for each matching lead, for up to 200 leads. Each lead uses one automation run. People who sent STOP are left out.</Muted></>}
 {trigger.type==='stage'&&<Row>{config.stages.map(s=><Tap raw key={s.id} label={s.name} hint={'Start at '+s.name} selected={trigger.stage===s.id} disabled={busy} press={()=>change({...graph,trigger:{type:'stage',stage:s.id}})}/>)}</Row>}</>
}
