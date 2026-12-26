import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {requestId} from './crm'
import {useAction,useLoad,type Session} from './data'
import {useUnsaved} from './leave'
import {pointWords,wallet} from './reward'
import {fill,say} from './say'
import {money,wholeOf} from './shop'
import {Body,Card,Field,Heading,Muted,Notice,Row,Tap,when} from './ui'

type Scope=Pick<Session,'client'|'workspace'|'role'>&{denied:()=>void,lead:string}
const answers:Record<string,string>={unknown:'No customer has this code. Check it with the customer.',same:'This code belongs to the same customer, or they brought each other.',old:'This customer has paid before, so nobody can bring them any more.',already:'Another friend is already saved here.'}
// The points of one customer. Hidden while points are off and there are none.
export default function LeadRewards({client,workspace,role,denied,lead}:Scope){
 const list=useLoad(async()=>wallet.parse((await client.rpc('lead_rewards',{workspace,lead}).throwOnError()).data),workspace+lead,true),{busy,problem,act,warn}=useAction(denied),[doing,open]=useState<''|'use'|'add'|'friend'>(''),d=list.data
 if(!d||!d.on&&!d.entries.length)return null
 const boss=role==='owner'||role==='manager',writer=role!=='analyst',done=()=>{open('');list.reload()}
 const remove=async()=>{await act(async()=>{await client.rpc('remove_friend',{workspace,lead}).throwOnError()});list.reload()}
 return <Card><Row between><Heading>Points</Heading><Body strong raw>{String(d.points)}</Body></Row>{!!problem&&<Notice>{problem}</Notice>}
 {d.on&&<Muted raw>{fill('Worth *',money(Math.max(0,d.points)*d.worth))}</Muted>}
 {d.on&&d.friend>0&&<Muted raw>{fill('Code to bring a friend: *',d.code)+(d.brought?' · '+fill('Friends brought: *',String(d.brought)):'')}</Muted>}
 {!!d.by&&<Row between><Body raw>{d.by.name?fill('Brought by *',d.by.name):say('Brought by another customer')}</Body>{writer&&!d.by.done&&<Tap tone="quiet" label="Remove" hint="Remove the friend" disabled={busy} press={()=>void remove()}/>}</Row>}
 {!!d.by&&!d.by.done&&<Muted>Both get their points after the first payment.</Muted>}
 {doing==='use'||doing==='add'?<Change key={doing} {...{client,workspace,lead,denied}} add={doing==='add'} have={d.points} worth={d.worth} minimum={d.minimum} close={()=>open('')} done={done}/>:
 doing==='friend'?<Friend busy={busy} close={()=>open('')} save={async code=>{let state='';if(await act(async()=>{state=z.string().parse((await client.rpc('set_friend',{workspace,lead,friend_code:code}).throwOnError()).data)})){if(state==='saved')done();else warn(answers[state]??answers.unknown)}}}/>:
 d.on&&writer&&<Row>{d.points>0&&d.points>=d.minimum&&<Tap label="Use points" press={()=>open('use')}/>}{boss&&<Tap label="Give points" press={()=>open('add')}/>}{d.friend>0&&!d.by&&d.fresh&&<Tap label="Add friend's code" press={()=>open('friend')}/>}</Row>}
 {d.entries.slice(0,5).map(e=><View key={e.id}><Row between><Body>{pointWords[e.kind]}</Body><Body strong raw>{(e.points>0?'+':'−')+Math.abs(e.points)}</Body></Row><Muted raw>{[e.note,when(e.at)].filter(Boolean).join(' · ')}</Muted></View>)}</Card>
}
function Change({client,workspace,lead,denied,add,have,worth,minimum,close,done}:Omit<Scope,'role'>&{add:boolean,have:number,worth:number,minimum:number,close:()=>void,done:()=>void}){
 const {busy,problem,act}=useAction(denied),id=useRef(requestId()),[text,type]=useState(add?'':String(have)),[note,write]=useState(''),n=wholeOf(text,1000000),good=!!n&&(add||n>=minimum&&n<=have)
 useUnsaved(!!note||add&&!!text)
 const save=async()=>{if(await act(async()=>{await client.rpc('change_points',{workspace,lead,reward:id.current,points:add?n:-n!,reason:note.trim()}).throwOnError()}))done()}
 return <>{!!problem&&<Notice>{problem}</Notice>}<Field label={add?'Points to give':'Points to use'} keyboardType="number-pad" maxLength={7} editable={!busy} value={text} onChangeText={type}/>
 {!add&&(good?<Notice tone="warn">{fill('Give a discount of * on the order or bill yourself. This only takes the points away.',money(n!*worth))}</Notice>:<Muted raw>{fill('Between * and *',String(Math.max(1,minimum)),String(have))}</Muted>)}
 <Field label="What for" placeholder={add?'Birthday gift':'Order 12'} maxLength={80} editable={!busy} value={note} onChangeText={write}/>
 <Row><Tap tone="primary" label={add?'Save points':'Take points away'} disabled={busy||!good} press={()=>void save()}/><Tap label="Cancel" disabled={busy} press={close}/></Row></>
}
function Friend({busy,close,save}:{busy:boolean,close:()=>void,save:(code:string)=>Promise<void>}){
 const [code,type]=useState('');useUnsaved(!!code)
 return <><Field label="Code of the friend who sent them" placeholder="A1B2C3D" autoCapitalize="characters" maxLength={7} editable={!busy} value={code} onChangeText={type}/><Row><Tap tone="primary" label="Save friend" disabled={busy||!/^[0-9a-f]{7}$/i.test(code.trim())} press={()=>void save(code.trim())}/><Tap label="Cancel" disabled={busy} press={close}/></Row></>
}
