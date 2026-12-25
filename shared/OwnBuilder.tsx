import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {requestId} from './crm'
import {useAction,type Session} from './data'
import {useUnsaved} from './leave'
import {ownIcons,ownKinds,starts,type OwnSection,type OwnKind} from './own'
import {fill,say} from './say'
import {Body,Card,Field,Heading,IconTap,Muted,Notice,Row,Switch,Tap,color} from './ui'

type Draft={name:string,icon:string,private:boolean,fields:{id:string,label:string,kind:OwnKind,options:string,old:boolean}[],steps:{id:string,name:string,done:boolean}[]}
const copy=(s:OwnSection|null):Draft=>s?{name:s.name,icon:s.icon,private:s.private,fields:s.fields.map(f=>({...f,options:f.options.join(', '),old:true})),steps:s.steps}:{name:'',icon:'note',private:false,fields:[],steps:[]}
const choices=(text:string)=>[...new Set(text.split(',').map(o=>o.trim()).filter(Boolean))]
const twice=(words:string[])=>new Set(words.map(w=>w.trim().toLowerCase())).size!==words.length
const line={gap:8,paddingTop:12,borderTopWidth:1,borderColor:color.line}
// Name, fields, steps and who sees it. Nothing here is code: the server checks every type.
export default function OwnBuilder({client,workspace,denied,start,close,done}:Pick<Session,'client'|'workspace'> & {denied:()=>void,start:OwnSection|null,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(start?.id??requestId()),first=useRef(copy(start)).current,[d,set]=useState<Draft>(first)
 useUnsaved(JSON.stringify(d)!==JSON.stringify(first))
 const field=(i:number,part:Partial<Draft['fields'][number]>)=>set({...d,fields:d.fields.map((f,n)=>n===i?{...f,...part}:f)}),step=(i:number,part:Partial<Draft['steps'][number]>)=>set({...d,steps:d.steps.map((s,n)=>n===i?{...s,...part}:s)})
 const swap=(i:number)=>{const s=[...d.steps];[s[i-1],s[i]]=[s[i],s[i-1]];set({...d,steps:s})}
 const why=!d.name.trim()?'Give the section a name.':d.fields.some(f=>!f.label.trim())||d.steps.some(s=>!s.name.trim())?'Every field and step needs a name.':twice(d.fields.map(f=>f.label))||twice(d.steps.map(s=>s.name))?'Two fields or two steps have the same name.':d.fields.some(f=>f.kind==='select'&&!choices(f.options).length)?'Add the choices for each list.':d.steps.length===1?'Add a second step, or remove the only one.':''
 const save=async()=>{if(await act(async()=>{await client.rpc('save_own_section',{workspace,section:id.current,expected:start?.version??null,name:d.name.trim(),icon:d.icon,private:d.private,
   fields:d.fields.map(f=>({id:f.id,label:f.label.trim(),kind:f.kind,options:f.kind==='select'?choices(f.options):[]})),steps:d.steps.map(s=>({id:s.id,name:s.name.trim(),done:s.done}))}).throwOnError()}))done()}
 const gone=start?start.fields.some(f=>!d.fields.some(x=>x.id===f.id)):false,moved=start?start.steps.some(s=>!d.steps.some(x=>x.id===s.id)):false
 return <><Card><Heading>{start?'Change your section':'Build your own section'}</Heading>
 {!start&&<><Muted>Start from an example, or fill in your own below.</Muted><Row>{starts.map(s=><Tap key={s.name} label={s.name} hint={fill('Start from *',say(s.name))} disabled={busy} press={()=>set({name:say(s.name),icon:s.icon,private:false,fields:s.fields.map(([label,kind,options])=>({id:requestId(),label:say(label),kind,options:(options??[]).map(o=>say(o)).join(', '),old:false})),steps:s.steps.map((name,i)=>({id:requestId(),name:say(name),done:i===s.steps.length-1}))})}/>)}</Row></>}
 <Field label="Section name" placeholder="For example Warranty claims" maxLength={30} editable={!busy} value={d.name} onChangeText={name=>set({...d,name})}/>
 <Body strong>Picture</Body><View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{ownIcons.map((icon,i)=><IconTap key={icon} icon={icon} label={say(`Picture ${i+1}`)} disabled={busy} tint={d.icon===icon?color.onInk:color.muted} back={d.icon===icon?color.on:'transparent'} press={()=>set({...d,icon})}/>)}</View>
 <Switch label="Only owners and managers" help="Agents do not see this section or anything in it." on={d.private} disabled={busy} set={on=>set({...d,private:on})}/></Card>
 <Card><Heading>What do you want to note?</Heading><Muted>Every entry has a title and, if you like, a customer. Add your own fields here.</Muted>
 {d.fields.map((f,i)=><View key={f.id} style={line}><View style={{flexDirection:'row',alignItems:'flex-end'}}><View style={{flex:1,minWidth:0,marginRight:4}}><Field label={'Field '+(i+1)} maxLength={40} editable={!busy} value={f.label} onChangeText={label=>field(i,{label})}/></View>
 <IconTap icon="bin" label={'Remove field '+(i+1)} tint={color.muted} size={40} disabled={busy} press={()=>set({...d,fields:d.fields.filter((_,n)=>n!==i)})}/></View>
 {f.old?<Muted>{'Type: '+say(f.kind)}</Muted>:<Row>{ownKinds.map(k=><Tap key={k} label={k} hint={`Field ${i+1} type ${say(k)}`} selected={f.kind===k} disabled={busy} press={()=>field(i,{kind:k})}/>)}</Row>}
 {f.kind==='select'&&<Field label={`Choices for field ${i+1}, separated by commas`} maxLength={1000} editable={!busy} value={f.options} onChangeText={options=>field(i,{options})}/>}</View>)}
 {d.fields.length<20&&<Tap label="Add field" disabled={busy} press={()=>set({...d,fields:[...d.fields,{id:requestId(),label:'',kind:'text',options:'',old:false}]})}/>}
 {gone&&<Muted>A removed field is hidden. What was typed in it stays saved.</Muted>}</Card>
 <Card><Heading>Does it move through steps?</Heading><Muted>For example New, Checking, Solved. Leave this empty for a simple list.</Muted>
 {d.steps.map((s,i)=><View key={s.id} style={line}><View style={{flexDirection:'row',alignItems:'flex-end'}}><View style={{flex:1,minWidth:0,marginRight:4}}><Field label={say(`Step name ${i+1}`)} maxLength={40} editable={!busy} value={s.name} onChangeText={name=>step(i,{name})}/></View>
 <IconTap icon="up" label={say(`Move step ${i+1} up`)} tint={color.muted} size={40} disabled={busy||!i} press={()=>swap(i)}/><IconTap icon="bin" label={say(`Remove step name ${i+1}`)} tint={color.muted} size={40} disabled={busy} press={()=>set({...d,steps:d.steps.filter((_,n)=>n!==i)})}/></View>
 <Tap label={s.done?'Work is finished here':'Still open here'} hint={say(`Step ${i+1} finishes the work`)} selected={s.done} disabled={busy} press={()=>step(i,{done:!s.done})}/></View>)}
 {d.steps.length<10&&<Tap label="Add a step" disabled={busy} press={()=>set({...d,steps:[...d.steps,{id:requestId(),name:'',done:false}]})}/>}
 {moved&&<Muted>Entries on a removed step go to the first step.</Muted>}</Card>
 <Card>{!!problem&&<Notice>{problem}</Notice>}{!!why&&<Muted>{why}</Muted>}
 <Row><Tap label="Save section" tone="primary" disabled={busy||!!why} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card></>
}
