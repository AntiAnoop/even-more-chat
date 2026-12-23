import React,{useState,useRef} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Scope} from './Leads'
import {staff,type Member} from './Team'
import {useLoad,useAction} from './data'
import {TOO_BIG,pickFile,saveFile} from './files'
import {leadCount,loadConfig,phone,requestId,type Config} from './crm'
import {readCsv,toCsv} from './csv'
import {Body,Card,Field,Heading,Muted,Notice,Row,Tap} from './ui'
import {fill,say} from './say'

const reasons:Record<string,string>={duplicate:'Phone number already belongs to a lead',repeated:'Same phone number appears earlier in the file',bad_name:'Name is missing or too long',bad_phone:'Phone number is not valid',bad_details:'A tag, source or custom field value is not valid'}
const outcome=z.object({ready:z.number(),rows:z.array(z.string())})
const exported=z.array(z.object({id:z.uuid(),name:z.string(),phone:z.string().nullable(),stage:z.string(),source:z.string().nullable(),tags:z.array(z.string()),details:z.record(z.string(),z.unknown()),consent:z.string(),created_at:z.string()}))
export default function Transfer(scope:Scope){
 const {client,workspace,role}=scope,owner=role==='owner'
 const setup=useLoad(async()=>{
   const [config,team]=await Promise.all([loadConfig(client,workspace),owner?client.rpc('member_scopes',{workspace}).throwOnError():null])
   return {config,members:team?staff.parse(team.data):[]}
 },workspace+role)
 return <>
 {setup.failed?<Notice>Could not load settings. Refresh to check your access.</Notice>:!setup.data?<Muted>Loading…</Muted>:<>
 {owner&&<Import {...scope} config={setup.data.config} agents={setup.data.members.filter(m=>m.member_role==='agent')}/>}
 <Export {...scope} config={setup.data.config}/></>}</>
}
function Import({client,workspace,denied,config,agents}:Scope & {config:Config,agents:Member[]}){
 const {busy,problem,act,warn}=useAction(denied)
 const [text,edit]=useState(''),[table,load]=useState<string[][]|null>(null),[at,number]=useState<number[]>([]),[map,set]=useState<string[]>([]),[agent,pick]=useState('')
 const [preview,show]=useState<z.infer<typeof outcome>|null>(null),[done,finish]=useState(''),[changed,note]=useState(false)
 const request=useRef(requestId())
 const targets=[['','Skip'],['name','Name'],['phone','Phone'],['source','Source'],['tags','Tags'],...config.fields.map(f=>[f.id,f.label])]
 const guess=(header:string)=>{
   const h=header.toLowerCase().trim()
   return /^(full |lead |student |customer |contact |first )?_?name$/.test(h)?'name':/phone|mobile|whatsapp|contact (no|number)/.test(h)?'phone':h==='source'?'source':/^tags?$/.test(h)?'tags':config.fields.find(f=>f.label.toLowerCase()===h)?.id??''
 }
 function read(raw:string){
   warn('');show(null);finish('');note(false)
   if(raw.startsWith('PK')){warn('This is an Excel file. In Excel or Google Sheets, save it as CSV first.');return}
   try{
     const {rows,at}=readCsv(raw)
     if(rows.length<2){warn('Add a heading row and at least one lead.');return}
     if(rows.length>501){warn('Import up to 500 leads at a time.');return}
     const used=new Set<string>()
     set(rows[0].map(h=>{const t=guess(h);if(!t||used.has(t))return '';used.add(t);return t}));number(at);load(rows)
   }catch{warn('This is not a valid CSV file. Check the quotation marks.')}
 }
 const items=()=>(table??[]).slice(1).map(cells=>{
   const row:{name:string,phone:string|null,source:string|null,tags:string[],details:Record<string,unknown>}={name:'',phone:null,source:null,tags:[],details:{}}
   map.forEach((target,i)=>{
     const value=cells[i]??''
     if(!target||!value)return
     if(target==='name')row.name=value
     else if(target==='phone')row.phone=phone(value)
     else if(target==='source')row.source=value
     else if(target==='tags')row.tags=value.split(/[;,]/)
     else{
       const kind=config.fields.find(f=>f.id===target)?.kind
       // A value that cannot be converted is sent as text, so the server reports the row.
       row.details[target]=kind==='number'&&Number.isFinite(Number(value))?Number(value):kind==='checkbox'?/^(yes|true|1)$/i.test(value)?true:/^(no|false|0)$/i.test(value)?false:value:value
     }
   })
   return row
 })
 const send=async(apply:boolean)=>{
   let result:z.infer<typeof outcome>|null=null
   const ok=await act(async()=>{result=outcome.parse((await client.rpc('import_leads',{workspace,request:request.current,items:items(),assignee:agent||null,apply}).throwOnError()).data)})
   if(!ok||!result)return
   if(!apply){show(result);note(false);return}
   finish(`Imported ${leadCount((result as z.infer<typeof outcome>).ready)}. Marketing consent stays unknown until you record it.`)
   request.current=requestId();load(null);show(null);edit('')
 }
 // Any change needs a new preview and is a new request.
 const reset=()=>{if(preview)note(true);show(null);request.current=requestId()}
 const problems=(preview?.rows??[]).flatMap((r,i)=>r==='ready'?[]:[[i,r] as const])
 return <Card><Heading>Import leads from CSV</Heading><Muted>Use made-up data only. Nothing is sent to imported leads.</Muted>
 {!table&&!!problem&&<Notice>{problem}</Notice>}{!!done&&<Notice tone="warn">{done}</Notice>}
 {!table?<>
 <Tap tone="primary" label="Choose CSV file" disabled={busy} press={()=>void pickFile('csv',1_500_000).then(file=>{if(file)read(file.data)},(e:Error)=>warn(e.message===TOO_BIG?'Choose a file smaller than 1.5 MB.':'Could not read this file.'))}/>
 <Field label="Or paste CSV text" placeholder={'Name,Phone\nMira Example,98765 43210'} multiline autoCapitalize="none" value={text} onChangeText={edit} style={{minHeight:120,textAlignVertical:'top'}}/>
 <Tap label="Continue" hint="Continue with pasted text" disabled={busy||!text.trim()} press={()=>read(text)}/></>:<>
 <Body>{`${table.length===2?'1 row':table.length-1+' rows'} found. Match each column.`}</Body>
 {table[0].map((header,i)=><View key={i} style={{gap:6}}><Body strong raw>{header||say('Column '+(i+1))}</Body><Muted lines={1}>{'Example: '+(table[1][i]||say('empty'))}</Muted>
 <Row>{targets.map(([id,label])=><Tap key={id} label={label} hint={fill('* is *',header||say('Column '+(i+1)),say(label))} selected={map[i]===id} disabled={busy||(!!id&&map[i]!==id&&map.includes(id))} press={()=>{set(map.map((m,n)=>n===i?id:m));reset()}}/>)}</Row></View>)}
 <Body strong>Assign to</Body><Row>{agents.map(m=><Tap raw key={m.member_id} label={m.address} hint={'Assign import to '+m.address} selected={agent===m.member_id} disabled={busy} press={()=>{pick(m.member_id);reset()}}/>)}<Tap label="Nobody yet" selected={!agent} disabled={busy} press={()=>{pick('');reset()}}/></Row>
 {!map.includes('name')&&<Muted>Choose which column holds the name.</Muted>}
 {!!problem&&<Notice>{problem}</Notice>}{changed&&<Notice tone="warn">You changed something. Check the rows again to import.</Notice>}
 {/* The button stays where it was pressed. Results appear below it. */}
 <Row>{preview?<Tap tone="primary" label={preview.ready?'Import '+leadCount(preview.ready):'Nothing to import'} disabled={busy||!preview.ready} press={()=>void send(true)}/>:<Tap tone="primary" label={busy?'Checking…':'Check rows'} disabled={busy||!map.includes('name')} press={()=>void send(false)}/>}
 <Tap label="Start again" disabled={busy} press={()=>{load(null);show(null);note(false);request.current=requestId()}}/></Row>
 {preview&&<><Notice tone="warn">{`${preview.ready} ready to import. ${problems.length} will be skipped.${preview.ready?' Press Import to add them.':''}`}</Notice>
 {problems.slice(0,20).map(([i,r])=><Muted key={i}>{`Row ${at[i+1]}: ${say(reasons[r]??'Not valid')}`}</Muted>)}{problems.length>20&&<Muted>{`And ${problems.length-20} more.`}</Muted>}</>}</>}
 </Card>
}
function Export({client,workspace,role,denied,config}:Scope & {config:Config}){
 const {busy,problem,act}=useAction(denied)
 const [note,tell]=useState('')
 const save=()=>void act(async()=>{
   tell('')
   const rows:z.infer<typeof exported>=[]
   for(;;){
     const page=exported.parse((await client.rpc('export_leads',{workspace,after:rows.at(-1)?.id??null}).throwOnError()).data)
     rows.push(...page)
     if(page.length<500)break
   }
   const csv=toCsv([['Name','Phone','Stage','Source','Tags','Marketing consent','Created',...config.fields.map(f=>f.label)],
     ...rows.map(r=>[r.name,r.phone??'',r.stage,r.source??'',r.tags.join('; '),r.consent,r.created_at,...config.fields.map(f=>String(r.details[f.id]??''))])])
   await saveFile('leads.csv','text/csv','\uFEFF'+csv)
   tell(`Exported ${leadCount(rows.length)}.`)
 })
 return <Card><Heading>Export leads</Heading><Muted>{role==='owner'?'Exports every lead in this workspace.':'Exports only the leads you can open. The owner can see that you exported.'}</Muted>
 {!!problem&&<Notice>{problem}</Notice>}{!!note&&<Notice tone="warn">{note}</Notice>}
 <Tap tone="primary" label={busy?'Preparing…':'Export CSV'} disabled={busy} press={save}/></Card>
}
