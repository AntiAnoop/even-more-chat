import React,{useRef,useState} from 'react'
import {Pressable,View} from 'react-native'
import type {Scope} from './Leads'
import {useLoad,useAction} from './data'
import Examples from './Examples'
import {useLayout} from './layout'
import {kinds,loadConfig,outcomes,presets,shades,starter,type Config,type Shade} from './crm'
import {Body,Card,Field,Dot,Heading,IconTap,Muted,Notice,Row,Tap,color,pressed} from './ui'
import {Told} from './Shell'
import {useUnsaved} from './leave'
import {fill,say,sayName} from './say'

type Stage={id?:string,name:string,outcome:typeof outcomes[number],color?:Shade|null}
type Column={id?:string,label:string,kind:typeof kinds[number],options:string}
const move=<T,>(list:T[],from:number,to:number)=>{const next=[...list];const [item]=next.splice(from,1);next.splice(to,0,item);return next}
export default function Setup({client,workspace,denied}:Scope){
 const {busy,problem,act}=useAction(denied)
 const [saved,tell]=useState('')
 const current=useLoad(()=>loadConfig(client,workspace),workspace,true)
 const save=async(fn:string,args:Record<string,unknown>,done:string)=>{
   tell('')
   if(await act(async()=>{await client.rpc(fn,{workspace,expected:current.data?.version,...args}).throwOnError()}))tell(done)
   current.reload()
 }
 return <>
 {!!problem&&<Told>{problem}</Told>}{!!saved&&<Told tone="warn">{saved}</Told>}
 {current.failed?<Notice>Could not load settings. Refresh to check your access.</Notice>:!current.data?<Muted>Loading…</Muted>:<>
 {/* Saving one of the two keeps what was typed in the other. */}
 <Pipeline key={'p'+JSON.stringify(current.data.stages)} config={current.data} busy={busy} save={(stages,replacement)=>void save('save_pipeline',{stages,replacement},'Pipeline saved.')}/>
 <Fields key={'f'+JSON.stringify(current.data.fields)} config={current.data} busy={busy} save={fields=>void save('save_fields',{fields},'Fields saved.')}/></>}</>
}
function Pipeline({config,busy,save}:{config:Config,busy:boolean,save:(stages:Stage[],replacement:string|null)=>void}){
 const [stages,set]=useState<Stage[]>(config.stages),[target,pick]=useState(''),[painting,paint]=useState(-1),{pack}=useLayout()
 useUnsaved(JSON.stringify(stages)!==JSON.stringify(config.stages))
 const names=stages.map(s=>s.name.trim()),removed=config.stages.filter(s=>!stages.some(n=>n.id===s.id||!n.id&&n.name.trim()===s.name))
 const replacement=names.includes(target)?target:''
 const valid=stages.length>0&&names.every(Boolean)&&new Set(names).size===names.length&&(!removed.length||!!replacement)
 const change=(i:number,part:Partial<Stage>)=>set(stages.map((s,n)=>n===i?{...s,...part}:s))
 return <Card><Heading>Pipeline stages</Heading><Muted>Start from an example or build your own. Nothing changes until you save.</Muted>
 <Examples all={Object.keys(presets)} mine={pack?[pack.name,'Start blank']:[]} hint={name=>'Use '+name+' example'} disabled={busy} press={name=>set(starter(name).map(s=>({...s,id:config.stages.find(x=>x.name===s.name)?.id})))}/>
 {stages.map((s,i)=><View key={i} style={{gap:8,paddingTop:12,borderTopWidth:1,borderColor:color.line}}>
 <View style={{flexDirection:'row',alignItems:'center'}}><View style={{flex:1}}><Muted>{'Stage '+(i+1)}</Muted></View><IconTap icon="up" label={`Move stage ${i+1} up`} tint={color.muted} size={40} disabled={busy||!i} press={()=>{paint(-1);set(move(stages,i,i-1))}}/><IconTap icon="down" label={`Move stage ${i+1} down`} tint={color.muted} size={40} disabled={busy||i===stages.length-1} press={()=>{paint(-1);set(move(stages,i,i+1))}}/>
 <IconTap icon="bin" label={`Remove stage ${i+1}`} tint={color.muted} size={40} disabled={busy||stages.length===1} press={()=>{paint(-1);set(stages.filter((_,n)=>n!==i))}}/></View>
 <Field bare label={'Stage '+(i+1)} maxLength={40} editable={!busy} value={s.name} onChangeText={name=>change(i,{name})}/>
 <Row><Swatch label={`Colour of stage ${i+1}: ${say(s.color??'none')}`} shade={s.color} on={painting===i} disabled={busy} press={()=>paint(painting===i?-1:i)}/>{outcomes.map(o=><Tap key={o} label={o==='open'?'In progress':o==='won'?'Won':'Lost'} hint={`Stage ${i+1} means ${o}`} selected={s.outcome===o} disabled={busy} press={()=>change(i,{outcome:o})}/>)}</Row>
 {painting===i&&<Row>{[null,...shades].map(c=><Swatch key={c??'none'} label={`Stage ${i+1} colour ${say(c??'none')}`} shade={c} on={(s.color??null)===c} disabled={busy} press={()=>{change(i,{color:c});paint(-1)}}/>)}</Row>}</View>)}
 {stages.length<12&&<Tap label="Add stage" disabled={busy} press={()=>set([...stages,{name:'',outcome:'open'}])}/>}
 {!!removed.length&&<><Notice tone="warn">{fill('You are removing *. Choose where leads in those stages should go.',removed.map(s=>s.name).join(', '))}</Notice>
 <Row>{names.filter(Boolean).map((n,i)=><Tap raw key={n+i} label={n} hint={'Move leads to '+n} selected={replacement===n} disabled={busy} press={()=>pick(n)}/>)}</Row></>}
 <Tap tone="primary" label="Save pipeline" disabled={busy||!valid} press={()=>save(stages.map(s=>({...s,name:s.name.trim()})),removed.length?replacement:null)}/></Card>
}
// A round colour button. Without a colour it is an empty ring.
const Swatch=({label,shade,on,disabled,press}:{label:string,shade?:Shade|null,on:boolean,disabled:boolean,press:()=>void})=><Pressable accessibilityRole="button" accessibilityLabel={sayName(label)} accessibilityState={{selected:on,disabled}} {...pressed(on)} disabled={disabled} onPress={press} style={{width:44,height:44,borderRadius:22,alignItems:'center',justifyContent:'center',backgroundColor:on?color.press:'transparent'}}>
 {shade?<Dot shade={shade} size={20}/>:<View style={{width:20,height:20,borderRadius:10,borderWidth:2,borderColor:color.outline}}/>}</Pressable>
