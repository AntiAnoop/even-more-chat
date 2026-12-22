import React,{useState,useRef} from 'react'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {requestId} from './crm'
import {badBraces,languages,placeholders,starters,templates,words,type Template} from './marketing'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,Title} from './ui'

type Draft=Pick<Template,'name'|'language'|'category'|'body'|'samples'>
const blank:Draft={name:'',language:'en',category:'marketing',body:'',samples:{}}
const status={draft:['Draft','warn'],pending:['Waiting for review','warn'],approved:['Approved (simulated)','good'],rejected:['Rejected','bad']} as const
export default function Templates({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState<{id:string,version:number|null,draft:Draft}|null>(null)
 const list=useLoad(async()=>templates.parse((await client.rpc('list_templates',{workspace}).throwOnError()).data),workspace)
 const send=async(fn:string,args:Record<string,unknown>)=>{
   const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()})
   list.reload();return done
 }
 const open=(draft:Draft)=>edit({id:requestId(),version:null,draft})
 if(editing)return <Editor key={editing.id} start={editing.draft} busy={busy} problem={problem} close={()=>edit(null)} save={async d=>{
   if(await send('save_template',{template:editing.id,expected:editing.version,template_name:d.name,lang:d.language,kind:d.category,message:d.body,examples:d.samples}))edit(null)
 }}/>
 return <><Row between><Title>Templates</Title><Row><Tap label="Refresh" hint="Refresh Templates" tone="quiet" press={list.reload}/><Tap label="New template" tone="primary" press={()=>open(blank)}/></Row></Row>
 <Muted>Review is simulated here. Real templates need approval from Meta.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 {list.failed?<Notice>Could not load templates. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:<>
 <Card><Heading>Start from an example</Heading><Row>{Object.entries(starters).map(([label,s])=><Tap key={label} label={label} hint={'Start from '+label} press={()=>open({...s,language:'en'})}/>)}</Row></Card>
 {!list.data.length&&<Empty title="No templates yet" help="Write one or start from an example."/>}
 {list.data.map(t=><Card key={t.id}><Row between><Heading>{t.name}</Heading><Pill tone={status[t.state][1]} label={status[t.state][0]}/></Row>
 <Muted>{t.category+' · '+(languages.find(l=>l[0]===t.language)?.[1]??t.language)}</Muted><Body>{t.body}</Body>{!!t.reason&&<Notice>{t.reason}</Notice>}
 <Row>{t.state==='draft'&&<><Tap tone="primary" label="Submit for review" hint={'Submit '+t.name} disabled={busy||t.variables.some(v=>!t.samples[v]?.trim())} press={()=>void send('submit_template',{template:t.id,expected:t.version})}/><Tap label="Edit" hint={'Edit '+t.name} disabled={busy} press={()=>edit({id:t.id,version:t.version,draft:t})}/></>}
 {t.state!=='draft'&&<Tap label="Copy as new draft" hint={'Copy '+t.name} disabled={busy} press={()=>open(t)}/>}</Row></Card>)}</>}</>
}
function Editor({start,busy,problem,close,save}:{start:Draft,busy:boolean,problem:string,close:()=>void,save:(draft:Draft)=>Promise<void>}){
 const [d,set]=useState<Draft>({name:start.name,language:start.language,category:start.category,body:start.body,samples:start.samples})
 const names=placeholders(d.body),bad=badBraces(d.body)
 const shown=useRef(start.name)
 const example=names.reduce((text,n)=>text.split(`{{${n}}}`).join(d.samples[n]?.trim()||`[${words(n)}]`),d.body)
 return <><Row><Tap label="Back to Templates" disabled={busy} press={close}/></Row><Title>{shown.current?'Edit template':'New template'}</Title>
 {!!problem&&<Notice>{problem}</Notice>}
 <Card><Field label="Template name" placeholder="fee_reminder" autoCapitalize="none" maxLength={60} editable={!busy} value={d.name} onChangeText={v=>set({...d,name:v.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_/,'')})}/>
 <Body strong>Type</Body><Row>{(['marketing','utility'] as const).map(c=><Tap key={c} label={c==='marketing'?'Marketing':'Utility'} selected={d.category===c} disabled={busy} press={()=>set({...d,category:c})}/>)}</Row>
 <Muted>Offers and promotions are always marketing. Utility is only for things the customer already asked for or booked.</Muted>
 <Body strong>Language</Body><Row>{languages.map(([id,label])=><Tap key={id} label={label} selected={d.language===id} disabled={busy} press={()=>set({...d,language:id})}/>)}</Row>
 <Field label="Message" placeholder="Hello {{name}}, ..." multiline maxLength={1024} editable={!busy} value={d.body} onChangeText={body=>set({...d,body})} style={{minHeight:120,textAlignVertical:'top'}}/>
 <Muted>{'Put changing words in double braces, for example {{name}} or {{course}}.'}</Muted>
 {bad&&<Notice>Use only small letters and underscores inside the double braces.</Notice>}
 {names.map(n=><Field key={n} label={'Example for '+words(n)} maxLength={100} editable={!busy} value={d.samples[n]??''} onChangeText={v=>set({...d,samples:{...d.samples,[n]:v}})}/>)}
 {!!d.body.trim()&&<><Body strong>Example message</Body><Card><Body>{example}</Body></Card></>}
 <Tap tone="primary" label="Save draft" disabled={busy||!d.name||!d.body.trim()||bad||names.length>10} press={()=>void save({...d,body:d.body.trim(),samples:Object.fromEntries(names.map(n=>[n,(d.samples[n]??'').trim()]))})}/></Card></>
}
