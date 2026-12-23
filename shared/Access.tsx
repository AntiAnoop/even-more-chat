import React,{useCallback,useRef,useState} from 'react'
import {say} from './say'
import {Text,View} from 'react-native'
import Shell,{Screen,Split,useWide} from './Shell'
import {LeaveQuestion,leaving} from './leave'
import {useBack} from './back'
import Inbox from './Inbox'
import Leads from './Leads'
import Tasks from './Tasks'
import Setup from './Setup'
import Transfer from './Transfer'
import Templates from './Templates'
import SavedReplies from './SavedReplies'
import Campaigns from './Campaigns'
import Automations from './Automations'
import Reports from './Reports'
import ApiKeys from './ApiKeys'
import Ads from './Ads'
import Products from './Products'
import Orders from './Orders'
import Assistant from './Assistant'
import Webhooks from './Webhooks'
import Duplicates from './Duplicates'
import WorkspaceData from './WorkspaceData'
import Home from './Home'
import Team,{History} from './Team'
import Usage from './Usage'
import type {IconName} from './icons'
import type {Session} from './data'
import NoticesPage,{useNotices} from './Notices'
import {Avatar,Badge,Empty,Heading,Item,Muted,color} from './ui'

type Props=Session & {name:string,paused:boolean,without:string[],page:string,go:(page:string)=>void,busy:boolean,refresh:()=>void,invites:React.ReactNode,account:React.ReactNode}
const extras:Record<string,string[]>={owner:['Home','Notifications','Reports','Campaigns','Templates','Saved replies','Automations','Meta ads','AI assistant','Products','Orders','Team','Pipeline and fields','Duplicate leads','Import and export','API keys','Webhooks','Usage','History','Data and closing'],manager:['Home','Notifications','Reports','Campaigns','Templates','Saved replies','Automations','AI assistant','Products','Orders','Import and export'],agent:['Home','Notifications','Reports','Products','Orders','Import and export'],analyst:['Home','Notifications','Reports']}
const about:Record<string,[IconName,string]>={Home:['home','What needs attention today'],Notifications:['bell','Leads given to you and follow-ups that are due'],Reports:['reports','New leads, reply times and results'],Campaigns:['campaigns','Message many leads at once'],Templates:['templates','Reusable messages for approval'],'Saved replies':['chatsLine','Short answers to use in chats'],Automations:['bot','Chatbots and automatic follow-ups'],
 Team:['team','Members, roles and invitations'],'Pipeline and fields':['fields','Stages and what you store about leads'],'Duplicate leads':['merge','Join leads with the same number'],'Import and export':['transfer','Move leads in and out as a file'],
 'AI assistant':['spark','Suggests replies from what you teach it'],Products:['bag','What you sell, with prices and stock'],Orders:['cart','What people bought and carts they left'],
 'Meta ads':['ads','Leads from Facebook and Instagram ads'],'API keys':['key','Let your website add leads'],Webhooks:['hook','Tell other tools when something changes'],Usage:['usage','What was used today, and your limits'],History:['history','Who changed access and data'],'Data and closing':['data','Time zone, clean-up and closing']}
