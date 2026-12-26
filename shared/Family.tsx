import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {phoneFrom,type Application} from './application'
import {requestId} from './crm'
import {useAction} from './data'
import type {Scope} from './DueLine'
import {fill} from './say'
import {LeadPicker} from './Units'
import {Body,Field,Heading,Muted,Notice,Row,Tap} from './ui'

// Links the other person of the family, and says who gets what.
export default function Family({item:a,fees,close,changed,client,workspace,denied}:Scope & {item:Application,fees:boolean,close:()=>void,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[name,setName]=useState(a.parent??''),[text,type]=useState(a.parent_phone??''),[picking,pick]=useState(false),request=useRef(requestId())
 const phone=phoneFrom(text),other=a.partner_name??''
 const run=async(fn:string,args:Record<string,unknown>)=>{await act(async()=>{await client.rpc(fn,{workspace,application:a.id,expected:a.version,...args}).throwOnError()});changed()}
 const set=(partner:string|null,papers:boolean,money:boolean)=>void run('set_family',{partner,papers,fees:money})
 const choice=(title:string,on:boolean,put:(on:boolean)=>void)=><><Muted>{title}</Muted><Row>{[[a.lead_name,false],[other,true]].map(([who,to])=><Tap raw key={String(to)} label={String(who)} hint={fill(title+': *',String(who))} selected={on===to} disabled={busy} press={()=>{if(on!==to)put(!!to)}}/>)}</Row></>
 return <View style={{gap:12}}><Heading>Student and parent</Heading>{!!problem&&<Notice>{problem}</Notice>}
 {a.partner?<>{choice('Papers and news go to',a.papers_to_partner,on=>set(a.partner!,on,a.fees_to_partner))}{fees&&choice('Fees go to',a.fees_to_partner,on=>set(a.partner!,a.papers_to_partner,on))}
 {!a.partner_ok&&<Notice tone="warn">{fill('* has not agreed to messages yet. Automatic messages wait for that. Record it on their lead page.',other)}</Notice>}
 <Row><Tap tone="quiet" label="Remove the link" disabled={busy} press={()=>set(null,false,false)}/><Tap label="Close" hint="Close student and parent" disabled={busy} press={close}/></Row></>:<>
 <Muted raw>{fill('You chat with * now. Add the other person, so papers and fees can go to the right one.',a.lead_name)}</Muted>
 {picking?<><Body strong>Who is the other person?</Body><LeadPicker client={client} workspace={workspace} choose={l=>set(l.id,false,false)}/><Row><Tap label="Write a new person" disabled={busy} press={()=>pick(false)}/></Row></>:<>
 <Field label="Name of the other person" maxLength={80} editable={!busy} value={name} onChangeText={setName}/><Field label="Their phone" keyboardType="phone-pad" maxLength={20} editable={!busy} value={text} onChangeText={type}/>{phone===undefined&&<Notice>Write a 10-digit mobile number, or start with + and the country code.</Notice>}
 <Row><Tap label="Add this person" tone="primary" disabled={busy||!name.trim()||!phone} press={()=>void run('add_family',{request:request.current,person:name.trim(),phone})}/><Tap label="Choose a lead" disabled={busy} press={()=>pick(true)}/><Tap label="Close" hint="Close student and parent" disabled={busy} press={close}/></Row></>}</>}</View>
}
