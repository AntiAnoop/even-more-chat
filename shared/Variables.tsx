import React from 'react'
import {View} from 'react-native'
import type {CustomField} from './crm'
import {words,type Rule} from './marketing'
import {Body,Field,Row,Tap} from './ui'
import {fill} from './say'

// Chooses what fills each {{variable}} of a template. Used wherever a template is sent.
export default function Variables({names,rule,put,fields,busy,single=false}:{names:string[],rule:(name:string)=>Rule,put:(name:string,next:Rule)=>void,fields:CustomField[],busy:boolean,single?:boolean}){
 return <>{names.map(v=>{const r=rule(v);return <View key={v} style={{gap:6}}><Body strong>{fill('Fill * with',words(v))}</Body>
 <Row><Tap label="Lead name" hint={fill('* from lead name',words(v))} selected={r.from==='name'} disabled={busy} press={()=>put(v,{from:'name'})}/>
 {fields.map(f=><Tap raw key={f.id} label={f.label} hint={fill('* from *',words(v),f.label)} selected={r.from==='field'&&r.field===f.id} disabled={busy} press={()=>put(v,{from:'field',field:f.id})}/>)}
 <Tap label={single?'Type it':'Same text for all'} hint={fill(single?'* typed here':'* same for all',words(v))} selected={r.from==='text'} disabled={busy} press={()=>put(v,{from:'text',text:''})}/></Row>
 {r.from==='text'&&<Field label={fill('Text for *',words(v))} maxLength={200} editable={!busy} value={r.text} onChangeText={text=>put(v,{from:'text',text})}/>}</View>})}</>
}
