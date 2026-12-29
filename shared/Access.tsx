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
import Properties from './Properties'
import Visits from './Visits'
import Payments from './Payments'
import Applications from './Applications'
import Courses from './Courses'
import People from './People'
import Services from './Services'
import Packages from './Packages'
import Stays from './Stays'
import Bookings from './Bookings'
import Vehicles from './Vehicles'
import Drives from './Drives'
import Tables from './Tables'
import Filings from './Filings'
import Dealers from './Dealers'
import Memberships from './Memberships'
import Quotes from './Quotes'
import Jobs from './Jobs'
import Offers from './Offers'
import Orders from './Orders'
import Assistant from './Assistant'
import Webhooks from './Webhooks'
import Duplicates from './Duplicates'
import WorkspaceData from './WorkspaceData'
import Home from './Home'
import Team,{History} from './Team'
import Usage from './Usage'
import {about as pages} from './pages'
import OwnPage from './OwnPage'
import {iconOf,ownPage} from './own'
import Sections from './Sections'
import {LayoutProvider,type Layout} from './layout'
import {keyOf,sections,pageName} from './packs'
import type {Session} from './data'
import ChatLinks from './ChatLinks'
import NoticesPage,{useNotices} from './Notices'
import {Avatar,Badge,Empty,Heading,Item,Muted,color} from './ui'

