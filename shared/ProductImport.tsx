import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {Shop} from './Order'
import {useBar} from './Shell'
import {requestId} from './crm'
import {parseCsv} from './csv'
import {useAction} from './data'
import {TOO_BIG,pickFile} from './files'
import {useUnsaved} from './leave'
import {fill,say} from './say'
import {paiseOf,wholeOf} from './shop'
import {Body,Card,Field,Heading,Muted,Notice,Row,Tap} from './ui'

const reasons:Record<string,string>={repeated:'Same code appears earlier in the file',bad_code:'Code is missing or too long',bad_name:'Name is missing or too long',bad_price:'Price is not valid',bad_sale:'Sale price must be lower than the price',bad_stock:'Stock is not a whole number',bad_link:'Link must start with https://',bad_shown:'Shown must be yes or no',bad_description:'Description is too long',full:'There is no room. A workspace can have 1000 products'}
const outcome=z.object({added:z.number(),updated:z.number(),rows:z.array(z.string())})
const targets=[['','Skip'],['code','Code'],['name','Name'],['price','Price'],['sale','Sale price'],['stock','Stock'],['description','Description'],['link','Link'],['shown','Shown']] as const
const guess=(header:string)=>{const h=header.toLowerCase().trim();return /^(code|sku|product code|item code)$/.test(h)?'code':/^(product |item )?(name|title)$/.test(h)?'name':/sale|offer|discounted/.test(h)?'sale':/price|mrp|rate/.test(h)?'price':/stock|quantity|qty/.test(h)?'stock':/desc/.test(h)?'description':/link|url/.test(h)?'link':/^(shown|visible|active)$/.test(h)?'shown':''}
// What cannot be read is sent as it was written, so the server names the row.
export const productRow=(cells:string[],map:string[])=>Object.fromEntries(map.flatMap((to,i)=>{
 const v=cells[i]??'';if(!to)return []
 return [[to,to==='price'||to==='sale'?paiseOf(v)===undefined?v:paiseOf(v):to==='stock'?wholeOf(v,1e9)===undefined?v:wholeOf(v,1e9):to==='shown'?/^(yes|true|1|shown)$/i.test(v)?true:/^(no|false|0|hidden)$/i.test(v)?false:v||null:v]]
}))
export default function ProductImport({client,workspace,denied,close}:Shop & {denied:()=>void,close:()=>void}){
 const {busy,problem,act,warn}=useAction(denied)
 const [text,edit]=useState(''),[table,load]=useState<string[][]|null>(null),[map,set]=useState<string[]>([]),[preview,show]=useState<z.infer<typeof outcome>|null>(null),[done,finish]=useState('')
 const request=useRef(requestId())
 useUnsaved(!!text.trim()||!!table);useBar({title:'Import products',back:close,backLabel:'Back to Products',locked:busy})
 function read(raw:string){
   warn('');show(null);finish('')
   if(raw.startsWith('PK'))return warn('This is an Excel file. In Excel or Google Sheets, save it as CSV first.')
   try{
     const rows=parseCsv(raw)
     if(rows.length<2)return warn('Add a heading row and at least one product.')
     if(rows.length>501)return warn('Import up to 500 products at a time.')
     const used=new Set<string>();set(rows[0].map(h=>{const t=guess(h);if(!t||used.has(t))return '';used.add(t);return t}));load(rows)
   }catch{warn('This is not a valid CSV file. Check the quotation marks.')}
 }
 const send=async(apply:boolean)=>{
   let result:z.infer<typeof outcome>|null=null
   const ok=await act(async()=>{result=outcome.parse((await client.rpc('import_products',{workspace,request:request.current,items:(table??[]).slice(1).map(c=>productRow(c,map)),apply}).throwOnError()).data)},{lost:'No confirmation received. Try again safely. The same file will not be imported twice.'})
   const r=result as z.infer<typeof outcome>|null;if(!ok||!r)return
   if(!apply)return show(r)
   finish(`${r.added} added, ${r.updated} updated.`);request.current=requestId();load(null);show(null);edit('')
 }
 // Any change needs a new preview and is a new request.
 const reset=()=>{show(null);request.current=requestId()}
 const wrong=(preview?.rows??[]).flatMap((r,i)=>r==='add'||r==='update'?[]:[[i,r] as const]),good=(preview?.added??0)+(preview?.updated??0)
 return <Card><Heading>Import products from CSV</Heading><Muted>A product with the same code is updated, a new code is added. Nothing is removed. Pictures are added by hand.</Muted>
 {!!done&&<Notice tone="warn">{done}</Notice>}{!!problem&&<Notice>{problem}</Notice>}
 {!table?<>
 <Row><Tap tone="primary" label="Choose CSV file" disabled={busy} press={()=>void pickFile('csv',1_500_000).then(file=>{if(file)read(file.data)},(e:Error)=>warn(e.message===TOO_BIG?'Choose a file smaller than 1.5 MB.':'Could not read this file.'))}/></Row>
 <Field label="Or paste CSV text" placeholder={'code,name,price,stock\nHD-01,Hoodie,999,20'} multiline autoCapitalize="none" editable={!busy} value={text} onChangeText={edit} style={{minHeight:120,textAlignVertical:'top'}}/>
 <Row><Tap label="Continue" hint="Continue with pasted text" disabled={busy||!text.trim()} press={()=>read(text)}/></Row></>:<>
 <Body>{`${table.length===2?'1 row':table.length-1+' rows'} found. Match each column.`}</Body>
 {table[0].map((header,i)=>{const name=header||say('Column '+(i+1));return <View key={i} style={{gap:6}}><Body strong raw>{name}</Body><Muted lines={1}>{'Example: '+(table[1][i]||say('empty'))}</Muted>
 <Row>{targets.map(([id,label])=><Tap key={id} label={label} hint={fill('* is *',name,say(label))} selected={map[i]===id} disabled={busy||(!!id&&map[i]!==id&&map.includes(id))} press={()=>{set(map.map((m,n)=>n===i?id:m));reset()}}/>)}</Row></View>})}
 {!map.includes('code')&&<Muted>Choose which column holds the code.</Muted>}
 <Row>{preview?<Tap tone="primary" label={good?'Import now':'Nothing to import'} disabled={busy||!good} press={()=>void send(true)}/>:<Tap tone="primary" label={busy?'Checking…':'Check rows'} disabled={busy||!map.includes('code')} press={()=>void send(false)}/>}
 <Tap label="Start again" disabled={busy} press={()=>{load(null);reset()}}/></Row>
 {preview&&<><Notice tone="warn">{`${preview.added} to add, ${preview.updated} to update. ${wrong.length} will be skipped.`}</Notice>
 {wrong.slice(0,20).map(([i,r])=><Muted key={i}>{`Row ${i+2}: ${say(reasons[r]??'Not valid')}`}</Muted>)}{wrong.length>20&&<Muted>{`And ${wrong.length-20} more.`}</Muted>}</>}</>}</Card>
}
