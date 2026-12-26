import React,{useCallback,useEffect} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import type {IconName} from './icons'
import AlertSettings from './AlertSettings'
import {dayOf} from './DueLine'
import {useLoad,type Session} from './data'
import {Badge,Card,Empty,Item,Muted,Notice,Row,Tap,when} from './ui'
import {say} from './say'

const kinds=['due','assigned','campaign','limit','waiting','summary'] as const
const notices=z.object({unread:z.number(),now:z.string(),items:z.array(z.object({kind:z.enum(kinds),id:z.uuid(),lead:z.uuid().nullable(),text:z.string(),at:z.iso.datetime({offset:true}),new:z.boolean()}))})
type Notices=z.infer<typeof notices>
const every=30000
const heads:Record<typeof kinds[number],[IconName,string]>={due:['clock','Follow-up is due'],assigned:['leads','A lead was given to you'],campaign:['campaigns','Campaign finished'],limit:['usage','Answer about your limit'],waiting:['alert','No reply yet'],summary:['reports','Daily summary']}
const told=(n:Notices['items'][number])=>n.kind==='limit'?say(n.text==='approved'?'Approved':'Declined'):n.kind==='summary'?dayOf(n.text):n.text||say('Chat without a lead')
// One list for the badge and the page. A failure only hides the badge; the page explains it.
export function useNotices({client,workspace}:Pick<Session,'client'|'workspace'>){
 const list=useLoad(async()=>notices.parse((await client.rpc('my_notices',{workspace}).throwOnError()).data),workspace),{reload}=list
 useEffect(()=>{const timer=setInterval(reload,every);return ()=>clearInterval(timer)},[reload])
 const seen=useCallback(async(upto:string)=>{const {error}=await client.rpc('see_notices',{workspace,upto});if(!error)reload()},[client,workspace,reload])
 return {...list,seen}
}
export default function NoticesPage({client,workspace,role,data,failed,reload,seen,go,lead,chat}:Session&{chat:(id:string)=>void,data:Notices|null,failed:boolean,reload:()=>void,seen:(upto:string)=>Promise<void>,go:(page:string)=>void,lead:(id:string)=>void}){
 const open=(n:Notices['items'][number])=>n.kind==='waiting'?chat(n.id):n.lead?lead(n.lead):go(n.kind==='campaign'?'Campaigns':n.kind==='summary'?'Home':'Usage')
 return <>{failed?<><Notice>Could not load notifications. Refresh to check your access.</Notice><Row><Tap label="Try again" press={reload}/></Row></>:!data?<Muted>Loading…</Muted>:!data.items.length?<Empty icon="bell" title="No notifications" help="Leads given to you and follow-ups that are due appear here."/>:<>
 <Row between><Muted>{data.unread?data.unread+' new':'All read'}</Muted>{!!data.unread&&<Tap tone="quiet" label="Mark all as read" press={()=>void seen(data.now)}/>}</Row>
 <Card style={{padding:0,paddingVertical:8,gap:0}}>{data.items.map(n=><Item key={n.kind+n.id} icon={heads[n.kind][0]} title={heads[n.kind][1]} label={`${say(heads[n.kind][1])}: ${told(n)}${n.new?', '+say('new'):''}`} detail={<Muted raw lines={1}>{told(n)}</Muted>} fresh={n.new} press={()=>open(n)}
  end={<View style={{alignItems:'flex-end',gap:4}}><Muted>{when(n.at)}</Muted>{n.new&&<Badge count={1}/>}</View>}/>)}</Card></>}
 {role==='owner'&&<AlertSettings key={workspace} client={client} workspace={workspace} changed={reload}/>}
 <Muted>Shown inside the app. Pop-ups on your phone come once the app is online.</Muted></>
}
