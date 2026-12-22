import React,{useState} from 'react'
import {View} from 'react-native'
import type {z} from 'zod'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {loadConfig,requestId,type Config} from './crm'
import {endings,fresh,problems,reasons,recipes,stepId,stepNames,trial,without,workflows,type Graph,type Step} from './automation'
import {templates as templateList,type Template} from './marketing'
import TemplateStep from './TemplateStep'
import type {Place} from './TemplateHeader'
import {IconTap,Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,Title} from './ui'

type Editing={id:string,version:number|null,name:string,graph:Graph}
export default function Automations({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState<Editing|null>(null),[watching,watch]=useState('')
 const list=useLoad(async()=>{
   const [w,t,config]=await Promise.all([client.rpc('list_workflows',{workspace}).throwOnError(),client.rpc('list_templates',{workspace}).throwOnError(),loadConfig(client,workspace)])
   return {workflows:workflows.parse(w.data),templates:templateList.parse(t.data).filter(x=>x.state==='approved'),config}
 },workspace)
 const send=async(fn:string,args:Record<string,unknown>)=>{
   const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()})
   list.reload();return done
 }
 if(list.failed)return <><Notice>Could not load automations. Refresh to check your access.</Notice><Tap label="Try again" press={list.reload}/></>
 if(!list.data)return <><Muted>Loading…</Muted></>
 const {config}=list.data
 if(editing)return <Editor scope={{client,workspace}} key={editing.id} start={editing} config={config} templates={list.data.templates} busy={busy} problem={problem} close={()=>edit(null)}
   save={async(title,graph)=>{if(await send('save_workflow',{workflow:editing.id,expected:editing.version,title,graph}))edit(null)}}
   test={async(graph,answers)=>{let result:z.infer<typeof trial>|null=null;await act(async()=>{result=trial.parse((await client.rpc('simulate_workflow',{workspace,graph,stage:config.stages[0]?.id??null,tags:[],hour:new Date().getHours(),answers}).throwOnError()).data)});return result}}/>
 const open=(name:string,graph:Graph)=>edit({id:requestId(),version:null,name,graph})
 return <><Row between><Tap label="New automation" tone="primary" press={()=>open('',{trigger:{type:'inbound',keyword:''},steps:[]})}/><IconTap icon="refresh" label="Refresh Automations" press={list.reload}/></Row>
 <Muted>When a person replies, the bot stops in that conversation. Messages are simulated.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 <Card><Heading>Start from an example</Heading><Row>{Object.entries(recipes).map(([label,r])=><Tap key={label} label={label} hint={'Start from '+label} press={()=>open(r.name,r.graph)}/>)}</Row></Card>
 {!list.data.workflows.length&&<Empty icon="bot" title="No automations yet"/>}
 {list.data.workflows.map(w=><Card key={w.id}><Row between><Heading>{w.name}</Heading><Pill tone={w.enabled?'good':'warn'} label={w.enabled?'On':w.published?'Off':'Draft'}/></Row>
 {w.changed&&<Muted>You have changes that are not published yet.</Muted>}
 {Object.entries(w.counts).map(([k,n])=><Muted key={k}>{`${endings[k]??k}: ${n}`}</Muted>)}
 <Row>{w.mine&&<Tap label="Edit" hint={'Edit '+w.name} disabled={busy} press={()=>edit({id:w.id,version:w.version,name:w.name,graph:w.draft})}/>}
 {(!w.published||w.changed)&&<Tap tone="primary" label={w.published?'Publish changes':'Publish and turn on'} hint={'Publish '+w.name} disabled={busy} press={()=>void send('publish_workflow',{workflow:w.id,expected:w.version})}/>}
 {!!w.published&&<Tap label={w.enabled?'Turn off':'Turn on'} hint={(w.enabled?'Turn off ':'Turn on ')+w.name} disabled={busy} press={()=>void send('switch_workflow',{workflow:w.id,expected:w.version,active:!w.enabled})}/>}
 {!!w.recent.length&&<Tap tone="quiet" label={watching===w.id?'Hide activity':'Show activity'} hint={'Activity of '+w.name} press={()=>watch(watching===w.id?'':w.id)}/>}</Row>
 {watching===w.id&&w.recent.map(r=><View key={r.id} style={{gap:2}}><Body strong>{(r.lead_name??'Unlinked conversation')+' · '+(endings[r.state]??r.state)+(r.reason?' · '+(reasons[r.reason]??r.reason):'')}</Body>{r.log.map((l,i)=><Muted key={i}>{`${i+1}. ${l}`}</Muted>)}</View>)}</Card>)}</>
}
function Jump({label,steps,here,value,busy,pick}:{label:string,steps:Step[],here:number,value:string,busy:boolean,pick:(go:string)=>void}){
 const choices:[string,string][]=[['next','Next step'],...steps.slice(here+2).map((s,i)=>[s.id,`Step ${here+3+i}`] as [string,string]),['end','End']]
 return <View style={{gap:6}}><Muted>{label}</Muted><Row>{choices.map(([id,text])=><Tap key={id} label={text} hint={label+': '+text} selected={value===id||id==='next'&&steps[here+1]?.id===value} disabled={busy} press={()=>pick(id)}/>)}</Row></View>
}
function Editor({scope,start,config,templates,busy,problem,close,save,test}:{scope:Place,start:Editing,config:Config,templates:Template[],busy:boolean,problem:string,close:()=>void,save:(name:string,graph:Graph)=>Promise<void>,test:(graph:Graph,answers:string[])=>Promise<z.infer<typeof trial>|null>}){
 const [name,rename]=useState(start.name),[graph,set]=useState(start.graph),[answers,reply]=useState<string[]>([]),[result,show]=useState<z.infer<typeof trial>|null>(null)
 const {steps,trigger}=graph,issues=problems(graph,templates)
 const change=(next:Graph)=>{set(next);show(null);reply([])}
 const put=(i:number,s:Step)=>change({...graph,steps:steps.map((old,n)=>n===i?s:old)})
 const swap=(i:number,j:number)=>{const next=[...steps];[next[i],next[j]]=[next[j],next[i]];change({...graph,steps:next})}
 const run=async(list:string[])=>{const r=await test(graph,list);if(r){reply(list);show(r)}}
 const asked=result?.end==='asking'?steps[(result.trace.at(-1)?.step??1)-1]:undefined
 return <><Row><Tap label="Back to Automations" disabled={busy} press={close}/></Row><Title>{start.version===null?'New automation':'Edit automation'}</Title>
 {!!problem&&<Notice>{problem}</Notice>}
 <Card><Field label="Automation name" maxLength={80} editable={!busy} value={name} onChangeText={rename}/>
 <Body strong>Start when</Body><Row>{([['inbound','A customer writes'],['created','A lead is added'],['stage','A lead reaches a stage']] as const).map(([type,label])=><Tap key={type} label={label} selected={trigger.type===type} disabled={busy} press={()=>change({...graph,trigger:type==='inbound'?{type,keyword:''}:{type}})}/>)}</Row>
 {trigger.type==='inbound'&&<><Field label="Only if the message contains (optional)" maxLength={40} editable={!busy} value={trigger.keyword??''} onChangeText={keyword=>change({...graph,trigger:{type:'inbound',keyword}})}/><Muted>Without a word, it runs at most once a day in each conversation.</Muted></>}
 {trigger.type==='stage'&&<Row>{config.stages.map(s=><Tap key={s.id} label={s.name} hint={'Start at '+s.name} selected={trigger.stage===s.id} disabled={busy} press={()=>change({...graph,trigger:{type:'stage',stage:s.id}})}/>)}</Row>}</Card>
 {steps.map((s,i)=><Card key={s.id}><Row between><Heading>{`Step ${i+1} · ${stepNames[s.type]}`}</Heading><Row><Tap tone="quiet" label="Up" hint={`Move step ${i+1} up`} disabled={busy||!i} press={()=>swap(i,i-1)}/><Tap tone="quiet" label="Down" hint={`Move step ${i+1} down`} disabled={busy||i===steps.length-1} press={()=>swap(i,i+1)}/><Tap tone="danger" label="Remove" hint={`Remove step ${i+1}`} disabled={busy} press={()=>change({...graph,steps:without(steps,s.id)})}/></Row></Row>
 {(s.type==='message'||s.type==='ask')&&<Field label={`Text for step ${i+1}`} placeholder="Hello {{name}}, ..." multiline maxLength={1000} editable={!busy} value={s.text} onChangeText={text=>put(i,{...s,text})} style={{minHeight:72,textAlignVertical:'top'}}/>}
 {s.type==='template'&&<TemplateStep scope={scope} step={s} number={i+1} templates={templates} fields={config.fields} busy={busy} put={next=>put(i,next)}/>}
 {s.type==='ask'&&<>{s.options.map((o,n)=>{const fix=(part:Partial<typeof o>)=>put(i,{...s,options:s.options.map((x,m)=>m===n?{...x,...part}:x)});return <View key={n} style={{gap:6}}>
   <Field label={`Answer ${n+1} for step ${i+1}`} maxLength={24} editable={!busy} value={o.label} onChangeText={label=>fix({label})}/><Jump label={`Answer ${n+1} goes to`} steps={steps} here={i} value={o.go} busy={busy} pick={go=>fix({go})}/>
   {s.options.length>1&&<Row><Tap tone="quiet" label="Remove answer" hint={`Remove answer ${n+1} from step ${i+1}`} disabled={busy} press={()=>put(i,{...s,options:s.options.filter((_,m)=>m!==n)})}/></Row>}</View>})}
   {s.options.length<10&&<Tap label="Add answer" hint={`Add answer to step ${i+1}`} disabled={busy} press={()=>put(i,{...s,options:[...s.options,{label:'',go:'next'}]})}/>}<Muted>After two unclear answers, a person takes over.</Muted></>}
 {s.type==='condition'&&<><Row>{([['hours','Office hours','9-18'],['stage','Lead stage',''],['tag','Lead tag','']] as const).map(([kind,label,value])=><Tap key={kind} label={label} hint={`Step ${i+1} checks ${label}`} selected={s.test===kind} disabled={busy} press={()=>put(i,{...s,test:kind,value})}/>)}</Row>
   {s.test==='stage'?<Row>{config.stages.map(x=><Tap key={x.id} label={x.name} hint={`Step ${i+1} checks for ${x.name}`} selected={s.value===x.id} disabled={busy} press={()=>put(i,{...s,value:x.id})}/>)}</Row>:<Field label={s.test==='hours'?'From and to hour, workspace time':'Tag'} placeholder={s.test==='hours'?'9-18':'hot'} autoCapitalize="none" maxLength={30} editable={!busy} value={s.value} onChangeText={value=>put(i,{...s,value})}/>}
   <Jump label="If yes" steps={steps} here={i} value={s.yes} busy={busy} pick={yes=>put(i,{...s,yes})}/><Jump label="If no" steps={steps} here={i} value={s.no} busy={busy} pick={no=>put(i,{...s,no})}/></>}
 {s.type==='wait'&&<Row>{([['1 hour',60],['3 hours',180],['1 day',1440],['2 days',2880],['1 week',10080]] as const).map(([label,minutes])=><Tap key={label} label={label} hint={`Step ${i+1} waits ${label}`} selected={s.minutes===minutes} disabled={busy} press={()=>put(i,{...s,minutes})}/>)}</Row>}
 {s.type==='tag'&&<Field label={`Tag for step ${i+1}`} autoCapitalize="none" maxLength={30} editable={!busy} value={s.tag} onChangeText={tag=>put(i,{...s,tag})}/>}
 {s.type==='stage'&&<Row>{config.stages.map(x=><Tap key={x.id} label={x.name} hint={`Step ${i+1} moves to ${x.name}`} selected={s.stage===x.id} disabled={busy} press={()=>put(i,{...s,stage:x.id})}/>)}</Row>}
 {s.type==='task'&&<><Field label={`Follow-up for step ${i+1}`} maxLength={200} editable={!busy} value={s.title} onChangeText={title=>put(i,{...s,title})}/><Row>{([['Now',0],['Next day',1],['In 3 days',3],['In a week',7]] as const).map(([label,days])=><Tap key={label} label={label} hint={`Step ${i+1} due ${label}`} selected={s.days===days} disabled={busy} press={()=>put(i,{...s,days})}/>)}</Row></>}
 {s.type==='handoff'&&<Muted>The bot stops and adds a follow-up for your team.</Muted>}</Card>)}
 {steps.length<30&&<Card><Heading>Add a step</Heading><Row>{(Object.keys(stepNames) as Step['type'][]).map(t=><Tap key={t} label={stepNames[t]} hint={'Add step '+stepNames[t]} disabled={busy} press={()=>change({...graph,steps:[...steps,fresh(t,stepId(steps))]})}/>)}</Row></Card>}
 {issues.slice(0,5).map(p=><Muted key={p}>{p}</Muted>)}
 <Card><Heading>Try it</Heading><Muted>This shows the path with a sample customer. Nothing is sent or saved.</Muted>
 <Row><Tap label={result?'Start over':'Run test'} disabled={busy||!!issues.length} press={()=>void run([])}/></Row>
 {result?.trace.map((t,i)=><Body key={i}>{t.type==='answer'?'Customer: '+t.text:t.type==='retry'?'Asks again':`${t.step}. ${stepNames[t.type as Step['type']]??t.type}${t.text?': '+t.text:''}`}</Body>)}
 {result&&<Pill label={endings[result.end]??result.end}/>}
 {asked?.type==='ask'&&<Row>{asked.options.map(o=><Tap key={o.label} label={o.label} hint={'Test answer '+o.label} disabled={busy} press={()=>void run([...answers,o.label])}/>)}<Tap tone="quiet" label="Something else" disabled={busy} press={()=>void run([...answers,'?'])}/></Row>}</Card>
 <Tap tone="primary" label="Save automation" disabled={busy||!name.trim()||!!issues.length} press={()=>void save(name.trim(),graph)}/></>
}
