import React,{useState} from 'react'
import {MoneyField} from './DueLine'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {rewardSetup,type RewardSetup} from './reward'
import {fill} from './say'
import {money,paiseOf,typed,wholeOf} from './shop'
import {Body,Card,Field,Heading,Muted,Notice,Row,Switch,Tap} from './ui'

type Scope=Pick<Session,'client'|'workspace'>&{denied:()=>void}
// Loyalty points and refer a friend, at the bottom of Offers.
export default function Rewards({client,workspace,boss,denied}:Scope&{boss:boolean}){
 const list=useLoad(async()=>rewardSetup.parse((await client.rpc('reward_setup',{workspace}).throwOnError()).data),workspace),[editing,edit]=useState(false),s=list.data
 if(list.failed)return <Card><Heading>Points and friends</Heading><Notice>Could not load points.</Notice><Row><Tap label="Try again" hint="Load points again" press={list.reload}/></Row></Card>
 if(!s||!boss&&!s.on)return null
 if(editing)return <Edit {...{client,workspace,denied}} start={s} close={()=>edit(false)} done={()=>{edit(false);list.reload()}}/>
 return <Card><Heading>Points and friends</Heading>{s.on?<><Body raw>{fill('1 point for every * paid',money(s.spend))}</Body><Body raw>{fill('1 point is worth *',money(s.worth))}</Body>{s.minimum>1&&<Muted raw>{fill('Can be used from * points',String(s.minimum))}</Muted>}
 {s.friend>0&&<Body raw>{fill('Bring a friend: * points for both',String(s.friend))}</Body>}{!!s.totals&&<Muted raw>{fill('Points given: * · Points used: *',String(s.totals.given),String(s.totals.used))}</Muted>}</>:<Muted>Customers earn points when you record their payment, and use them for a discount later.</Muted>}
 {boss&&<Row><Tap label={s.on?'Change points':'Set up points'} press={()=>edit(true)}/></Row>}</Card>
}
function Edit({client,workspace,denied,start,close,done}:Scope&{start:RewardSetup,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),[on,turn]=useState(start.on||!start.version),[spend,pay]=useState(typed(start.spend)),[worth,value]=useState(typed(start.worth)),[least,floor]=useState(start.minimum?String(start.minimum):''),[friend,bring]=useState(start.friend?String(start.friend):'')
 useUnsaved(JSON.stringify([on,spend,worth,least,friend])!==JSON.stringify([start.on||!start.version,typed(start.spend),typed(start.worth),start.minimum?String(start.minimum):'',start.friend?String(start.friend):'']))
 const a=paiseOf(spend),b=paiseOf(worth),min=wholeOf(least,1000000),both=wholeOf(friend,1000000),good=!!a&&!!b&&a>=100&&a<=1e8&&b<=a&&min!==undefined&&both!==undefined
 const save=async()=>{if(await act(async()=>{await client.rpc('save_reward_setup',{workspace,expected:start.version,turned_on:on,spend:a,worth:b,minimum:min??0,friend_points:both??0}).throwOnError()}))done()}
 return <Card><Heading>Points and friends</Heading>{!!problem&&<Notice>{problem}</Notice>}<Switch label="Customers earn points" on={on} disabled={busy} set={turn}/>
 <MoneyField label="Amount paid for 1 point" text={spend} type={pay} busy={busy}/><MoneyField label="What 1 point is worth" text={worth} type={value} busy={busy}/>
 {!!a&&!!b&&(b>a?<Notice>A point cannot be worth more than what is paid for it.</Notice>:<Muted raw>{fill('This gives back *% of what customers pay.',String(Math.round(b/a*10000)/100))}</Muted>)}
 <Field label="Smallest number of points to use" placeholder="50" keyboardType="number-pad" maxLength={7} editable={!busy} value={least} onChangeText={floor}/>
 <Field label="Points for bringing a friend, for both" placeholder="Leave empty for none" keyboardType="number-pad" maxLength={7} editable={!busy} value={friend} onChangeText={bring}/>
 <Muted>Points count from now on, for payments your team records. They do not end by themselves.</Muted>
 <Row><Tap label="Save points" tone="primary" disabled={busy||!good} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row></Card>
}
