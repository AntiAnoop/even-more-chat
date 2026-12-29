import React,{useState} from 'react'
import {z} from 'zod'
import {useLoad,useAction,type Session} from './data'
import {View} from 'react-native'
import {loadConfig,type CustomField} from './crm'
import {Body,Card,Field,Heading,Muted,Notice,Row,Switch,Tap,color} from './ui'
import {Told} from './Shell'
import {fill} from './say'

const rule=z.object({field:z.string(),words:z.array(z.string()),people:z.array(z.string())})
export const giving=z.object({active:z.boolean(),rest:z.enum(['nobody','least']),rules:z.array(rule),version:z.number().nullable()})
type Giving=z.infer<typeof giving>
type Person={id:string,name:string}
export const wordsOf=(text:string)=>[...new Set(text.split(/[,\n]/).map(w=>w.trim()).filter(Boolean))]
type Props=Session & {denied:()=>void,agents:Person[]}
// Which agent gets a new lead (089_lead_giving.sql). Only the owner sees this.
export default function GiveLeads({client,workspace,denied,agents}:Props){
 const list=useLoad(async()=>{
   const [saved,config]=await Promise.all([client.rpc('lead_giving',{workspace}).throwOnError(),loadConfig(client,workspace)])
   return {saved:giving.parse(saved.data),fields:config.fields.filter(f=>f.kind==='text'||f.kind==='select')}
 },workspace)
 const {busy,problem,act}=useAction(denied)
 return <Card><Heading>Who gets new leads</Heading>
 <Muted>A new lead goes to the right agent by itself, for example by course, city or language.</Muted>
 {!!problem&&<Told>{problem}</Told>}
 {list.failed?<Notice>Could not load this. Refresh to try again.</Notice>:!list.data?<Muted>Loading…</Muted>:
 <Editor key={list.data.saved.version+''} {...list.data} agents={agents} busy={busy} save={next=>void act(async()=>{await client.rpc('save_lead_giving',{workspace,expected:list.data!.saved.version,active:next.active,rest:next.rest,rules:next.rules}).throwOnError()}).then(list.reload)}/>}</Card>
}
type Draft={field:string,words:string,people:string[]}
function Editor({saved,fields,agents,busy,save}:{saved:Giving,fields:CustomField[],agents:Person[],busy:boolean,save:(next:Omit<Giving,'version'>)=>void}){
 const known=(ids:string[])=>ids.filter(id=>agents.some(a=>a.id===id))
 const [active,turn]=useState(saved.active),[rest,setRest]=useState(saved.rest)
 const [rules,setRules]=useState<Draft[]>(saved.rules.map(r=>({field:r.field,words:r.words.join(', '),people:known(r.people)})))
 const put=(i:number,next:Partial<Draft>)=>setRules(rules.map((r,n)=>n===i?{...r,...next}:r))
 const toggle=(all:string[],one:string)=>all.includes(one)?all.filter(x=>x!==one):[...all,one]
 const next={active,rest,rules:rules.map(r=>({...r,words:wordsOf(r.words)}))}
 const whole=next.rules.every(r=>fields.some(f=>f.id===r.field)&&r.words.length>0&&r.words.length<=30&&r.words.every(w=>w.length<=60)&&r.people.length>0)
 const same=JSON.stringify(next)===JSON.stringify({active:saved.active,rest:saved.rest,rules:saved.rules})
 if(!agents.length)return <Muted>Invite an agent first. Only agents have leads of their own.</Muted>
 return <><Switch label="Give new leads automatically" help="Only leads that nobody has had yet. You can still change the agent later." on={active} disabled={busy} set={turn}/>
 {active&&<>{!fields.length&&<Muted>Add a text or choice field in Pipeline and fields first, for example Course.</Muted>}
 {rules.map((r,i)=>{const field=fields.find(f=>f.id===r.field),words=wordsOf(r.words);return <View key={i} style={{gap:10,paddingTop:12,borderTopWidth:1,borderColor:color.line}}>
   <Row between><Body strong raw>{fill('Rule *',String(i+1))}</Body><Tap tone="quiet" label="Remove" hint={fill('Remove rule *',String(i+1))} disabled={busy} press={()=>setRules(rules.filter((_,n)=>n!==i))}/></Row>
   <Muted>When this detail</Muted><Row>{fields.map(f=><Tap raw key={f.id} label={f.label} hint={fill('Rule *',String(i+1))+': '+f.label} selected={f.id===r.field} disabled={busy} press={()=>put(i,f.id===r.field?{}:{field:f.id,words:''})}/>)}</Row>
   {field?.kind==='select'?<><Muted>is one of</Muted><Row>{field.options.map(o=><Tap raw key={o} label={o} hint={fill('Rule *',String(i+1))+': '+o} selected={words.includes(o)} disabled={busy} press={()=>put(i,{words:toggle(words,o).join(', ')})}/>)}</Row></>:
   <Field label="has one of these words" placeholder="For example BBA, B.Com" value={r.words} editable={!busy} maxLength={900} onChangeText={text=>put(i,{words:text})}/>}
   <Muted>give the lead to</Muted><Row>{agents.map(a=><Tap raw key={a.id} label={a.name} hint={fill('Rule *',String(i+1))+': '+a.name} selected={r.people.includes(a.id)} disabled={busy} press={()=>put(i,{people:toggle(r.people,a.id)})}/>)}</Row>
   {r.people.length>1&&<Muted>The one with the fewest open leads gets the next.</Muted>}</View>})}
 {!!fields.length&&rules.length<30&&<Row><Tap label={rules.length?'Add another rule':'Add a rule'} disabled={busy} press={()=>setRules([...rules,{field:fields[0].id,words:'',people:[]}])}/></Row>}
 {rules.length>1&&<Muted>The first rule that fits counts.</Muted>}
 <View style={{gap:8,paddingTop:12,borderTopWidth:1,borderColor:color.line}}><Muted>If no rule fits after one hour</Muted><Row><Tap label="I decide" selected={rest==='nobody'} disabled={busy} press={()=>setRest('nobody')}/><Tap label="Whoever has fewest" selected={rest==='least'} disabled={busy} press={()=>setRest('least')}/></Row></View>
 {!whole&&<Muted>Each rule needs a detail, its words and an agent.</Muted>}</>}
 <Row><Tap tone="primary" label="Save rules" disabled={busy||same||!whole} press={()=>save(next)}/></Row></>
}
