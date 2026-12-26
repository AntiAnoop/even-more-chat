import React,{useLayoutEffect,useState} from 'react'
import {View} from 'react-native'
import type {z} from 'zod'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {loadConfig,requestId,type Config} from './crm'
import {edit as redraw,placed,reached,remove,tidy} from './canvas'
import {copyName} from './Campaigns'
import FlowCanvas,{drawable} from './FlowCanvas'
import {useBar,useWide,Told} from './Shell'
import StepForm,{TriggerForm} from './StepForm'
import Examples from './Examples'
import {useLayout} from './layout'
import {anyRecipes} from './packs'
import {staff,type Member} from './Team'
import {applicationEvents} from './application'
import {passEvents} from './membership'
import {adForms,endings,fresh,hourName,weekdays,problems,reasons,recipes,shopRecipes,stepId,stepNames,trial,callRecipes,appointmentRecipes,applicationRecipes,laterRecipes,laterStarts,startOf,membershipRecipes,ownRecipes,paymentRecipes,visitRecipes,workflows,type AdForm,type Graph,type Step} from './automation'
import {templates as templateList,type Template} from './marketing'
import type {Place} from './TemplateHeader'
import {Body,Card,Empty,Field,Heading,IconTap,Muted,Notice,Pill,Row,Tap,color} from './ui'
import {fill,say,sayAs,sayEvent} from './say'
import {useUnsaved} from './leave'

