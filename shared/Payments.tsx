import React,{useState} from 'react'
import DueLine from './DueLine'
import {useTyped} from './Order'
import {Chips,useBar} from './Shell'
import {useAction,useLoad,type Session} from './data'
import {dueList,paySetup,type PaySetup} from './due'
import {useUnsaved} from './leave'
import {fill} from './say'
import {money} from './shop'
import {Body,Card,Empty,Field,Heading,Muted,Notice,Row,Search,Switch,Tap} from './ui'

const views=[['open','To collect'],['overdue','Overdue'],['claimed','Check bank'],['paid','Paid'],['refunds','Refunds']] as const
export default function Payments({client,workspace,role,denied}:Session & {denied:()=>void}){
 const {text,type,search}=useTyped(),[which,see]=useState<string>('open'),[skip,turn]=useState(0),[editing,edit]=useState(false)
 const setup=useLoad(async()=>paySetup.parse((await client.rpc('pay_setup',{workspace}).throwOnError()).data),workspace)
 const key=[workspace,which,search,skip].join('|'),list=useLoad(async()=>dueList.parse((await client.rpc('list_dues',{workspace,which,search,skip}).throwOnError()).data),key)
 const refresh=()=>{setup.reload();list.reload()}
 useBar({refresh,refreshLabel:'Refresh payments'})
 if(setup.failed||list.failed)return <><Notice>Could not load payments.</Notice><Row><Tap label="Try again" hint="Load payments again" press={refresh}/></Row></>
 if(!setup.data)return <Muted>Loading…</Muted>
 const s=setup.data,sums=list.data?.sums,data=list.of===key?list.data:null
 if(editing)return <Setup {...{client,workspace,denied}} start={s} close={()=>edit(false)} done={()=>{edit(false);refresh()}}/>
 return <>
 {!s.enabled&&<Card><Heading>Ask customers to pay by UPI</Heading><Muted>{role==='owner'?'Add your UPI ID. The money goes straight to you, never through this app.':'The owner has not added a UPI ID yet.'}</Muted>{role==='owner'&&<Row><Tap label="Set up UPI" tone="primary" press={()=>edit(true)}/></Row>}</Card>}
 {!!sums&&<Card><Row between><Body>Still to collect</Body><Body strong raw>{money(sums.open)}</Body></Row><Row between><Body>Overdue</Body><Body strong raw>{money(sums.overdue)}</Body></Row><Row between><Body>Received</Body><Body strong raw>{money(sums.received)}</Body></Row>{sums.refunds>0&&<Row between><Body>To refund</Body><Body strong raw>{money(sums.refunds)}</Body></Row>}
 {sums.claimed>0&&<Muted raw>{fill('Customers who say they paid: *',String(sums.claimed))}</Muted>}{s.enabled&&role==='owner'&&<Row between><Muted raw>{s.payee+' · '+s.vpa}</Muted><Tap label="UPI settings" press={()=>edit(true)}/></Row>}</Card>}
 <Search label="Search payments" value={text} onChangeText={t=>{type(t);turn(0)}}/>
 <Chips>{views.map(([id,label])=><Tap key={id} label={label} hint={'Show payments: '+label} selected={which===id} press={()=>{see(id);turn(0)}}/>)}</Chips>
 {!data?<Muted>Loading…</Muted>:!data.dues.length?<Empty title="No payments here" help="Add a payment from a lead or a chat."/>:data.dues.slice(0,50).map(d=><DueLine key={d.id+':'+d.version+':'+d.paid+':'+d.refunds} {...{client,workspace,denied}} item={d} named today={s.today} writer={role!=='analyst'} recorder={s.may_record} boss={role==='owner'||role==='manager'} changed={list.reload}/>)}
 {!!data&&(skip>0||data.dues.length>50)&&<Row>{skip>0&&<Tap label="Previous" press={()=>turn(skip-50)}/>}{data.dues.length>50&&<Tap label="Next" press={()=>turn(skip+50)}/>}</Row>}</>
}
function Setup({client,workspace,denied,start,close,done}:Pick<Session,'client'|'workspace'> & {denied:()=>void,start:PaySetup,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),[payee,name]=useState(start.payee??''),[id,type]=useState((start.vpa??'').split('@')[0]),[on,turn]=useState(start.version===null||start.enabled)
 useUnsaved(payee!==(start.payee??'')||id!==(start.vpa??'').split('@')[0])
 const clean=id.trim().toLowerCase(),good=/^[a-z0-9][a-z0-9.-]{1,38}$/.test(clean)
 const save=async()=>{if(await act(async()=>{await client.rpc('save_pay_setup',{workspace,expected:start.version,payee:payee.trim(),vpa:clean+'@practice',enabled:on}).throwOnError()}))done()}
 return <Card><Heading>UPI settings</Heading><Muted>Practice mode: the ID always ends in @practice, so nobody can pay by mistake. Do not write your real UPI ID yet.</Muted>
 {!!problem&&<Notice>{problem}</Notice>}
 <Field label="Name the customer sees" maxLength={50} editable={!busy} value={payee} onChangeText={name}/><Field label="Practice UPI ID" autoCapitalize="none" autoCorrect={false} maxLength={39} editable={!busy} value={id} onChangeText={type}/>
 {clean!==''&&(good?<Muted raw>{clean+'@practice'}</Muted>:<Notice>Use letters, numbers, dots and dashes, without @.</Notice>)}
 {start.vpa!==null&&good&&clean+'@practice'!==start.vpa&&<Notice tone="warn">Requests already sent keep the old ID. They are marked so you can send them again.</Notice>}
 <Switch label="Ask for payments" help="Turning this off stops new requests. What was recorded stays." on={on} disabled={busy} set={turn}/>
 <Row><Tap label="Save UPI settings" tone="primary" disabled={busy||!payee.trim()||!good} press={()=>void save()}/><Tap label="Close" disabled={busy} press={close}/></Row></Card>
}
