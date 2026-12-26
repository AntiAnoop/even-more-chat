import React,{useRef} from 'react'
import DueLine,{type Scope} from './DueLine'
import {useSend} from './SendDue'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {paySetup} from './due'
import {fill} from './say'
import {paidWords,type Order} from './shop'
import {Body,Card,Heading,Muted,Notice,Row,Tap} from './ui'

type Props=Scope & {o:Order,writer:boolean,thread?:string,note:(paid:string)=>void,locked:boolean,changed:()=>void}
// How an order is paid. Asked by UPI, only recorded money makes it paid; otherwise the team writes it down.
export default function OrderPay(props:Props){
 const {client,workspace,denied,o,writer,thread,note,locked,changed}=props,{busy,problem,act}=useAction(denied),id=useRef(requestId())
 const setup=useLoad(async()=>o.due?paySetup.parse((await client.rpc('pay_setup',{workspace}).throwOnError()).data):null,workspace+!!o.due,true)
 const ask=async()=>{await act(async()=>{await client.rpc('order_due',{workspace,purchase:o.id,expected:o.version,entry:id.current,title:fill('Order *','#'+o.number)}).throwOnError()},{changed:'This order just changed. Check it and try again.'});id.current=requestId();changed()}
 if(o.due&&setup.data)return <>{!!problem&&<Notice>{problem}</Notice>}<DueLine key={o.due.id+':'+o.due.version+':'+o.due.paid+':'+o.due.claimed} {...{client,workspace,denied,writer,changed}} item={o.due} today={setup.data.today} recorder={setup.data.may_record} boss={false}/>
 {writer&&o.due.paid<o.due.amount&&<Card>{thread?<Send {...props} thread={thread} due={o.due.id}/>:<Muted>To send the QR code, open the chat, tap plus and choose the payment.</Muted>}{!o.due.paid&&<Row><Tap tone="quiet" label="Cash on delivery instead" disabled={busy||locked} press={()=>note('cod')}/></Row>}</Card>}</>
 return <Card><Heading>Payment</Heading>{!!problem&&<Notice>{problem}</Notice>}{o.due?<Muted>Loading…</Muted>:<>{writer?<Row>{paidWords.map(([to,label])=><Tap key={to} label={label} selected={o.paid===to} disabled={busy||locked} press={()=>{if(to!==o.paid)note(to)}}/>)}</Row>:<Body>{paidWords.find(p=>p[0]===o.paid)?.[1]}</Body>}
 {writer&&o.can_ask&&<Row><Tap tone="primary" label="Ask by UPI" disabled={busy||locked} press={()=>void ask()}/></Row>}<Muted>Only a note for your team. This app does not collect money.</Muted></>}</Card>
}
function Send({thread,due,changed,client,workspace}:Props & {thread:string,due:string}){
 const code=useSend({client,workspace,thread,close:()=>{},changed},changed)
 return <>{!!code.problem&&<Notice>{code.problem}</Notice>}{code.view||<Row><Tap tone="primary" label="Send QR in this chat" disabled={code.busy} press={()=>code.choose(due)}/></Row>}</>
}
