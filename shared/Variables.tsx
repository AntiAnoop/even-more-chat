import React from 'react'
import {View} from 'react-native'
import type {CustomField} from './crm'
import {words,type Rule} from './marketing'
import {Body,Field,Row,Tap} from './ui'

// Chooses what fills each {{variable}} of a template. Used wherever a template is sent.
export default function Variables({names,rule,put,fields,busy,single=false}:{names:string[],rule:(name:string)=>Rule,put:(name:string,next:Rule)=>void,fields:CustomField[],busy:boolean,single?:boolean}){
 return <>{names.map(v=>{const r=rule(v);return <View key={v} style={{gap:6}}><Body strong>{'Fill '+words(v)+' with'}</Body>
 <Row><Tap label="Lead name" hint={words(v)+' from lead name'} selected={r.from==='name'} disabled={busy} press={()=>put(v,{from:'name'})}/>
 {fields.map(f=><Tap raw key={f.id} label={f.label} hint={words(v)+' from '+f.label} selected={r.from==='field'&&r.field===f.id} disabled={busy} press={()=>put(v,{from:'field',field:f.id})}/>)}
 <Tap label={single?'Type it':'Same text for all'} hint={words(v)+(single?' typed here':' same for all')} selected={r.from==='text'} disabled={busy} press={()=>put(v,{from:'text',text:''})}/></Row>
 {r.from==='text'&&<Field label={'Text for '+words(v)} maxLength={200} editable={!busy} value={r.text} onChangeText={text=>put(v,{from:'text',text})}/>}</View>})}</>
}
