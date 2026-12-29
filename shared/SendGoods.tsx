import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {DayField,dayOf} from './DueLine'
import {requestId} from './crm'
import {goodDate} from './deal'
import {useUnsaved} from './leave'
import {fill} from './say'
import type {Order} from './shop'
import {dayIn} from './visit'
import {Body,Card,Field,Heading,Muted,Row,Tap,color} from './ui'

type Run=(fn:string,args:Record<string,unknown>)=>Promise<{done:boolean}>
// Goods that leave in parts. The last part marks the order as shipped.
export default function SendGoods({o,writer,busy,run}:{o:Order,writer:boolean,busy:boolean,run:Run}){
 const [open,look]=useState(false),[sure,ask]=useState(''),live=writer&&(o.state==='confirmed'||o.state==='packed')
 if(!live&&!o.parts.length)return null
 return <Card><Heading>Goods sent</Heading>{o.lines.map(l=><Row between key={l.id}><View style={{flex:1,minWidth:0}}><Body raw>{l.name}</Body></View><Muted raw>{fill('* of * sent',String(l.sent),String(l.quantity))}</Muted></Row>)}
 {o.parts.map(p=><View key={p.id} style={{gap:4,borderTopWidth:1,borderColor:color.line,paddingTop:10}}><Body strong raw>{fill(p.undone?'Part * · taken back':'Part *',String(p.n))}</Body><Body raw>{p.goods}</Body><Muted raw>{[dayOf(p.left_on),p.carrier,p.reference].filter(Boolean).join(' · ')}</Muted>
 {live&&!p.undone&&(sure===p.id?<Row><Tap tone="danger" label="Yes, take it back" disabled={busy} press={()=>void run('undo_part',{part_id:p.id}).then(()=>ask(''))}/><Tap label="Keep it" disabled={busy} press={()=>ask('')}/></Row>:<Row><Tap tone="quiet" label="Written by mistake" hint={fill('Part * was a mistake',String(p.n))} disabled={busy} press={()=>ask(p.id)}/></Row>)}</View>)}
 {live&&(open?<Part o={o} busy={busy} close={()=>look(false)} save={async v=>{if((await run('send_part',v)).done)look(false)}}/>:<Row><Tap tone="primary" label="Send goods" disabled={busy} press={()=>look(true)}/></Row>)}</Card>
}
function Part({o,busy,close,save}:{o:Order,busy:boolean,close:()=>void,save:(v:Record<string,unknown>)=>Promise<void>}){
 const id=useRef(requestId()),left=o.lines.filter(l=>l.quantity>l.sent),[first]=useState({n:Object.fromEntries(left.map(l=>[l.id,String(l.quantity-l.sent)])) as Record<string,string>,carrier:'',bill:'',day:dayIn('Asia/Kolkata')}),[f,set]=useState(first)
 useUnsaved(JSON.stringify(f)!==JSON.stringify(first))
 const amount=(l:Order['lines'][number])=>{const t=(f.n[l.id]??'').trim();return t===''||t==='0'?0:/^[1-9]\d{0,4}$/.test(t)&&Number(t)<=l.quantity-l.sent?Number(t):-1},goods=left.map(l=>({line:l.id,quantity:amount(l)})),good=goods.every(g=>g.quantity>=0)&&goods.some(g=>g.quantity>0)&&goodDate(f.day),all=good&&left.every(l=>amount(l)===l.quantity-l.sent)
 return <View style={{gap:10}}><Muted>Write how many leave now. Put 0 for what stays.</Muted>{left.map(l=><Field key={l.id} label={fill('* now, up to *',l.name,String(l.quantity-l.sent))} keyboardType="number-pad" maxLength={5} editable={!busy} value={f.n[l.id]??''} onChangeText={v=>set({...f,n:{...f.n,[l.id]:v}})}/>)}
 <Field label="Transport (optional)" maxLength={60} editable={!busy} value={f.carrier} onChangeText={carrier=>set({...f,carrier})}/><Field label="Bill or transport number (optional)" maxLength={60} editable={!busy} value={f.bill} onChangeText={bill=>set({...f,bill})}/><DayField label="Left on" text={f.day} type={day=>set({...f,day})} busy={busy}/>
 {all&&<Muted>This is everything that was left, so the order will be marked as shipped.</Muted>}<Row><Tap tone="primary" label="Save sent goods" disabled={busy||!good} press={()=>void save({part_id:id.current,goods:goods.filter(g=>g.quantity>0),carrier:f.carrier,reference:f.bill,left_on:f.day})}/><Tap label="Close" disabled={busy} press={close}/></Row></View>
}
