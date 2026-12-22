import React,{useState} from 'react'
import Shell from './Shell'
import Inbox from './Inbox'
import Leads from './Leads'
import Tasks from './Tasks'
import Setup from './Setup'
import Transfer from './Transfer'
import Templates from './Templates'
import Campaigns from './Campaigns'
import Automations from './Automations'
import Reports from './Reports'
import ApiKeys from './ApiKeys'
import Webhooks from './Webhooks'
import Duplicates from './Duplicates'
import WorkspaceData from './WorkspaceData'
import Team,{History,Usage} from './Team'
import type {Session} from './data'
import {Row,Tap,Title} from './ui'

type Props=Session & {name:string,paused:boolean,page:string,go:(page:string)=>void,busy:boolean,refresh:()=>void,invites:React.ReactNode,account:React.ReactNode}
const extras:Record<string,string[]>={owner:['Reports','Campaigns','Templates','Automations','Team','Pipeline and fields','Duplicate leads','Import and export','API keys','Webhooks','Usage','History','Data and closing'],manager:['Reports','Campaigns','Templates','Automations','Import and export'],agent:['Reports','Import and export'],analyst:['Reports']}
export default function Access({client,workspace,role,name,paused,page,go,busy,refresh,invites,account}:Props){
 const [open,show]=useState(''),[lead,view]=useState('')
 const extra=extras[role]??[]
 const tabs=role==='analyst'?['Leads','Tasks','More']:['Chats','Leads','Tasks','More']
 const allowed=[...tabs,...extra]
 const current=allowed.includes(page)?page:tabs[0]
 const session={client,workspace,role}
 return <Shell name={name} status={paused?'Practice mode · sending is paused':'Practice mode · nothing is sent to WhatsApp'} tabs={tabs} active={extra.includes(current)?'More':current} busy={busy} go={tab=>{show('');view('');go(tab)}}>
 {extra.includes(current)&&<Row><Tap label="Back to More" press={()=>go('More')}/></Row>}
 {current==='Chats'?<Inbox {...session} open={open} show={show}/>:
 current==='Leads'?<Leads {...session} denied={refresh} open={lead} show={view}/>:
 current==='Tasks'?<Tasks {...session} denied={refresh} open={id=>{view(id);go('Leads')}}/>:
 current==='Pipeline and fields'?<Setup {...session} denied={refresh}/>:
 current==='Team'?<Team {...session} denied={refresh} invites={invites}/>:
 current==='Import and export'?<Transfer {...session} denied={refresh}/>:
 current==='Templates'?<Templates {...session} denied={refresh}/>:
 current==='Campaigns'?<Campaigns {...session} denied={refresh}/>:
 current==='Automations'?<Automations {...session} denied={refresh}/>:
 current==='Reports'?<Reports {...session}/>:
 current==='API keys'?<ApiKeys {...session} denied={refresh}/>:
 current==='Webhooks'?<Webhooks {...session} denied={refresh}/>:
 current==='Duplicate leads'?<Duplicates {...session} denied={refresh}/>:
 current==='Data and closing'?<WorkspaceData {...session} denied={refresh}/>:
 current==='History'?<History {...session}/>:
 current==='Usage'?<Usage {...session}/>:<>
 <Title>More</Title>
 {extra.map(e=><Tap key={e} label={e==='Import and export'&&role!=='owner'?'Export':e} press={()=>go(e)}/>)}
 {account}</>}
 </Shell>
}
