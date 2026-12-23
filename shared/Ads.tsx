import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Scope} from './Leads'
import {staff,type Member} from './Team'
import {loadConfig,requestId,type Config} from './crm'
import {useAction,useLoad} from './data'
import {useBar,Told} from './Shell'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,when} from './ui'
import {fill,say} from './say'
import {useUnsaved} from './leave'

const overview=z.object({
 forms:z.array(z.object({id:z.uuid(),name:z.string(),assignee:z.uuid().nullable(),enabled:z.boolean(),version:z.number(),leads:z.number(),answers:z.record(z.string(),z.string()).default({})})),
 campaigns:z.array(z.object({name:z.string(),leads:z.number(),won:z.number()})),
 recent:z.array(z.object({id:z.string(),form:z.string(),lead:z.string().nullable(),campaign:z.string().nullable(),state:z.enum(['created','matched','refused']),reason:z.enum(['form_off','invalid_details','agent_unavailable','answers_skipped']).nullable(),at:z.string()}))
})
type Form=z.infer<typeof overview>['forms'][number]
const states:Record<string,[string,'good'|'warn'|'bad']>={created:['New lead','good'],matched:['Already a lead','warn'],refused:['Not added','bad']}
const reasons={form_off:'The form was turned off.',invalid_details:'The name or phone number was not valid.',agent_unavailable:'The chosen agent is no longer active, so nobody was assigned.',answers_skipped:'An answer did not fit its field, so it was left out.'}
export default function Ads({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState<Form|'new'|null>(null)
 const request=useRef(requestId())
 const page=useLoad(async()=>{
   const [ads,team,config]=await Promise.all([client.rpc('ad_overview',{workspace}).throwOnError(),client.rpc('member_scopes',{workspace}).throwOnError(),loadConfig(client,workspace)])
   return {...overview.parse(ads.data),fields:config.fields,agents:staff.parse(team.data).filter(m=>m.member_role==='agent')}
 },workspace)
 const save=async(form:Form|null,args:{label:string,agent:string|null,active:boolean,questions?:Record<string,string>})=>{
   if(await act(async()=>{await client.rpc('save_ad_form',{workspace,form:form?.id??request.current,expected:form?.version??null,...args}).throwOnError()})){edit(null);request.current=requestId()}
   page.reload()
 }
 const practise=async(form:string)=>{
   if(await act(async()=>{await client.rpc('practice_ad_lead',{workspace,form,request:request.current}).throwOnError()}))request.current=requestId()
   page.reload()
 }
 const chat=async()=>{
   if(await act(async()=>{await client.rpc('practice_ad_chat',{workspace,request:request.current}).throwOnError()}))request.current=requestId()
   page.reload()
 }
 useBar({refresh:page.reload,refreshLabel:'Refresh Meta ads'})
 const data=page.data,name=(id:string|null)=>id?data?.agents.find(a=>a.member_id===id)?.address??say('an agent who left'):''
 return <><Row><Tap tone="primary" label="Add a form" disabled={busy||!data} press={()=>edit('new')}/></Row>
 <Muted>People who fill in your Facebook or Instagram ad form become leads here, and so do people who start a WhatsApp chat from an ad. Practice mode: this is not connected to Meta yet.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {page.failed?<Notice>Could not load your ad forms. Refresh to check your access.</Notice>:!data?<Muted>Loading…</Muted>:<>
 {editing==='new'&&<FormCard fields={data.fields} agents={data.agents} busy={busy} close={()=>edit(null)} save={args=>save(null,args)}/>}
 {!data.forms.length&&!editing&&<Empty icon="ads" title="No ad forms yet" help="Add one to see how leads from ads arrive."/>}
 {data.forms.map(f=>editing!=='new'&&editing?.id===f.id?<FormCard key={f.id} form={f} fields={data.fields} agents={data.agents} busy={busy} close={()=>edit(null)} save={args=>save(f,args)}/>:
 <Card key={f.id}><Row between><Heading raw>{f.name}</Heading><Pill tone={f.enabled?'good':'warn'} label={f.enabled?'On':'Off'}/></Row>
 <Muted>{`${f.leads} ${f.leads===1?'reply':'replies'} · ${f.assignee?fill('New leads go to *',name(f.assignee)):'New leads go to nobody yet'}`}</Muted>
 <Row><Tap label="Send a practice lead" hint={'Send a practice lead to '+f.name} disabled={busy} press={()=>void practise(f.id)}/><Tap tone="quiet" label="Edit" hint={'Edit '+f.name} disabled={busy} press={()=>edit(f)}/>
 <Tap tone="quiet" label={f.enabled?'Turn off':'Turn on'} hint={(f.enabled?'Turn off ':'Turn on ')+f.name} disabled={busy} press={()=>void save(f,{label:f.name,agent:f.assignee,active:!f.enabled})}/></Row></Card>)}
 <Card><Heading>Chats from ads</Heading><Muted>Someone taps your ad and writes to you. The chat opens in Chats, and the person is added to Leads with nobody assigned.</Muted><Row><Tap label="Try a chat from an ad" disabled={busy} press={()=>void chat()}/></Row></Card>
 {!!data.campaigns.length&&<Card><Heading>Results by campaign</Heading>{data.campaigns.map((c,i)=><Row key={c.name+i} between><View style={{flex:1,minWidth:0}}><Body raw>{c.name}</Body></View><Muted>{`${c.leads} ${c.leads===1?'lead':'leads'} · ${c.won} won`}</Muted></Row>)}</Card>}
 {!!data.recent.length&&<Card><Heading>Latest from your ads</Heading>{data.recent.map(r=><View key={r.id} style={{gap:2}}><Row between><Body strong raw={!!r.lead}>{r.lead??(r.state==='refused'?'Not added':'Lead removed')}</Body><Pill tone={states[r.state][1]} label={states[r.state][0]}/></Row>
 <Muted raw>{[r.campaign,r.form==='WhatsApp chat'?say(r.form):r.form,when(r.at)].filter(Boolean).join(' · ')}</Muted>{r.reason&&<Muted>{reasons[r.reason]}</Muted>}</View>)}</Card>}
 <Muted>Filling in a form or starting a chat is not permission for marketing messages. Record that on the lead when you have it.</Muted></>}</>
}
function FormCard({form,fields,agents,busy,close,save}:{form?:Form,fields:Config['fields'],agents:Member[],busy:boolean,close:()=>void,save:(args:{label:string,agent:string|null,active:boolean,questions:Record<string,string>})=>Promise<void>}){
 const [label,name]=useState(form?.name??''),[agent,pick]=useState<string|null>(form?.assignee??null),[asked,match]=useState<Record<string,string>>(form?.answers??{})
 useUnsaved(label!==(form?.name??'')||agent!==(form?.assignee??null)||JSON.stringify(asked)!==JSON.stringify(form?.answers??{}))
 const questions=Object.fromEntries(fields.map(f=>[f.id,(asked[f.id]??'').trim()]).filter(([,q])=>q))
 return <Card><Heading>{form?'Edit form':'New form'}</Heading><Field label="Form name" placeholder="Admissions enquiry" maxLength={80} editable={!busy} value={label} onChangeText={name}/>
 <Body strong>Give new leads to</Body><Row>{agents.map(a=><Tap raw key={a.member_id} label={a.address} hint={'Give leads to '+a.address} selected={agent===a.member_id} disabled={busy} press={()=>pick(a.member_id)}/>)}<Tap label="Nobody yet" selected={!agent} disabled={busy} press={()=>pick(null)}/></Row>
 {!!fields.length&&<><Body strong>Save other answers (optional)</Body><Muted>Type the question exactly as it is named in your Meta form.</Muted>{fields.map(f=><Field key={f.id} label={fill('Question for *',f.label)} autoCapitalize="none" maxLength={200} editable={!busy} value={asked[f.id]??''} onChangeText={q=>match({...asked,[f.id]:q})}/>)}</>}
 <Row><Tap tone="primary" label="Save form" disabled={busy||!label.trim()} press={()=>void save({label:label.trim(),agent,active:form?.enabled??true,questions})}/><Tap tone="quiet" label="Cancel" disabled={busy} press={close}/></Row></Card>
}
const origins=z.array(z.object({at:z.string(),form:z.string(),campaign:z.string().nullable(),adset:z.string().nullable(),ad:z.string().nullable()}))
// Shown on a lead only when it came from an ad.
export function CameFrom({client,workspace,lead}:{client:Scope['client'],workspace:string,lead:string}){
 const ads=useLoad(async()=>origins.parse((await client.rpc('lead_ads',{workspace,lead}).throwOnError()).data),workspace+lead)
 if(!ads.data?.length)return null
 return <Card><Heading>Came from an ad</Heading>{ads.data.map((a,i)=><View key={i} style={{gap:2}}><Body>{a.campaign??'Campaign not reported'}</Body><Muted>{[a.ad,a.adset].filter(Boolean).join(' · ')}</Muted><Muted>{`${a.form} · ${when(a.at)}`}</Muted></View>)}</Card>
}