function Fields({config,busy,save}:{config:Config,busy:boolean,save:(fields:(Omit<Column,'options'> & {options:string[]})[])=>void}){
 const [columns,set]=useState<Column[]>(config.fields.map(f=>({...f,options:f.options.join(', ')})))
 const first=useRef(columns).current;useUnsaved(JSON.stringify(columns)!==JSON.stringify(first))
 const options=(c:Column)=>c.kind==='select'?c.options.split(',').map(o=>o.trim()).filter(Boolean):[]
 const labels=columns.map(c=>c.label.trim())
 const valid=labels.every(Boolean)&&new Set(labels).size===labels.length&&columns.every(c=>c.kind!=='select'||options(c).length)
 const change=(i:number,part:Partial<Column>)=>set(columns.map((c,n)=>n===i?{...c,...part}:c))
 return <Card><Heading>Custom fields</Heading><Muted>Removing a field hides it but keeps its saved values. Add the same name and type to bring it back.</Muted>
 {columns.map((c,i)=><View key={i} style={{gap:8,paddingTop:12,borderTopWidth:1,borderColor:color.line}}>
 <View style={{flexDirection:'row',alignItems:'flex-end'}}><View style={{flex:1,minWidth:0,marginRight:4}}><Field label={'Field '+(i+1)} placeholder="Course, budget, city" maxLength={40} editable={!busy} value={c.label} onChangeText={label=>change(i,{label})}/></View>
 <IconTap icon="bin" label={'Remove field '+(i+1)} tint={color.muted} size={40} disabled={busy} press={()=>set(columns.filter((_,n)=>n!==i))}/></View>
 {c.id?<Muted>{'Type: '+say(c.kind)}</Muted>:<Row>{kinds.map(k=><Tap key={k} label={k} hint={`Field ${i+1} type ${say(k)}`} selected={c.kind===k} disabled={busy} press={()=>change(i,{kind:k})}/>)}</Row>}
 {c.kind==='select'&&<Field label={`Choices for field ${i+1}, separated by commas`} maxLength={1000} editable={!busy} value={c.options} onChangeText={o=>change(i,{options:o})}/>}</View>)}
 {columns.length<30&&<Tap label="Add field" disabled={busy} press={()=>set([...columns,{label:'',kind:'text',options:''}])}/>}
 {!columns.length&&<Body>No custom fields yet.</Body>}
 <Tap tone="primary" label="Save fields" disabled={busy||!valid} press={()=>save(columns.map(c=>({...c,label:c.label.trim(),options:options(c)})))}/></Card>
}