type Props=Session & {name:string,paused:boolean,without:string[],layout:Layout,relayout:(next:Layout)=>void,page:string,go:(page:string)=>void,busy:boolean,refresh:()=>void,invites:React.ReactNode,account:React.ReactNode}
const extras:Record<string,string[]>={owner:['Sections','Home','Notifications','Reports','Campaigns','Templates','Saved replies','Chat link','Automations','Meta ads','AI assistant','Properties','Courses','Applications','Staff and timings','Services','Packages','Rooms','Bookings','Vehicles','Drives and service','Table bookings','Company applications','Dealers','Site visits','Memberships','Quotes','Jobs','Payments','Offers','Products','Orders','Team','Pipeline and fields','Duplicate leads','Import and export','API keys','Webhooks','Usage','History','Data and closing'],manager:['Home','Notifications','Reports','Campaigns','Templates','Saved replies','Chat link','Automations','AI assistant','Properties','Courses','Applications','Staff and timings','Services','Packages','Rooms','Bookings','Vehicles','Drives and service','Table bookings','Company applications','Dealers','Site visits','Memberships','Quotes','Jobs','Payments','Offers','Products','Orders','Import and export'],agent:['Home','Notifications','Reports','Properties','Courses','Applications','Staff and timings','Services','Packages','Rooms','Bookings','Vehicles','Drives and service','Table bookings','Company applications','Dealers','Site visits','Memberships','Quotes','Jobs','Payments','Offers','Products','Orders','Import and export'],analyst:['Home','Notifications','Reports']}
// The menu in groups. The sections of the business come first, in the owner's order. A role sees only its own pages, and empty groups disappear.
const groups:[string,string[]][]=[['',['Home','Notifications','Reports']],['Messages',['Campaigns','Templates','Saved replies','Chat link','Automations']],['Leads',['Pipeline and fields','Duplicate leads','Import and export']],['Workspace',['Team','Usage','History','Data and closing']],['Connections',['API keys','Webhooks']]]
export default function Access({client,workspace,role,name,paused,without,layout,relayout,page,go,busy,refresh,invites,account}:Props){
 const [open,choose]=useState(''),[lead,view]=useState(''),[chat,talk]=useState(''),[unread,tell]=useState(0),[solo,full]=useState(false)
 const show=useCallback((id:string)=>{choose(id);talk('')},[])
 const shown=layout.sections.filter(s=>s.shown).map(s=>sections[s.key].page)
 const own=role==='analyst'?[]:layout.own.filter(s=>s.shown),ownOf=(e:string)=>own.find(s=>ownPage(s.id)===e)
 const about:typeof pages={...pages,...Object.fromEntries(own.map(s=>[ownPage(s.id),[iconOf(s.icon),'Your own section']]))}
 const extra=[...own.map(s=>ownPage(s.id)),...extras[role]??[]].filter(e=>!without.includes(e)&&(!keyOf(e)||shown.includes(e)))
 const business=[...layout.sections.map(s=>sections[s.key].page),...own.map(s=>ownPage(s.id))],named=(e:string)=>ownOf(e)?.name??layout.sections.find(s=>s.key===keyOf(e))?.name
 const tabs=role==='analyst'?['Leads','Tasks','More']:['Chats','Leads','Tasks','More']
 const allowed=[...tabs,...extra]
 const current=allowed.includes(page)?page:tabs[0],inner=extra.includes(current)
 const session={client,workspace,role},news=useNotices(session),count=news.data?.unread??0
 const title=(e:string)=>named(e)??(e==='Import and export'&&role!=='owner'?'Export':pageName(e,layout.category))
 const move=(tab:string)=>leaving(()=>{show('');view('');go(tab)}),place=useRef(0),wide=useWide()
 useBack(current!==tabs[0]&&(()=>move(tabs[0])),true)
 const mine=ownOf(current)
 const body=mine?<OwnPage key={mine.id} {...session} denied={refresh} section={mine}/>:current==='Sections'?<Sections {...session} denied={refresh} layout={layout} change={relayout}/>:current==='Home'?<Home {...session} go={move}/>:current==='Notifications'?<NoticesPage {...news} {...session} chat={id=>{show(id);go('Chats')}} go={move} lead={id=>{view(id);go('Leads')}}/>:current==='Pipeline and fields'?<Setup {...session} denied={refresh}/>:
 current==='Team'?<Team {...session} denied={refresh} invites={invites}/>:
 current==='Import and export'?<Transfer {...session} denied={refresh}/>:
 current==='Templates'?<Templates {...session} denied={refresh}/>:
 current==='Chat link'?<ChatLinks {...session} denied={refresh}/>:
 current==='Saved replies'?<SavedReplies {...session} denied={refresh}/>:
 current==='Campaigns'?<Campaigns {...session} denied={refresh}/>:
 current==='Automations'?<Automations {...session} denied={refresh} full={full}/>:
 current==='Reports'?<Reports {...session}/>:
 current==='API keys'?<ApiKeys {...session} denied={refresh}/>:
 current==='AI assistant'?<Assistant {...session} denied={refresh}/>:
 current==='Products'?<Products {...session} denied={refresh}/>:
 current==='Properties'?<Properties {...session} denied={refresh}/>:
 current==='Site visits'?<Visits {...session} denied={refresh}/>:
 current==='Applications'?<Applications {...session} denied={refresh}/>:
 current==='Courses'?<Courses {...session} denied={refresh}/>:current==='Staff and timings'?<People {...session} denied={refresh} category={layout.category}/>:current==='Services'?<Services {...session} denied={refresh} category={layout.category}/>:
 current==='Memberships'?<Memberships {...session} denied={refresh}/>:
 current==='Jobs'?<Jobs {...session} denied={refresh}/>:
 current==='Packages'?<Packages {...session} denied={refresh}/>:
 current==='Vehicles'?<Vehicles {...session} denied={refresh}/>:
 current==='Drives and service'?<Drives {...session} denied={refresh}/>:current==='Table bookings'?<Tables {...session} denied={refresh}/>:current==='Dealers'?<Dealers {...session} denied={refresh}/>:current==='Company applications'?<Filings {...session} denied={refresh}/>:
 current==='Bookings'?<Bookings {...session} denied={refresh}/>:
 current==='Rooms'?<Stays {...session} denied={refresh}/>:
 current==='Quotes'?<Quotes {...session} denied={refresh}/>:
 current==='Offers'?<Offers {...session} denied={refresh}/>:
 current==='Payments'?<Payments {...session} denied={refresh}/>:
 current==='Orders'?<Orders {...session} denied={refresh}/>:
 current==='Meta ads'?<Ads {...session} denied={refresh}/>:
 current==='Webhooks'?<Webhooks {...session} denied={refresh}/>:
 current==='Duplicate leads'?<Duplicates {...session} denied={refresh}/>:
 current==='Data and closing'?<WorkspaceData {...session} denied={refresh}/>:
 current==='History'?<History {...session}/>:<Usage {...session} denied={refresh}/>
 const menu=<Screen plain place={place} title="More" note={paused?'Practice mode · sending is paused':'Practice mode · nothing is sent to WhatsApp'}>
 <View style={{flexDirection:'row',alignItems:'center',gap:16,padding:16}}><Avatar name={name} size={64} icon="shop"/><View style={{flex:1,minWidth:0}}><Heading raw>{name}</Heading><Muted>{'You are the '+role}</Muted></View></View>
 {[['Your business',[...business,'Sections']] as [string,string[]],...groups].map(([name,pages])=>{const mine=pages.filter(p=>extra.includes(p));return !!mine.length&&<View key={name} style={{paddingVertical:8,borderTopWidth:1,borderColor:color.line}}>{!!name&&<View style={{paddingHorizontal:wide?20:16,paddingVertical:8}}><Text accessibilityRole="header" style={{fontSize:14,lineHeight:20,fontWeight:'500',color:color.muted}}>{say(name)}</Text></View>}
 {mine.map(e=><Item key={e} icon={about[e][0]} raw={!!named(e)} title={title(e)} detail={named(e)?say(about[e][1]):about[e][1]} selected={e===current} press={()=>{if(e!==current)leaving(()=>go(e))}} end={e==='Notifications'&&count>0?<Badge count={count}/>:undefined}/>)}</View>})}
 <View style={{padding:16}}>{account}</View></Screen>
 const inside=current==='Chats'?!!open:current==='Leads'?!!lead:inner
 return <LayoutProvider value={layout}><Shell tabs={tabs} active={inner?'More':current} busy={busy} unread={unread} news={count} inside={inside} go={move}>
 {current==='Chats'?<Inbox {...session} name={paused?name+' · Sending is paused':name} open={open} show={show} lead={chat} tell={tell} view={id=>{view(id);go('Leads')}}/>:
 current==='Leads'?<Leads {...session} denied={refresh} open={lead} show={view} message={role==='analyst'?undefined:id=>{choose('');talk(id);go('Chats')}}/>:
 current==='Tasks'?<Tasks {...session} denied={refresh} open={id=>{view(id);go('Leads')}}/>:
 <Split solo={solo&&inner} list={menu} detail={inner?<Screen key={current} broad={solo} title={title(current)} back={()=>go('More')} backLabel="Back to More">{body}</Screen>:null} empty={<Empty icon="moreLine" title="Choose a setting"/>}/>}
 <LeaveQuestion/></Shell></LayoutProvider>
}
