import React,{useState} from 'react'
import {View} from 'react-native'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {dueIn,leadCount,loadConfig,requestId,type Config} from './crm'
import {Buttons} from './Templates'
import {campaigns,preview as previewShape,templates,whyNot,words,type Button,type Campaign,type Preview,type Rule,type Template} from './marketing'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,Title} from './ui'

const status={draft:['Draft','warn'],scheduled:['Scheduled','warn'],running:['Sending','good'],paused:['Paused','warn'],completed:['Finished','good'],cancelled:['Cancelled','bad']} as const
const results:[string,string][]=[['pending','Waiting'],['sending','Sending'],['sent','Accepted by simulator'],['rejected','Rejected'],['unknown','Not confirmed, will not be repeated'],['skipped','Skipped'],['cancelled','Cancelled before sending']]
export default function Campaigns({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [open,show]=useState<{id:string,saved:boolean}|null>(null)
 const list=useLoad(async()=>{
   const [c,t,config]=await Promise.all([client.rpc('list_campaigns',{workspace}).throwOnError(),client.rpc('list_templates',{workspace}).throwOnError(),loadConfig(client,workspace)])
   return {campaigns:campaigns.parse(c.data),templates:templates.parse(t.data).filter(x=>x.state==='approved'),config}
 },workspace)
 const send=async(fn:string,args:Record<string,unknown>)=>{
   const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()})
   list.reload();return done
 }
 const check=async(id:string)=>{
   let result:Preview|null=null
   await act(async()=>{result=previewShape.parse((await client.rpc('preview_campaign',{workspace,campaign:id}).throwOnError()).data)})
   return result as Preview|null
 }
 if(list.failed)return <><Title>Campaigns</Title><Notice>Could not load campaigns. Refresh to check your access.</Notice><Tap label="Try again" press={list.reload}/></>
 if(!list.data)return <><Title>Campaigns</Title><Muted>Loading…</Muted></>
 const data=list.data,item=data.campaigns.find(c=>c.id===open?.id)
 if(open&&(!item||item.state==='draft'))return <>
 <Row><Tap label="Back to Campaigns" disabled={busy} press={()=>show(null)}/></Row><Title>{item?item.name:'New campaign'}</Title>
 {!!problem&&<Notice>{problem}</Notice>}
 {item&&open.saved?<Review buttons={data.templates.find(t=>t.id===item.template_id)?.buttons??[]} key={item.version} item={item} busy={busy} check={check} edit={()=>show({...open,saved:false})} send={send}/>:
 <Setup key={open.id+(item?.version??'')} item={item} templates={data.templates} config={data.config} busy={busy} save={async args=>{if(await send('save_campaign',{campaign:open.id,expected:item?.version??null,...args}))show({...open,saved:true})}}/>}</>
 return <><Row between><Title>Campaigns</Title><Row><Tap label="Refresh" hint="Refresh Campaigns" tone="quiet" press={list.reload}/><Tap label="New campaign" tone="primary" disabled={!data.templates.length} press={()=>show({id:requestId(),saved:false})}/></Row></Row>
 <Muted>Only leads with recorded marketing permission receive a message. Sending is simulated.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {!data.templates.length&&<Notice tone="warn">You need an approved template first. Create one in Templates.</Notice>}
 {!data.campaigns.length&&<Empty title="No campaigns yet"/>}
 {data.campaigns.map(c=><Card key={c.id}><Row between><Heading>{c.name}</Heading><Pill tone={status[c.state][1]} label={status[c.state][0]}/></Row>
 <Muted>{'Template '+c.template_name+(c.scheduled_at?' · '+new Date(c.scheduled_at).toLocaleString([],{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):'')}</Muted>
 {results.filter(([k])=>c.counts[k]).map(([k,label])=><Body key={k}>{`${label}: ${c.counts[k]}`}</Body>)}
 {Object.entries(c.skipped).map(([k,n])=><Muted key={k}>{`${whyNot[k]??k}: ${n}`}</Muted>)}
 {!!c.counts.pending&&c.state==='running'&&<Muted>Waiting messages continue automatically. If the daily limit is reached, they continue the next day.</Muted>}
 <Row>{c.state==='draft'&&c.mine&&<Tap tone="primary" label="Continue" hint={'Continue '+c.name} disabled={busy} press={()=>show({id:c.id,saved:true})}/>}
 {(c.state==='scheduled'||c.state==='running')&&<Tap label="Pause" hint={'Pause '+c.name} disabled={busy} press={()=>void send('control_campaign',{campaign:c.id,expected:c.version,command:'pause'})}/>}
 {c.state==='paused'&&<Tap tone="primary" label="Resume" hint={'Resume '+c.name} disabled={busy} press={()=>void send('control_campaign',{campaign:c.id,expected:c.version,command:'resume'})}/>}
 {c.state!=='completed'&&c.state!=='cancelled'&&<Cancel name={c.name} busy={busy} press={()=>void send('control_campaign',{campaign:c.id,expected:c.version,command:'cancel'})}/>}</Row></Card>)}</>
}
function Cancel({name,busy,press}:{name:string,busy:boolean,press:()=>void}){
 const [sure,ask]=useState(false)
 return sure?<><Tap tone="danger" label="Yes, cancel it" hint={'Confirm cancelling '+name} disabled={busy} press={press}/><Tap label="Keep it" press={()=>ask(false)}/></>:<Tap tone="danger" label="Cancel" hint={'Cancel '+name} disabled={busy} press={()=>ask(true)}/>
}
function Setup({item,templates,config,busy,save}:{item?:Campaign,templates:Template[],config:Config,busy:boolean,save:(args:Record<string,unknown>)=>Promise<void>}){
 const [name,edit]=useState(item?.name??''),[template,pick]=useState(item?.template_id??''),[stage,filter]=useState(item?.stage_id??''),[tag,label]=useState(item?.tag??'')
 const [rules,set]=useState<Record<string,Rule>>(item?.mapping??{})
 const chosen=templates.find(t=>t.id===template)
 const rule=(v:string):Rule=>rules[v]??(v==='name'?{from:'name'}:{from:'text',text:''})
 const ready=!!chosen&&chosen.variables.every(v=>{const r=rule(v);return r.from!=='text'||!!r.text.trim()})
 return <Card><Field label="Campaign name" maxLength={80} editable={!busy} value={name} onChangeText={edit}/>
 <Body strong>Template</Body><Row>{templates.map(t=><Tap key={t.id} label={t.name} hint={'Use template '+t.name} selected={template===t.id} disabled={busy} press={()=>pick(t.id)}/>)}</Row>
 {chosen&&<Card><Body>{chosen.body}</Body><Buttons list={chosen.buttons}/></Card>}
 {chosen?.variables.map(v=>{const r=rule(v),put=(next:Rule)=>set({...rules,[v]:next});return <View key={v} style={{gap:6}}><Body strong>{'Fill '+words(v)+' with'}</Body>
 <Row><Tap label="Lead name" hint={words(v)+' from lead name'} selected={r.from==='name'} disabled={busy} press={()=>put({from:'name'})}/>
 {config.fields.map(f=><Tap key={f.id} label={f.label} hint={words(v)+' from '+f.label} selected={r.from==='field'&&r.field===f.id} disabled={busy} press={()=>put({from:'field',field:f.id})}/>)}
 <Tap label="Same text for all" hint={words(v)+' same for all'} selected={r.from==='text'} disabled={busy} press={()=>put({from:'text',text:''})}/></Row>
 {r.from==='text'&&<Field label={'Text for '+words(v)} maxLength={200} editable={!busy} value={r.text} onChangeText={text=>put({from:'text',text})}/>}</View>})}
 <Body strong>Who</Body><Row>{[{id:'',name:'Any stage'},...config.stages].map(s=><Tap key={s.id} label={s.name} hint={'Audience '+s.name} selected={stage===s.id} disabled={busy} press={()=>filter(s.id)}/>)}</Row>
 <Field label="Only leads with this tag (optional)" autoCapitalize="none" maxLength={30} editable={!busy} value={tag} onChangeText={label}/>
 <Tap tone="primary" label="Save and check audience" disabled={busy||!name.trim()||!ready} press={()=>void save({title:name.trim(),template,stage:stage||null,lead_tag:tag.trim()||null,variables:Object.fromEntries((chosen?.variables??[]).map(v=>[v,rule(v)]))})}/></Card>
}
function Review({item,buttons,busy,check,edit,send}:{item:Campaign,buttons:Button[],busy:boolean,check:(id:string)=>Promise<Preview|null>,edit:()=>void,send:(fn:string,args:Record<string,unknown>)=>Promise<boolean>}){
 const [days,pick]=useState(-1)
 const [round,again]=useState(0)
 const seen=useLoad(async()=>{const p=await check(item.id);if(!p)throw Error();return p},item.id+item.version+round)
 const p=seen.data
 return <><Row><Tap label="Change campaign" disabled={busy} press={edit}/><Tap label="Check again" tone="quiet" disabled={busy} press={()=>again(round+1)}/></Row>
 {seen.failed?<Notice>Could not check the audience. Try again.</Notice>:!p?<Muted>Checking audience…</Muted>:<>
 <Card><Heading>{leadCount(p.ready)+' will receive this'}</Heading>{Object.entries(p.excluded).map(([k,n])=><Muted key={k}>{`Not included · ${whyNot[k]??k}: ${n}`}</Muted>)}
 <Muted>{`${p.units} campaign messages left today. The CRM is free. Meta’s own price is not available in practice mode.`}</Muted>
 {p.ready>p.units&&<Notice tone="warn">This is more than today’s limit. The rest will continue on following days.</Notice>}
 {p.ready>200&&<Notice>A campaign can have up to 200 leads. Choose a stage or tag to make it smaller.</Notice>}</Card>
 {p.examples.map((e,i)=><Card key={i}><Muted>{'To '+e.name}</Muted><Body>{e.body}</Body><Buttons list={buttons}/></Card>)}
 <Card><Heading>When</Heading><Row>{([['Now',-1],['Tomorrow 10 am',1],['In 3 days',3],['Next week',7]] as const).map(([label,d])=><Tap key={label} label={label} hint={'Send '+label} selected={days===d} disabled={busy} press={()=>pick(d)}/>)}</Row>
 <Tap tone="primary" label={'Confirm for '+leadCount(p.ready)} disabled={busy||!p.ready||p.ready>200} press={()=>void send('confirm_campaign',{campaign:item.id,expected:p.version,seen:p.digest,start_at:days<0?null:dueIn(days).toISOString()}).then(done=>{if(!done)again(n=>n+1)})}/></Card></>}</>
}