type Editing={id:string,version:number|null,name:string,graph:Graph}
export default function Automations({client,workspace,role,denied,full}:Scope & {full:(on:boolean)=>void}){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState<Editing|null>(null),[watching,watch]=useState('')
 const list=useLoad(async()=>{
   const [w,t,config,team,f]=await Promise.all([client.rpc('list_workflows',{workspace}).throwOnError(),client.rpc('list_templates',{workspace}).throwOnError(),loadConfig(client,workspace),role==='owner'?client.rpc('member_scopes',{workspace}).throwOnError():null,client.rpc('ad_form_names',{workspace}).throwOnError()])
   return {workflows:workflows.parse(w.data),templates:templateList.parse(t.data).filter(x=>x.state==='approved'),config,forms:adForms.parse(f.data),agents:team?staff.parse(team.data):null}
 },workspace+role)
 const {pack,on,own,calls,care}=useLayout(),mine=own.filter(s=>s.shown)
 const send=async(fn:string,args:Record<string,unknown>)=>{
   const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()})
   list.reload();return done
 }
 useBar(editing?{}:{refresh:list.reload,refreshLabel:'Refresh Automations'})
 if(list.failed)return <><Notice>Could not load automations. Refresh to check your access.</Notice><Tap label="Try again" press={list.reload}/></>
 if(!list.data)return <><Muted>Loading…</Muted></>
 const {config}=list.data
 if(editing)return <Editor full={full} scope={{client,workspace}} key={editing.id} start={editing} config={config} templates={list.data.templates} forms={list.data.forms} agents={list.data.agents} busy={busy} problem={problem} close={()=>edit(null)}
   save={async(title,graph)=>{if(await send('save_workflow',{workflow:editing.id,expected:editing.version,title,graph}))edit(null)}}
   test={async(graph,answers,sample)=>{let result:z.infer<typeof trial>|null=null;await act(async()=>{result=trial.parse((await client.rpc('simulate_workflow',{workspace,graph,stage:config.stages[0]?.id??null,tags:[],hour:new Date().getHours(),answers,sample_details:sample}).throwOnError()).data)});return result}}/>
 const every={...recipes,...shopRecipes,...visitRecipes,...callRecipes,...appointmentRecipes,...paymentRecipes,...applicationRecipes,...membershipRecipes,...laterRecipes,...ownRecipes}
 const open=(name:string,graph:Graph)=>edit({id:requestId(),version:null,name,graph})
 return <><Row><Tap label="New automation" tone="primary" press={()=>open('',{trigger:{type:'inbound',keyword:''},steps:[]})}/></Row>
 <Muted>When a person replies, the bot stops in that conversation. Messages are simulated.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 <Card><Heading>Start from an example</Heading><Examples all={Object.keys(every).filter(k=>(on('visits')||!(k in visitRecipes)&&!(k in callRecipes))&&(on('visits')&&on('people')||!(k in appointmentRecipes))&&(on('payments')||!(k in paymentRecipes))&&(on('applications')||!(k in applicationRecipes))&&(on('memberships')||!(k in membershipRecipes))&&(mine.length>0||!(k in ownRecipes)))} mine={pack?[...pack.recipes,...anyRecipes,...Object.keys(laterRecipes),...on('orders')?Object.keys(shopRecipes):[],...on('visits')?Object.keys(care?appointmentRecipes:calls?{...callRecipes,...visitRecipes}:visitRecipes):[],...on('payments')?Object.keys(paymentRecipes):[],...on('applications')?Object.keys(applicationRecipes):[],...mine.length?Object.keys(ownRecipes):[]]:[]} press={label=>{const {name,graph}=every[label];open(name,graph.trigger.type==='own'?{...graph,trigger:{type:'own',section:mine[0]?.id}}:graph)}}/></Card>
 {!list.data.workflows.length&&<Empty icon="bot" title="No automations yet"/>}
 {list.data.workflows.map(w=><Card key={w.id}><Row between><Heading raw>{w.name}</Heading><Pill tone={w.enabled?'good':'warn'} label={w.enabled?'On':w.published?'Off':'Draft'}/></Row>
 {w.changed&&<Muted>You have changes that are not published yet.</Muted>}
 {Object.entries(w.counts).map(([k,n])=><Muted key={k}>{`${endings[k]??k}: ${n}`}</Muted>)}
 <Row>{w.mine&&<Tap label="Edit" hint={'Edit '+w.name} disabled={busy} press={()=>edit({id:w.id,version:w.version,name:w.name,graph:w.draft})}/>}
 <Tap label="Copy" hint={'Copy '+w.name} disabled={busy} press={()=>open(copyName(w.name),w.draft)}/>
 {(!w.published||w.changed)&&<Tap tone="primary" label={w.published?'Publish changes':'Publish and turn on'} hint={'Publish '+w.name} disabled={busy} press={()=>void send('publish_workflow',{workflow:w.id,expected:w.version})}/>}
 {!!w.published&&<Tap label={w.enabled?'Turn off':'Turn on'} hint={(w.enabled?'Turn off ':'Turn on ')+w.name} disabled={busy} press={()=>void send('switch_workflow',{workflow:w.id,expected:w.version,active:!w.enabled})}/>}
 {!!w.recent.length&&<Tap tone="quiet" label={watching===w.id?'Hide activity':'Show activity'} hint={'Activity of '+w.name} press={()=>watch(watching===w.id?'':w.id)}/>}</Row>
 {watching===w.id&&w.recent.map(r=><View key={r.id} style={{gap:2}}><Body strong raw>{(r.lead_name??say('Unlinked conversation'))+' · '+say(endings[r.state]??r.state)+(r.reason?' · '+say(reasons[r.reason]??r.reason):'')}</Body>{r.log.map((l,i)=><Muted raw key={i}>{`${i+1}. ${sayEvent(l)}`}</Muted>)}</View>)}</Card>)}</>
}
const about=(s:Step,config:Config,templates:Template[],agents:Member[]|null)=>{
 const stage=(id:string)=>config.stages.find(x=>x.id===id)?.name??say('Choose a stage')
 switch(s.type){
   case 'message':case 'ask':return s.text||say('Write the message')
   case 'template':return templates.find(t=>t.id===s.template)?.name??say('Choose a template')
   case 'condition':return s.test==='hours'?fill('Open from * to *?',...s.value.split('-')):s.test==='field'?(f=>f?s.value?fill('* is *?',f.label,s.value==='true'&&f.kind==='checkbox'?say('Ticked').toLowerCase():s.value):fill('* is filled in?',f.label):say('Choose a field'))(config.fields.find(f=>f.id===s.field)):s.test==='stage'?fill('Stage is *?',stage(s.value)):fill('Has the tag *?',s.value||'…')
   case 'wait':return say(s.minutes%1440===0?`${s.minutes/1440} day${s.minutes===1440?'':'s'}`:s.minutes%60===0?`${s.minutes/60} hour${s.minutes===60?'':'s'}`:s.minutes+' minutes')
   case 'booking':return say(s.lang==='hi'?'In Hindi':'In English')
   case 'tag':return s.tag||say('Write the tag')
   case 'stage':return stage(s.stage)
   case 'task':return s.title||say('Write the follow-up')
   case 'assign':return s.agent==='least'?say('Whoever has the fewest open leads'):agents?.find(a=>a.member_id===s.agent)?.address??say('Choose an agent')
   default:return say('The bot stops here')
 }
}
type EditorProps={full:(on:boolean)=>void,scope:Place,start:Editing,config:Config,templates:Template[],forms:AdForm[],agents:Member[]|null,busy:boolean,problem:string,close:()=>void,save:(name:string,graph:Graph)=>Promise<void>,test:(graph:Graph,answers:string[],sample:Record<string,string>)=>Promise<z.infer<typeof trial>|null>}
function Editor({full,scope,start,config,templates,forms,agents,busy,problem,close,save,test}:EditorProps){
 const [name,rename]=useState(start.name),[graph,set]=useState(start.graph),[answers,reply]=useState<string[]>([]),[result,show]=useState<z.infer<typeof trial>|null>(null)
 useUnsaved(name!==start.name||graph!==start.graph)
 const [listed,list]=useState(false),[picked,pick]=useState('start'),[past,keep]=useState<Graph[]>([])
 const wide=useWide(),drawing=drawable&&wide&&!listed
 // Before painting, so the page never shows squeezed beside the menu first.
 useLayoutEffect(()=>{full(drawing);return ()=>full(false)},[drawing,full])
 const [fits,fit]=useState<Record<string,boolean>>({})
 // Only owners give leads to agents, by hand or by automation.
 const {own,on}=useLayout(),{steps,trigger}=graph,issues=problems(graph,templates),seen=reached(steps)
 const types=(Object.keys(stepNames) as Step['type'][]).filter(t=>(t!=='assign'||!!agents)&&(t!=='booking'||on('visits')&&on('people')||steps.some(s=>s.type==='booking')))
 const change=(next:Graph)=>{keep([...past.slice(-49),graph]);set(next);show(null);reply([])}
 // Moving a box changes nothing about the path, so a test result stays on screen.
 const draw=(next:Graph)=>{if(next===graph)return;keep([...past.slice(-49),graph]);set(next);if(JSON.stringify(next.steps.map(({x:_,y:__,...s})=>s))!==JSON.stringify(steps.map(({x:_,y:__,...s})=>s))){show(null);reply([])}}
 const undo=()=>{const last=past.at(-1);if(last){set(last);keep(past.slice(0,-1));show(null);reply([])}}
 const put=(i:number,s:Step)=>change(drawing?redraw(graph,s):{...graph,steps:steps.map((old,n)=>n===i?s:old)})
 const swap=(i:number,j:number)=>{const next=[...steps];[next[i],next[j]]=[next[j],next[i]];change({...graph,steps:next})}
 // Each check on a lead field can be tried both ways.
 const checks=steps.flatMap(s=>s.type==='condition'&&s.test==='field'&&s.field?[{key:s.field+':'+s.value,field:s.field,value:s.value}]:[]).filter((c,i,all)=>all.findIndex(x=>x.field===c.field)===i)
 const run=async(said:string[])=>{const r=await test(graph,said,Object.fromEntries(checks.filter(c=>fits[c.key]!==false).map(c=>[c.field!,c.value||'Example'])));if(r){reply(said);show(r)}}
 const asked=result?.end==='asking'?steps[(result.trace.at(-1)?.step??1)-1]:undefined
 const starts=trigger.type==='schedule'?trigger.days?.length===7?fill('Every day at *',hourName(trigger.hour??0)):fill('Every * at *',trigger.days?.map(d=>say(weekdays[d-1])).join(', ')||'…',hourName(trigger.hour??0)):trigger.type==='created'?say('A lead is added'):trigger.type==='due'?say('A follow-up is due'):trigger.type==='form'?(name=>name?fill('The form “*” is filled in',name):say('An ad form is filled in'))(forms.find(f=>f.id===trigger.form)?.name):trigger.type==='cart'?say('A cart was left'):trigger.type==='order'?say('An order changes'):trigger.type==='visit'?say(trigger.meeting==='call'?'A phone call changes':'A visit changes'):trigger.type==='payment'?say('A payment is due or made'):trigger.type==='membership'?fill('Membership: *',say(passEvents.find(e=>e[0]===trigger.status)?.[1]??'…')):trigger.type==='later'?trigger.status==='stock'?say('Back in stock'):trigger.status==='date'?fill('Every year: *',config.fields.find(f=>f.id===trigger.field)?.label??'…'):fill('* · days: *',say(laterStarts.find(s=>s[0]===trigger.status)?.[1]??'…'),String(trigger.wait??'…')):trigger.type==='application'?fill('Application: *',(e=>e?sayAs(e[1],e[2]):'…')(applicationEvents.find(e=>e[0]===trigger.status))):trigger.type==='own'?(s=>{const step=s?.steps.find(x=>x.id===trigger.status)?.name;return s?step?fill('* reaches *',s.name,step):fill('Something changes in *',s.name):say('An entry reaches a step')})(own.find(s=>s.id===trigger.section)):trigger.type==='tag'?fill('The tag “*” is added',trigger.tag||'…'):trigger.type==='stage'?(name=>name?fill('A lead reaches *',name):say('A lead reaches a stage'))(config.stages.find(s=>s.id===trigger.stage)?.name):trigger.keyword?.trim()?fill('A customer writes “*”',trigger.keyword.trim()):say('A customer writes')
 const title=<Field label="Automation name" maxLength={80} editable={!busy} value={name} onChangeText={rename}/>
 const notes=issues.slice(0,5).map(p=><Muted key={p}>{p.split(': ').map(x=>say(x)).join(': ')}</Muted>)
 const trying=<Card><Heading>Try it</Heading><Muted>This shows the path with a sample customer. Nothing is sent or saved.</Muted>
 {checks.map(c=>{const f=config.fields.find(x=>x.id===c.field),field_=f?.label??say('Field'),name=c.value?fill('* is *',field_,c.value==='true'&&f?.kind==='checkbox'?say('Ticked').toLowerCase():c.value):fill('* is filled in',field_);return <Row key={c.key}><Muted raw>{name}</Muted>{([['Yes',true],['No',false]] as const).map(([label,on])=><Tap key={label} label={label} hint={fill('Try with *: *',name,say(label))} selected={(fits[c.key]!==false)===on} disabled={busy} press={()=>{fit({...fits,[c.key]:on});show(null);reply([])}}/>)}</Row>})}
 <Row><Tap label={result?'Start over':'Run test'} disabled={busy||!!issues.length} press={()=>void run([])}/></Row>
 {result?.trace.map((t,i)=><Body raw key={i}>{t.type==='answer'?fill('Customer: *',t.text??''):t.type==='retry'?say('Asks again'):`${t.step}. ${say(stepNames[t.type as Step['type']]??t.type)}${t.text?': '+t.text:''}`}</Body>)}
 {result&&<Pill label={endings[result.end]??result.end}/>}
 {asked?.type==='ask'&&<Row>{asked.options.map(o=><Tap raw key={o.label} label={o.label} hint={'Test answer '+o.label} disabled={busy} press={()=>void run([...answers,o.label])}/>)}<Tap tone="quiet" label="Something else" disabled={busy} press={()=>void run([...answers,'?'])}/></Row>}</Card>
 const saving=<Tap tone="primary" label="Save automation" disabled={busy||!name.trim()||!!issues.length} press={()=>void save(name.trim(),graph)}/>
 const form=(i:number)=><StepForm scope={scope} steps={steps} i={i} config={config} templates={templates} agents={agents??[]} busy={busy} drawn={drawing} start={startOf(trigger)} section={trigger.section} put={s=>put(i,s)}/>
 useBar({title:start.version===null?'New automation':'Edit automation',back:close,backLabel:'Back to Automations',locked:busy,
   actions:drawing?<><Tap tone="quiet" label="Undo" disabled={busy||!past.length} press={undo}/><Tap tone="quiet" label="Tidy up" disabled={busy||!steps.length} press={()=>draw(tidy(graph))}/><Tap tone="quiet" label="Show as list" press={()=>list(true)}/>{saving}</>:drawable&&wide?<Tap tone="quiet" label="Drag and drop" press={()=>list(false)}/>:null})
 if(drawing){
   const drawn=placed(graph)?graph:tidy(graph),i=steps.findIndex(s=>s.id===picked)
   return <>
   {!!problem&&<Told>{problem}</Told>}
   <View style={{flexDirection:'row',gap:16,alignItems:'flex-start'}}><FlowCanvas graph={drawn} set={draw} picked={picked} pick={pick} about={s=>about(s,config,templates,agents)} starts={starts} types={types} busy={busy} visited={new Set((result?.trace??[]).map(t=>steps[t.step-1]?.id).filter(Boolean))}/>
   <View style={{width:320,gap:14}}>{i<0?<Card><Heading>Start</Heading>{title}<TriggerForm graph={graph} config={config} forms={forms} busy={busy} change={change}/></Card>:
     <Card key={picked}><Row between><Heading>{`Step ${i+1} · ${stepNames[steps[i].type]}`}</Heading><Tap tone="danger" label="Remove" hint={`Remove step ${i+1}`} disabled={busy} press={()=>{draw(remove(graph,picked));pick('start')}}/></Row>{!seen.has(picked)&&<Notice tone="warn">Nothing leads to this step yet. Drag from the dot of another step to this one.</Notice>}{form(i)}</Card>}
   {notes}{trying}</View></View></>
 }
 return <>
 {!!problem&&<Told>{problem}</Told>}
 <Card>{title}<TriggerForm graph={graph} config={config} forms={forms} busy={busy} change={change}/></Card>
 {steps.map((s,i)=><Card key={s.id}><Row between><Heading>{`Step ${i+1} · ${stepNames[s.type]}`}</Heading><View style={{flexDirection:'row'}}><IconTap icon="up" label={`Move step ${i+1} up`} tint={color.muted} disabled={busy||!i} press={()=>swap(i,i-1)}/><IconTap icon="down" label={`Move step ${i+1} down`} tint={color.muted} disabled={busy||i===steps.length-1} press={()=>swap(i,i+1)}/><IconTap icon="bin" label={`Remove step ${i+1}`} tint={color.muted} disabled={busy} press={()=>change(remove(graph,s.id))}/></View></Row>
 {!seen.has(s.id)&&<Muted>Nothing leads to this step, so it never runs.</Muted>}{form(i)}</Card>)}
 {steps.length<30&&<Card><Heading>Add a step</Heading><Row>{types.map(t=><Tap key={t} label={stepNames[t]} hint={'Add step '+say(stepNames[t])} disabled={busy} press={()=>change({...graph,steps:[...steps,fresh(t,stepId(steps))]})}/>)}</Row></Card>}
 {notes}{trying}{saving}</>
}
