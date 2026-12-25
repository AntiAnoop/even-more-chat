import React from 'react'
import {View} from 'react-native'
import {fill,say} from './say'
import {Body,Field,Muted,Row,Tap} from './ui'

// Typed values for fields an owner defined, on a lead or in an own section.
export type Input={id:string,label:string,kind:string,options:string[]}
export type Typed=Record<string,string|boolean|undefined>
export const startOf=(fields:Input[],saved:Record<string,string|number|boolean>,typed:Typed):Typed=>Object.fromEntries(fields.map(f=>{const v=saved[f.id];return [f.id,f.id in typed?typed[f.id]:v===undefined||typeof v==='boolean'?v:String(v)]}))
export const wrongField=(f:Input,v:string|boolean|undefined)=>{
 if(typeof v!=='string'||!v.trim())return ''
 const t=v.trim()
 return f.kind==='number'&&!Number.isFinite(Number(t))?'Enter a number.':f.kind==='money'&&(!/^\d{1,10}(\.\d{1,2})?$/.test(t)||Number(t)>1e9)?'Enter an amount in rupees, for example 1500.':f.kind==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(t)?'Use year-month-day, for example 2027-01-15.':f.kind==='link'&&!/^https?:\/\/\S+$/.test(t)?'Start with https://':''
}
export const cleanValues=(fields:Input[],values:Typed):Record<string,string|number|boolean>=>Object.fromEntries(fields.flatMap(f=>{const v=values[f.id];return v===undefined||typeof v==='string'&&!v.trim()?[]:[[f.id,typeof v==='boolean'?v:f.kind==='number'||f.kind==='money'?Number(v):v.trim()]]}))
export default function FieldInputs({fields,values,busy,put}:{fields:Input[],values:Typed,busy:boolean,put:(id:string,next?:string|boolean)=>void}){
 return <>{fields.map(f=>{
   const v=values[f.id],wrong=wrongField(f,v)
   if(f.kind==='checkbox'||f.kind==='select')return <View key={f.id} style={{gap:6}}><Body strong raw>{f.label}</Body><Row>
     {(f.kind==='select'?[...f.options,...typeof v==='string'&&v&&!f.options.includes(v)?[v]:[]].map(o=>[o,o] as const):[['Yes',true],['No',false]] as const).map(([text,value])=><Tap raw={f.kind==='select'} key={text} label={text} hint={f.label+': '+(f.kind==='select'?text:say(text))} selected={v===value} disabled={busy} press={()=>put(f.id,value)}/>)}
     <Tap label="Not set" hint={f.label+': '+say('not set')} selected={v===undefined} disabled={busy} press={()=>put(f.id)}/></Row></View>
   return <View key={f.id} style={{gap:4}}><Field label={f.kind==='money'?fill('* (₹)',f.label):f.label} placeholder={f.kind==='date'?'2027-01-15':f.kind==='link'?'https://':undefined} keyboardType={f.kind==='number'||f.kind==='money'?'numeric':undefined} autoCapitalize={f.kind==='link'?'none':undefined} maxLength={500} editable={!busy} value={typeof v==='string'?v:''} onChangeText={t=>put(f.id,t)}/>{!!wrong&&<Muted>{wrong}</Muted>}</View>
 })}</>
}
