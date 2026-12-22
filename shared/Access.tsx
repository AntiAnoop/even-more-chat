import React,{useState} from 'react'
import Shell from './Shell'
import Inbox from './Inbox'
import Leads from './Leads'
import Tasks from './Tasks'
import Setup from './Setup'
import Team,{History,Usage} from './Team'
import type {Session} from './data'
import {Row,Tap,Title} from './ui'

type Props=Session & {name:string,page:string,go:(page:string)=>void,busy:boolean,refresh:()=>void,invites:React.ReactNode,account:React.ReactNode}
const extra=['Team','Pipeline and fields','Usage','History']
export default function Access({client,workspace,role,name,page,go,busy,refresh,invites,account}:Props){
 const [open,show]=useState(''),[lead,view]=useState('')
 const owner=role==='owner'
 const tabs=role==='analyst'?['Leads','Tasks','More']:['Inbox','Leads','Tasks','More']
 const allowed=[...tabs,...(owner?extra:[])]
 const current=allowed.includes(page)?page:tabs[0]
 const session={client,workspace,role}
 return <Shell name={name} status="Practice mode · nothing is sent to WhatsApp" tabs={tabs} active={extra.includes(current)?'More':current} busy={busy} go={tab=>{show('');view('');go(tab)}}>
 {extra.includes(current)&&<Row><Tap label="Back to More" press={()=>go('More')}/></Row>}
 {current==='Inbox'?<Inbox {...session} open={open} show={show}/>:
 current==='Leads'?<Leads {...session} denied={refresh} open={lead} show={view}/>:
 current==='Tasks'?<Tasks {...session} denied={refresh} open={id=>{view(id);go('Leads')}}/>:
 current==='Pipeline and fields'?<Setup {...session} denied={refresh}/>:
 current==='Team'?<Team {...session} denied={refresh} invites={invites}/>:
 current==='History'?<History {...session}/>:
 current==='Usage'?<Usage {...session}/>:<>
 <Title>More</Title>
 {owner&&extra.map(e=><Tap key={e} label={e} press={()=>go(e)}/>)}
 {account}</>}
 </Shell>
}
