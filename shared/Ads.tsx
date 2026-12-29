import PracticeLink from './PracticeLink'
import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Scope} from './Leads'
import {staff,type Member} from './Team'
import {loadConfig,requestId,type Config} from './crm'
import {useAction,useLoad} from './data'
import {useBar,Told} from './Shell'
import {reasons as stops} from './automation'
import {rule,templates,type Rule,type Template} from './marketing'
import {Framed} from './TemplateHeader'
import {Buttons} from './Templates'
import Variables from './Variables'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,color,when} from './ui'
import {fill,say,sayEvent} from './say'
import {useUnsaved} from './leave'

const asking=z.object({question:z.string(),answers:z.array(z.string())})
const welcome=z.object({state:z.enum(['none','on','off','changed','unapproved','outdated']),other:z.string().nullable(),id:z.uuid().optional(),version:z.number().optional(),enabled:z.boolean().optional(),template:z.uuid().nullish(),template_name:z.string().nullish(),mapping:z.record(z.string(),rule).nullish()})
const outcome=z.object({run:z.enum(['none','ready','waiting','asking','done','handed_off','stopped']),reason:z.string().nullish(),message:z.string().nullish(),progress:z.string().nullish(),note:z.string().nullish(),automation:z.string().nullish()})
const overview=z.object({
 forms:z.array(z.object({id:z.uuid(),name:z.string(),assignee:z.uuid().nullable(),enabled:z.boolean(),version:z.number(),leads:z.number(),answers:z.record(z.string(),z.string()).default({}),permission:asking.nullish(),welcome:welcome.default({state:'none',other:null})})),
 campaigns:z.array(z.object({name:z.string(),leads:z.number(),won:z.number()})),
 recent:z.array(z.object({id:z.string(),form:z.string(),lead:z.string().nullable(),campaign:z.string().nullable(),state:z.enum(['created','matched','refused']),reason:z.enum(['form_off','invalid_details','agent_unavailable','answers_skipped']).nullable(),at:z.string(),permission:z.enum(['given','withdrawn','declined','unanswered','unclear','stopped','older','no_phone']).nullish(),welcome:outcome.nullish()}))
})
type Form=z.infer<typeof overview>['forms'][number]
const states:Record<string,[string,'good'|'warn'|'bad']>={created:['New lead','good'],matched:['Already a lead','warn'],refused:['Not added','bad']}
const reasons={form_off:'The form was turned off.',invalid_details:'The name or phone number was not valid.',agent_unavailable:'The chosen agent is no longer active, so nobody was assigned.',answers_skipped:'An answer did not fit its field, so it was left out.'}
const permissions={given:'Permission recorded',withdrawn:'Permission taken back',declined:'Did not say yes',unanswered:'Did not answer about permission',unclear:'Answer about permission not clear',stopped:'Sent STOP before',older:'A newer decision counts',no_phone:'No phone number'}
// Whether the welcome went out for one person, or why not.
const welcomed=(w:z.infer<typeof outcome>)=>{
 if(w.run==='none')return say('No welcome was on')
 const what=w.message==='sent'?say(w.progress==='failed'?'Welcome not delivered':'Welcome sent'):w.message==='unknown'?say('Welcome not confirmed'):w.message==='queued'||w.message==='sending'?say('Welcome is on its way'):
   w.reason?fill('No welcome: *',say(stops[w.reason]??'Stopped')):w.note?sayEvent(w.note):w.message==='cancelled'?say('Welcome was refused, so it was not sent'):w.run==='done'?say('No template was sent'):say('Welcome is on its way')
 return w.automation?fill('Automation “*” ran',w.automation)+' · '+what:what
}
type Said='yes'|'no'|'nothing'
export default function Ads({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState<Form|'new'|null>(null),[welcoming,greet]=useState('')
 const request=useRef(requestId())
 const page=useLoad(async()=>{
   const [ads,team,config]=await Promise.all([client.rpc('ad_overview',{workspace}).throwOnError(),client.rpc('member_scopes',{workspace}).throwOnError(),loadConfig(client,workspace)])
   return {...overview.parse(ads.data),fields:config.fields,agents:staff.parse(team.data).filter(m=>m.member_role==='agent')}
 },workspace)
 const save=async(form:Form|null,args:{label:string,agent:string|null,active:boolean,questions?:Record<string,string>,permission?:object})=>{
   if(await act(async()=>{await client.rpc('save_ad_form',{workspace,form:form?.id??request.current,expected:form?.version??null,...args}).throwOnError()})){edit(null);request.current=requestId()}
   page.reload()
 }
 const rehearse=async(form:string,request:string)=>{
   let result=''
   const ok=await act(async()=>{result=z.string().parse((await client.rpc('practice_ad_lead',{workspace,form,request,said:'nothing'}).throwOnError()).data)})
   page.reload()
   return ok?result:''
 }
 const practise=async(form:string,said?:Said)=>{
   if(await act(async()=>{await client.rpc('practice_ad_lead',{workspace,form,request:request.current,...said&&{said}}).throwOnError()}))request.current=requestId()
   page.reload()
 }
 const turn=async(w:Form['welcome'],active:boolean)=>{
   await act(async()=>{await client.rpc('switch_workflow',{workspace,workflow:w.id,expected:w.version,active}).throwOnError()})
   page.reload()
 }
 const chat=async()=>{
   if(await act(async()=>{await client.rpc('practice_ad_chat',{workspace,request:request.current}).throwOnError()}))request.current=requestId()
   page.reload()
 }
 useBar({refresh:page.reload,refreshLabel:'Refresh Meta ads'})
 const data=page.data,name=(id:string|null)=>id?data?.agents.find(a=>a.member_id===id)?.address??say('an agent who left'):''
 return <><Row><Tap tone="primary" label="Add a form" disabled={busy||!data} press={()=>{greet('');edit('new')}}/></Row>
 <Muted>People who fill in your Facebook or Instagram ad form become leads here, and so do people who start a WhatsApp chat from an ad. Practice mode: this is not connected to Meta yet.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {page.failed?<Notice>Could not load your ad forms. Refresh to check your access.</Notice>:!data?<Muted>Loading…</Muted>:<>
 {editing==='new'&&<FormCard fields={data.fields} agents={data.agents} busy={busy} close={()=>edit(null)} save={args=>save(null,args)}/>}
 {!data.forms.length&&!editing&&<Empty icon="ads" title="No ad forms yet" help="Add one to see how leads from ads arrive."/>}
 {data.forms.map(f=>editing!=='new'&&editing?.id===f.id?<FormCard key={f.id} form={f} fields={data.fields} agents={data.agents} busy={busy} close={()=>edit(null)} save={args=>save(f,args)}/>:
 welcoming===f.id?<WelcomeCard key={f.id} client={client} workspace={workspace} form={f} fields={data.fields} busy={busy} close={()=>greet('')}
   turnOn={async args=>{if(await act(async()=>{await client.rpc('start_ad_welcome',{workspace,form:f.id,expected:f.version,...args}).throwOnError()}))greet('');page.reload()}}/>:
 <Card key={f.id}><Row between><Heading raw>{f.name}</Heading><Pill tone={f.enabled?'good':'warn'} label={f.enabled?'On':'Off'}/></Row>
 <Muted>{`${f.leads} ${f.leads===1?'reply':'replies'} · ${f.assignee?fill('New leads go to *',name(f.assignee)):'New leads go to nobody yet'}`}</Muted>
 {f.permission&&<Muted raw>{fill('Asks for permission: “*”',f.permission.question)}</Muted>}
 <Welcome form={f} busy={busy} choose={()=>{edit(null);greet(f.id)}} turn={on=>void turn(f.welcome,on)}/>
 {f.permission&&<View style={{gap:6}}><Muted>Send a practice lead who</Muted><Row>{([['yes','Said yes'],['no','Said no'],['nothing','Did not answer']] as const).map(([said,label])=><Tap key={said} label={label} hint={`Practice lead for ${f.name}: ${say(label)}`} disabled={busy} press={()=>void practise(f.id,said)}/>)}</Row></View>}
 <Row>{!f.permission&&<Tap label="Send a practice lead" hint={'Send a practice lead to '+f.name} disabled={busy} press={()=>void practise(f.id)}/>}<Tap tone="quiet" label="Edit" hint={'Edit '+f.name} disabled={busy} press={()=>{greet('');edit(f)}}/>
 <Tap tone="quiet" label={f.enabled?'Turn off':'Turn on'} hint={(f.enabled?'Turn off ':'Turn on ')+f.name} disabled={busy} press={()=>void save(f,{label:f.name,agent:f.assignee,active:!f.enabled})}/></Row>{f.enabled&&<PracticeLink key={workspace+f.id} label="Simulate an ad lead" busy={busy} run={id=>rehearse(f.id,id)}/>}</Card>)}
 <Card><Heading>Chats from ads</Heading><Muted>Someone taps your ad and writes to you. The chat opens in Chats, and the person is added to Leads with nobody assigned.</Muted><Row><Tap label="Try a chat from an ad" disabled={busy} press={()=>void chat()}/></Row></Card>
 {!!data.campaigns.length&&<Card><Heading>Results by campaign</Heading>{data.campaigns.map((c,i)=><Row key={c.name+i} between><View style={{flex:1,minWidth:0}}><Body raw>{c.name}</Body></View><Muted>{`${c.leads} ${c.leads===1?'lead':'leads'} · ${c.won} won`}</Muted></Row>)}</Card>}
 {!!data.recent.length&&<Card><Heading>Latest from your ads</Heading>{data.recent.map(r=><View key={r.id} style={{gap:2}}><Row between><Body strong raw={!!r.lead}>{r.lead??(r.state==='refused'?'Not added':'Lead removed')}</Body><Pill tone={states[r.state][1]} label={states[r.state][0]}/></Row>
 <Muted raw>{[r.campaign,r.form==='WhatsApp chat'?say(r.form):r.form,when(r.at)].filter(Boolean).join(' · ')}</Muted>{r.reason&&<Muted>{reasons[r.reason]}</Muted>}
 {!!(r.permission||r.welcome)&&<Muted raw>{[r.permission?say(permissions[r.permission]):'',r.welcome?welcomed(r.welcome):''].filter(Boolean).join(' · ')}</Muted>}</View>)}</Card>}
 <Muted>Filling in a form or starting a chat is not permission for marketing messages. Record that on the lead when you have it.</Muted></>}</>
}
function FormCard({form,fields,agents,busy,close,save}:{form?:Form,fields:Config['fields'],agents:Member[],busy:boolean,close:()=>void,save:(args:{label:string,agent:string|null,active:boolean,questions:Record<string,string>,permission:object})=>Promise<void>}){
 const [label,name]=useState(form?.name??''),[agent,pick]=useState<string|null>(form?.assignee??null),[asked,match]=useState<Record<string,string>>(form?.answers??{})
 const [question,ask]=useState(form?.permission?.question??''),[yes,accept]=useState<string[]>(form?.permission?.answers??[''])
 const words=yes.map(a=>a.trim()).filter(Boolean),wanted=question.trim(),repeated=new Set(words.map(a=>a.toLowerCase())).size<words.length,ready=!wanted||!!words.length&&!repeated
 useUnsaved(question!==(form?.permission?.question??'')||JSON.stringify(yes)!==JSON.stringify(form?.permission?.answers??[''])||label!==(form?.name??'')||agent!==(form?.assignee??null)||JSON.stringify(asked)!==JSON.stringify(form?.answers??{}))
 const questions=Object.fromEntries(fields.map(f=>[f.id,(asked[f.id]??'').trim()]).filter(([,q])=>q))
 return <Card><Heading>{form?'Edit form':'New form'}</Heading><Field label="Form name" placeholder="Admissions enquiry" maxLength={80} editable={!busy} value={label} onChangeText={name}/>
 <Body strong>Give new leads to</Body><Row>{agents.map(a=><Tap raw key={a.member_id} label={a.address} hint={'Give leads to '+a.address} selected={agent===a.member_id} disabled={busy} press={()=>pick(a.member_id)}/>)}<Tap label="Nobody yet" selected={!agent} disabled={busy} press={()=>pick(null)}/></Row>
 {!!fields.length&&<><Body strong>Save other answers (optional)</Body><Muted>Type the question exactly as it is named in your Meta form.</Muted>{fields.map(f=><Field key={f.id} label={fill('Question for *',f.label)} autoCapitalize="none" maxLength={200} editable={!busy} value={asked[f.id]??''} onChangeText={q=>match({...asked,[f.id]:q})}/>)}</>}
 <Body strong>Ask for permission (optional)</Body><Muted>If your form asks whether people want offers on WhatsApp, a clear yes can be recorded for you. Type the question and the answers exactly as they are named in your Meta form.</Muted>
 <Field label="Question about permission" placeholder="May we send you offers on WhatsApp?" autoCapitalize="none" maxLength={200} editable={!busy} value={question} onChangeText={ask}/>
 {!!wanted&&<>{yes.map((a,i)=><Field key={i} label={`Answer ${i+1} that means yes`} placeholder={i?undefined:'Yes'} autoCapitalize="none" maxLength={60} editable={!busy} value={a} onChangeText={next=>accept(yes.map((x,n)=>n===i?next:x))}/>)}
 {yes.length<5&&<Row><Tap tone="quiet" label="Add another answer" disabled={busy} press={()=>accept([...yes,''])}/></Row>}
 {repeated?<Muted>Two of these answers are the same. Capital letters do not matter.</Muted>:!!words.length&&<Muted raw>{fill('If somebody answers *, permission for marketing messages is recorded with the question and the answer as proof. Without an answer nothing is recorded. Any other answer takes back permission given earlier. After a STOP nothing changes.',words.map(w=>'“'+w+'”').join(' '+say('or')+' '))}</Muted>}</>}
 <Row><Tap tone="primary" label="Save form" disabled={busy||!label.trim()||!ready} press={()=>void save({label:label.trim(),agent,active:form?.enabled??true,questions,permission:wanted?{question:wanted,answers:words}:{}})}/><Tap tone="quiet" label="Cancel" disabled={busy} press={close}/></Row></Card>
}
const troubles:Partial<Record<Form['welcome']['state'],string>>={changed:'You changed it in Automations. Edit it there, or choose a new one here.',unapproved:'Its template is no longer approved, so nothing is sent. Choose another one.',outdated:'Its template changed, so nothing is sent until you choose it again.'}
function Welcome({form:{name,welcome:w},busy,choose,turn}:{form:Form,busy:boolean,choose:()=>void,turn:(on:boolean)=>void}){
 if(w.state==='none')return <Row><Tap label="Send a welcome message" hint={'Send a welcome message for '+name} disabled={busy} press={choose}/></Row>
 const stuck=w.state==='unapproved'||w.state==='outdated'
 return <View style={{gap:8,borderTopWidth:1,borderBottomWidth:1,borderColor:color.line,paddingVertical:12}}><Row between><Body strong>Welcome message</Body><Pill tone={!w.enabled||stuck?'warn':'good'} label={!w.enabled?'Off':stuck?'Not sending':'On'}/></Row>
 {!!w.template_name&&<Muted raw>{fill('Template: *',w.template_name)}</Muted>}{!!troubles[w.state]&&<Muted>{troubles[w.state]}</Muted>}
 {w.enabled&&w.other&&<Notice tone="warn">{fill('Automation “*” starts for this form too and is older. Only the oldest one runs, so this welcome is not sent. Turn that one off in Automations.',w.other)}</Notice>}
 <Row><Tap tone="quiet" label={stuck?'Choose a template':'Change'} hint={'Change the welcome for '+name} disabled={busy} press={choose}/>{(w.enabled||!stuck)&&<Tap tone="quiet" label={w.enabled?'Turn off':'Turn on'} hint={(w.enabled?'Turn off the welcome for ':'Turn on the welcome for ')+name} disabled={busy} press={()=>turn(!w.enabled)}/>}</Row></View>
}
// Choose, fill in, look, turn on. It makes one ordinary automation.
function WelcomeCard({client,workspace,form,fields,busy,close,turnOn}:Pick<Scope,'client'|'workspace'>&{form:Form,fields:Config['fields'],busy:boolean,close:()=>void,turnOn:(args:{request:string,message_template:string,variables:Record<string,Rule>})=>Promise<void>}){
 const list=useLoad(async()=>templates.parse((await client.rpc('list_templates',{workspace}).throwOnError()).data).filter(t=>t.state==='approved'),workspace)
 const [picked,pick]=useState(form.welcome.template??''),[rules,put]=useState<Record<string,Rule>>(form.welcome.mapping??{})
 useUnsaved(picked!==(form.welcome.template??'')||JSON.stringify(rules)!==JSON.stringify(form.welcome.mapping??{}))
 // Trying again after a lost answer repeats the same request. Another choice is another request.
 const last=useRef({of:'',id:''})
 const chosen=list.data?.find(t=>t.id===picked),of=(t:Template,v:string):Rule=>rules[v]??(v==='name'?{from:'name'}:{from:'text',text:''})
 const mapping=chosen?Object.fromEntries(chosen.variables.map(v=>[v,of(chosen,v)])):{},ready=!!chosen&&Object.values(mapping).every(r=>r.from!=='text'||!!r.text.trim())
 const example=(v:string)=>{const r=mapping[v];return !r?'…':r.from==='name'?chosen?.samples[v]??'…':r.from==='text'?r.text.trim()||'…':r.from==='field'?'['+(fields.find(f=>f.id===r.field)?.label??'…')+']':'…'}
 const go=()=>{if(!chosen)return;const now=JSON.stringify([chosen.id,mapping]);if(last.current.of!==now)last.current={of:now,id:requestId()};void turnOn({request:last.current.id,message_template:chosen.id,variables:mapping})}
 return <Card><Heading raw>{fill('Welcome for *',form.name)}</Heading><Muted>Goes out by itself when somebody fills in this form and has given permission. Each person gets it at most once a day.</Muted>
 {!form.permission&&<Notice tone="warn">This form does not ask for permission yet. Until it does, the welcome reaches only people whose permission is recorded already.</Notice>}
 {!!form.welcome.other&&<Notice tone="warn">{fill('Automation “*” starts for this form too. Only the oldest one runs for each person, so turn that one off in Automations first.',form.welcome.other)}</Notice>}
 {list.failed?<><Notice>Could not load your templates.</Notice><Row><Tap label="Try again" press={list.reload}/></Row></>:!list.data?<Muted>Loading…</Muted>:!list.data.length?<Notice tone="warn">You need an approved template first. Open More, then Templates, write your welcome and submit it for review. Come back here when it is approved.</Notice>:<>
 <Body strong>Choose a template</Body><Row>{list.data.map(t=><Tap raw key={t.id} label={t.name} hint={'Welcome with template '+t.name} selected={t.id===picked} disabled={busy} press={()=>pick(t.id)}/>)}</Row>
 {chosen&&<><Variables names={chosen.variables} rule={v=>of(chosen,v)} put={(v,next)=>put({...rules,[v]:next})} fields={fields} busy={busy}/>
 <Body strong>This is what they get</Body><View style={{backgroundColor:color.soft,borderRadius:12,padding:12,gap:8}}><Framed client={client} workspace={workspace} of={chosen}><Body raw>{chosen.body.replace(/\{\{([a-z_]{1,30})\}\}/g,(_,v:string)=>example(v))}</Body></Framed><Buttons list={chosen.buttons}/></View>
 <Muted>It starts with the next person who fills in the form. You can change it any time here or in Automations.</Muted></>}</>}
 <Row><Tap tone="primary" label="Turn on this welcome" disabled={busy||!ready} press={go}/><Tap tone="quiet" label="Cancel" disabled={busy} press={close}/></Row></Card>
}
const origins=z.array(z.object({at:z.string(),form:z.string(),campaign:z.string().nullable(),adset:z.string().nullable(),ad:z.string().nullable()}))
// Shown on a lead only when it came from an ad.
export function CameFrom({client,workspace,lead}:{client:Scope['client'],workspace:string,lead:string}){
 const ads=useLoad(async()=>origins.parse((await client.rpc('lead_ads',{workspace,lead}).throwOnError()).data),workspace+lead)
 if(!ads.data?.length)return null
 return <Card><Heading>Came from an ad</Heading>{ads.data.map((a,i)=><View key={i} style={{gap:2}}><Body>{a.campaign??'Campaign not reported'}</Body><Muted>{[a.ad,a.adset].filter(Boolean).join(' · ')}</Muted><Muted>{`${a.form} · ${when(a.at)}`}</Muted></View>)}</Card>
}
