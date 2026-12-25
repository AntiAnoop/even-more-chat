import React,{useState,useRef} from 'react'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import {requestId} from './crm'
import {View} from 'react-native'
import Examples from './Examples'
import {useLayout} from './layout'
import {badBraces,goodLink,languages,placeholders,starters,templates,words,type Button,type Template} from './marketing'
import {FooterField,Framed,HeaderChoice,badHeader,line} from './TemplateHeader'
import {useBar,Told} from './Shell'
import {Body,Card,Choice,Empty,Field,Heading,Muted,Notice,Pill,Row,Tap,color} from './ui'
import {fill,say} from './say'
import {useUnsaved} from './leave'

type Draft=Pick<Template,'name'|'language'|'category'|'body'|'samples'|'buttons'|'header'|'footer'>
const blank:Draft={name:'',language:'en',category:'marketing',body:'',samples:{},buttons:[],header:{type:'none'},footer:''}
const status={draft:['Draft','warn'],pending:['Waiting for review','warn'],approved:['Approved (simulated)','good'],rejected:['Rejected','bad']} as const
export default function Templates({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [editing,edit]=useState<{id:string,version:number|null,draft:Draft}|null>(null),{pack,on,own}=useLayout()
 const list=useLoad(async()=>templates.parse((await client.rpc('list_templates',{workspace}).throwOnError()).data),workspace)
 const send=async(fn:string,args:Record<string,unknown>)=>{
   const done=await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()})
   list.reload();return done
 }
 const open=(draft:Draft)=>edit({id:requestId(),version:null,draft})
 useBar(editing?{}:{refresh:list.reload,refreshLabel:'Refresh Templates'})
 if(editing)return <Editor scope={{client,workspace,denied}} key={editing.id} fresh={editing.version===null} start={editing.draft} busy={busy} problem={problem} close={()=>edit(null)} save={async d=>{
   if(await send('save_template',{template:editing.id,expected:editing.version,template_name:d.name,lang:d.language,kind:d.category,message:d.body,examples:d.samples,choices:d.buttons,top:d.header,bottom:d.footer}))edit(null)
 }}/>
 return <><Row><Tap label="New template" tone="primary" press={()=>open(blank)}/></Row>
 <Muted>Review is simulated here. Real templates need approval from Meta.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {list.failed?<Notice>Could not load templates. Refresh to check your access.</Notice>:!list.data?<Muted>Loading…</Muted>:<>
 <Card><Heading>Start from an example</Heading><Examples all={Object.keys(starters)} mine={pack?[...pack.templates,...on('orders')?['Cart reminder','Order update']:[],...on('visits')?['Site visit reminder','Site visit confirmed']:[],...own.some(s=>s.shown)?['Step update']:[]]:[]} press={label=>open({...blank,...starters[label]})}/></Card>
 {!list.data.length&&<Empty icon="templates" title="No templates yet" help="Write one or start from an example."/>}
 {list.data.map(t=><Card key={t.id}><Row between><Heading raw>{t.name}</Heading><Pill tone={status[t.state][1]} label={status[t.state][0]}/></Row>
 <Muted>{(t.category==='marketing'?'Marketing':'Utility')+' · '+(languages.find(l=>l[0]===t.language)?.[1]??t.language)}</Muted><Framed client={client} workspace={workspace} of={t} ask={t.name}><Body raw>{t.body}</Body></Framed><Buttons list={t.buttons}/>{!!t.reason&&<Notice>{t.reason}</Notice>}
 <Row>{t.state==='draft'&&<><Tap tone="primary" label="Submit for review" hint={'Submit '+t.name} disabled={busy||t.variables.some(v=>!t.samples[v]?.trim())} press={()=>void send('submit_template',{template:t.id,expected:t.version})}/><Tap label="Edit" hint={'Edit '+t.name} disabled={busy} press={()=>edit({id:t.id,version:t.version,draft:t})}/></>}
 {t.state!=='draft'&&<Tap label="Copy as new draft" hint={'Copy '+t.name} disabled={busy} press={()=>open(t)}/>}</Row></Card>)}</>}</>
}
export function Buttons({list}:{list:Button[]}){
 return <>{list.map(b=><View key={b.text} style={{borderWidth:1,borderColor:color.line,borderRadius:10,padding:10,alignItems:'center'}}><Body strong raw>{b.text}</Body>{b.type==='link'&&<Muted raw>{b.url}</Muted>}</View>)}</>
}
function Editor({scope,fresh,start,busy,problem,close,save}:{scope:Pick<Scope,'client'|'workspace'|'denied'>,fresh:boolean,start:Draft,busy:boolean,problem:string,close:()=>void,save:(draft:Draft)=>Promise<void>}){
 const [d,set]=useState<Draft>({name:start.name,language:start.language,category:start.category,body:start.body,samples:start.samples,buttons:start.buttons,header:start.header,footer:start.footer})
 const first=useRef(JSON.stringify(d)).current;useUnsaved(JSON.stringify(d)!==first)
 const names=placeholders(d.body),bad=badBraces(d.body)
 const labels=d.buttons.map(b=>b.text.trim().toLowerCase())
 const badButtons=d.buttons.some(b=>!b.text.trim()||/[{}]/.test(b.text)||(b.type==='link'&&!goodLink(b.url.trim())))||new Set(labels).size<labels.length
 const change=(i:number,next:Button)=>set({...d,buttons:d.buttons.map((b,n)=>n===i?next:b)})
 const example=names.reduce((text,n)=>text.split(`{{${n}}}`).join(d.samples[n]?.trim()||`[${words(n)}]`),d.body)
 useBar({title:fresh?'New template':'Edit template',back:close,backLabel:'Back to Templates',locked:busy})
 return <>
 {!!problem&&<Told>{problem}</Told>}
 <Card><Field label="Template name" placeholder="fee_reminder" autoCapitalize="none" maxLength={60} editable={!busy} value={d.name} onChangeText={v=>set({...d,name:v.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_/,'')})}/>
 <Body strong>Type</Body><Row>{(['marketing','utility'] as const).map(c=><Tap key={c} label={c==='marketing'?'Marketing':'Utility'} selected={d.category===c} disabled={busy} press={()=>set({...d,category:c})}/>)}</Row>
 <Muted>Offers and promotions are always marketing. Utility is only for things the customer already asked for or booked.</Muted>
 <Choice label="Language" value={d.language} options={languages.map(([id,name])=>[id,say(name)] as [string,string])} disabled={busy} pick={id=>set({...d,language:id})}/>
 <HeaderChoice {...scope} header={d.header} busy={busy} change={header=>set(now=>({...now,header}))}/>
 <Field label="Message" placeholder="Hello {{name}}, ..." multiline maxLength={1024} editable={!busy} value={d.body} onChangeText={body=>set({...d,body})} style={{minHeight:120,textAlignVertical:'top'}}/>
 <Muted>{'Put changing words in double braces, for example {{name}} or {{course}}.'}</Muted>
 {bad&&<Notice>Use only small letters and underscores inside the double braces.</Notice>}
 {names.map(n=><Field key={n} label={fill('Example for *',words(n))} maxLength={100} editable={!busy} value={d.samples[n]??''} onChangeText={v=>set({...d,samples:{...d.samples,[n]:v}})}/>)}
 <FooterField value={d.footer} busy={busy} change={footer=>set({...d,footer})}/>
 <Body strong>Buttons (optional, up to 3)</Body>
 {d.buttons.map((b,i)=><View key={i} style={{gap:8}}><Field label={b.type==='link'?`Button ${i+1}: link text`:`Button ${i+1}: quick reply`} maxLength={25} editable={!busy} value={b.text} onChangeText={text=>change(i,{...b,text})}/>
 {b.type==='link'&&<Field label="Website address" placeholder="https://example.com/courses" autoCapitalize="none" autoCorrect={false} maxLength={2000} editable={!busy} value={b.url} onChangeText={url=>change(i,{...b,url})}/>}
 <Row><Tap label="Remove button" hint={`Remove button ${i+1}`} tone="quiet" disabled={busy} press={()=>set({...d,buttons:d.buttons.filter((_,n)=>n!==i)})}/></Row></View>)}
 {d.buttons.length<3&&<Row><Tap label="Add quick reply" disabled={busy} press={()=>set({...d,buttons:[...d.buttons,{type:'reply',text:''}]})}/>{!d.buttons.some(b=>b.type==='link')&&<Tap label="Add website link" disabled={busy} press={()=>set({...d,buttons:[...d.buttons,{type:'link',text:'',url:''}]})}/>}</Row>}
 {badButtons&&<Muted>Give every button different text. Website addresses must start with https://.</Muted>}
 {!!d.body.trim()&&<><Body strong>Example message</Body><Card><Framed {...scope} of={d}><Body>{example}</Body></Framed><Buttons list={d.buttons.filter(b=>b.text.trim())}/></Card></>}
 <Tap tone="primary" label="Save draft" disabled={busy||!d.name||!d.body.trim()||bad||badButtons||badHeader(d.header)||/[{}]/.test(d.footer)||names.length>10} press={()=>void save({...d,body:d.body.trim(),samples:Object.fromEntries(names.map(n=>[n,(d.samples[n]??'').trim()])),buttons:d.buttons.map(b=>b.type==='link'?{...b,text:b.text.trim(),url:b.url.trim()}:{...b,text:b.text.trim()}),header:d.header.type==='text'?{type:'text',text:line(d.header.text)}:d.header,footer:line(d.footer)})}/></Card></>
}
