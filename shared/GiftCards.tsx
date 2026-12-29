import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {DayField,MoneyField,dayOf} from './DueLine'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {goodDate} from './deal'
import {giftCode,giftList,giftStates,type GiftCard} from './gift'
import {useUnsaved} from './leave'
import {useTyped} from './Order'
import {fill} from './say'
import {money,paiseOf} from './shop'
import {LeadPicker,type Buyer} from './Units'
import {Body,Card,Field,Heading,Muted,Notice,Pill,Row,Search,Tap,when} from './ui'
import {addDays} from './visit'

type Scope=Pick<Session,'client'|'workspace'>&{denied:()=>void}
// Gift cards, at the bottom of Offers. Staff without that role find a card by its whole code.
export default function GiftCards({client,workspace,boss,denied}:Scope&{boss:boolean}){
 const {text,type,search}=useTyped(),[adding,add]=useState(false),list=useLoad(async()=>giftList.parse((await client.rpc('list_gift_cards',{workspace,search}).throwOnError()).data),workspace+search),d=list.data
 if(adding&&d)return <New {...{client,workspace,denied}} today={d.today} close={()=>add(false)} done={()=>{add(false);list.reload()}}/>
 return <><Card><Row between><Heading>Gift cards</Heading>{!!d?.owed&&<Muted raw>{fill('* still to be used',money(d.owed))}</Muted>}</Row>
 <Search label="Search gift cards" placeholder={boss?'Code or name':'The whole code'} maxLength={60} value={text} onChangeText={type}/>{d?.may_use&&<Row><Tap label="New gift card" press={()=>add(true)}/></Row>}
 {list.failed?<Notice>Could not load gift cards.</Notice>:!d?<Muted>Loading…</Muted>:!d.cards.length&&<Muted>{search?'No matches':boss?'Sell a card with a balance. The customer uses it in parts until its last day.':'Type the code of the customer to see the balance.'}</Muted>}</Card>
 {d?.cards.map(c=><One key={c.id} {...{client,workspace,denied,boss}} card={c} user={d.may_use} changed={list.reload}/>)}</>
}
function One({client,workspace,denied,boss,card:c,user,changed}:Scope&{boss:boolean,card:GiftCard,user:boolean,changed:()=>void}){
 const {busy,problem,act}=useAction(denied),[doing,go]=useState<''|'use'|'stop'>(''),[amount,type]=useState(''),[note,write]=useState(''),id=useRef(requestId()),n=paiseOf(amount),[word,tone]=giftStates[c.state],live=c.state==='live'
 useUnsaved(doing==='use'&&(!!amount||!!note))
 const run=async(fn:string,args:object)=>{if(await act(async()=>{await client.rpc(fn,{workspace,...args}).throwOnError()},{changed:'This gift card just changed. Check it and try again.'})){go('');type('');write('');id.current=requestId()}changed()}
 return <Card><Row between><Body strong raw>{giftCode(c.code)}</Body><Pill label={word} tone={tone}/></Row><Body raw>{fill('* left of *',money(c.left),money(c.amount))}</Body>
 <Muted raw>{[c.for_name&&fill('For *',c.for_name),c.buyer&&fill('Bought by *',c.buyer),fill('Last date: *',dayOf(c.ends_on))].filter(Boolean).join(' · ')}</Muted>{!!problem&&<Notice>{problem}</Notice>}
 {c.uses.map(u=><Row key={u.id} between><View style={{flex:1,minWidth:0}}><Body raw>{'−'+money(u.amount)+(u.note?' · '+u.note:'')}</Body><Muted>{u.undone?'Taken back':when(u.at)}</Muted></View>{user&&!u.undone&&<Tap tone="quiet" label="Take back" hint={fill('Take back the use of *',money(u.amount))} disabled={busy} press={()=>void run('undo_gift_use',{gift_use:u.id})}/>}</Row>)}
 {doing==='use'?<><MoneyField label="Amount to use" text={amount} type={type} busy={busy}/>{!!n&&n>c.left&&<Notice>{fill('Only * is left on this card.',money(c.left))}</Notice>}<Field label="What for" placeholder="Bill 12" maxLength={80} editable={!busy} value={note} onChangeText={write}/>
  <Row><Tap tone="primary" label="Take from the card" disabled={busy||!n||n>c.left} press={()=>void run('use_gift_card',{card:c.id,gift_use:id.current,amount:n,reason:note.trim()})}/><Tap label="Cancel" disabled={busy} press={()=>go('')}/></Row></>:
 doing==='stop'?<><Notice tone="warn">Stop this gift card? Nobody can use what is left on it. This cannot be changed back.</Notice><Row><Tap tone="danger" label="Yes, stop the card" disabled={busy} press={()=>void run('stop_gift_card',{card:c.id})}/><Tap label="Keep it" disabled={busy} press={()=>go('')}/></Row></>:
 live&&(user||boss)&&<Row>{user&&<Tap label="Use card" hint={fill('Use the card *',giftCode(c.code))} press={()=>go('use')}/>}{boss&&<Tap tone="quiet" label="Stop card" hint={fill('Stop the card *',giftCode(c.code))} press={()=>go('stop')}/>}</Row>}</Card>
}
function New({client,workspace,denied,today,close,done}:Scope&{today:string,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(requestId()),[amount,type]=useState(''),[name,call]=useState(''),[last,end]=useState(addDays(today,365)),[buyer,choose]=useState<Buyer|null>(null),n=paiseOf(amount)
 useUnsaved(!!amount||!!name||!!buyer)
 const save=async()=>{if(await act(async()=>{await client.rpc('add_gift_card',{workspace,card:id.current,amount:n,for_name:name.trim(),ends_on:last,buyer:buyer?.id??null}).throwOnError()}))done()}
 return <Card><Heading>New gift card</Heading>{!!problem&&<Notice>{problem}</Notice>}<MoneyField label="Amount on the card" text={amount} type={type} busy={busy}/><Field label="Who is it for? (optional)" placeholder="Riya" maxLength={60} editable={!busy} value={name} onChangeText={call}/>
 <DayField label="Last day to use it" text={last} type={end} busy={busy}/>{goodDate(last)&&last<today&&<Notice>The last day is already over.</Notice>}
 <Body strong>Who bought it? (optional)</Body>{buyer?<Row between><Body raw>{buyer.name}</Body><Tap tone="quiet" label="Change" hint="Choose another lead" disabled={busy} press={()=>choose(null)}/></Row>:<LeadPicker client={client} workspace={workspace} choose={choose}/>}
 <Muted>You can send the card in a chat with the person who bought it. Record what they paid for it in Payments as usual.</Muted>
 <Row><Tap tone="primary" label="Make gift card" disabled={busy||!n||n<100||n>1e9||!goodDate(last)||last<today} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