// The menu in groups. A role sees only its own pages, and empty groups disappear.
const groups:[string,string[]][]=[['',['Home','Notifications','Reports']],['Messages',['Campaigns','Templates','Saved replies','Automations','AI assistant','Meta ads']],['Shop',['Products','Orders']],['Leads',['Pipeline and fields','Duplicate leads','Import and export']],['Workspace',['Team','Usage','History','Data and closing']],['Connections',['API keys','Webhooks']]]
export default function Access({client,workspace,role,name,paused,without,page,go,busy,refresh,invites,account}:Props){
 const [open,choose]=useState(''),[lead,view]=useState(''),[chat,talk]=useState(''),[unread,tell]=useState(0),[solo,full]=useState(false)
 const show=useCallback((id:string)=>{choose(id);talk('')},[])
 const extra=(extras[role]??[]).filter(e=>!without.includes(e))
 const tabs=role==='analyst'?['Leads','Tasks','More']:['Chats','Leads','Tasks','More']
 const allowed=[...tabs,...extra]
 const current=allowed.includes(page)?page:tabs[0],inner=extra.includes(current)
 const session={client,workspace,role},news=useNotices(session),count=news.data?.unread??0
 const title=(e:string)=>e==='Import and export'&&role!=='owner'?'Export':e
 const move=(tab:string)=>leaving(()=>{show('');view('');go(tab)}),place=useRef(0),wide=useWide()
 useBack(current!==tabs[0]&&(()=>move(tabs[0])),true)
 const body=current==='Home'?<Home {...session} go={move}/>:current==='Notifications'?<NoticesPage {...news} go={move} lead={id=>{view(id);go('Leads')}}/>:current==='Pipeline and fields'?<Setup {...session} denied={refresh}/>:
 current==='Team'?<Team {...session} denied={refresh} invites={invites}/>:
 current==='Import and export'?<Transfer {...session} denied={refresh}/>:
 current==='Templates'?<Templates {...session} denied={refresh}/>:
 current==='Saved replies'?<SavedReplies {...session} denied={refresh}/>:
 current==='Campaigns'?<Campaigns {...session} denied={refresh}/>:
 current==='Automations'?<Automations {...session} denied={refresh} full={full}/>:
 current==='Reports'?<Reports {...session}/>:
 current==='API keys'?<ApiKeys {...session} denied={refresh}/>:
 current==='AI assistant'?<Assistant {...session} denied={refresh}/>:
 current==='Products'?<Products {...session} denied={refresh}/>:
 current==='Orders'?<Orders {...session} denied={refresh}/>:
 current==='Meta ads'?<Ads {...session} denied={refresh}/>:
 current==='Webhooks'?<Webhooks {...session} denied={refresh}/>:
 current==='Duplicate leads'?<Duplicates {...session} denied={refresh}/>:
 current==='Data and closing'?<WorkspaceData {...session} denied={refresh}/>:
 current==='History'?<History {...session}/>:<Usage {...session} denied={refresh}/>
 const menu=<Screen plain place={place} title="More" note={paused?'Practice mode · sending is paused':'Practice mode · nothing is sent to WhatsApp'}>
 <View style={{flexDirection:'row',alignItems:'center',gap:16,padding:16}}><Avatar name={name} size={64} icon="shop"/><View style={{flex:1,minWidth:0}}><Heading raw>{name}</Heading><Muted>{'You are the '+role}</Muted></View></View>
 {groups.map(([name,pages])=>{const mine=pages.filter(p=>extra.includes(p));return !!mine.length&&<View key={name} style={{paddingVertical:8,borderTopWidth:1,borderColor:color.line}}>{!!name&&<View style={{paddingHorizontal:wide?20:16,paddingVertical:8}}><Text accessibilityRole="header" style={{fontSize:14,lineHeight:20,fontWeight:'500',color:color.muted}}>{say(name)}</Text></View>}
 {mine.map(e=><Item key={e} icon={about[e][0]} title={title(e)} detail={about[e][1]} selected={e===current} press={()=>{if(e!==current)leaving(()=>go(e))}} end={e==='Notifications'&&count>0?<Badge count={count}/>:undefined}/>)}</View>})}
 <View style={{padding:16}}>{account}</View></Screen>
 const inside=current==='Chats'?!!open:current==='Leads'?!!lead:inner
 return <Shell tabs={tabs} active={inner?'More':current} busy={busy} unread={unread} news={count} inside={inside} go={move}>
 {current==='Chats'?<Inbox {...session} name={paused?name+' · Sending is paused':name} open={open} show={show} lead={chat} tell={tell} view={id=>{view(id);go('Leads')}}/>:
 current==='Leads'?<Leads {...session} denied={refresh} open={lead} show={view} message={role==='analyst'?undefined:id=>{choose('');talk(id);go('Chats')}}/>:
 current==='Tasks'?<Tasks {...session} denied={refresh} open={id=>{view(id);go('Leads')}}/>:
 <Split solo={solo&&inner} list={menu} detail={inner?<Screen key={current} broad={solo} title={title(current)} back={()=>go('More')} backLabel="Back to More">{body}</Screen>:null} empty={<Empty icon="moreLine" title="Choose a setting"/>}/>}
 <LeaveQuestion/></Shell>
}
