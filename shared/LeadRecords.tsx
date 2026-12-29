import React,{useState} from 'react'
import {z} from 'zod'
import {useLoad,type Session} from './data'
import {useLayout} from './layout'
import {ownRecord,type OwnRecord,type OwnSection} from './own'
import {OwnEdit,OwnLine} from './OwnPage'
import {fill} from './say'
import {Card,Heading,Muted,Notice,Row,Tap} from './ui'

type Props=Session & {lead:string,name:string,denied:()=>void,changed:()=>void}
// What the company's own sections hold about this customer.
export default function LeadRecords(props:Props){
 const {own}=useLayout(),mine=own.filter(s=>s.shown)
 return mine.length&&props.role!=='analyst'?<Records key={props.workspace+props.lead} {...props} own={mine}/>:null
}
function Records({client,workspace,role,lead,name,denied,changed,own}:Props & {own:OwnSection[]}){
 const list=useLoad(async()=>z.array(ownRecord).parse((await client.rpc('lead_records',{workspace,lead}).throwOnError()).data),workspace+lead),[editing,edit]=useState<{section:OwnSection,record:OwnRecord|null}|null>(null)
 if(editing)return <OwnEdit {...{client,workspace,denied}} section={editing.section} start={editing.record} buyer={{id:lead,name}} boss={role==='owner'||role==='manager'} close={()=>edit(null)} done={()=>{edit(null);list.reload();changed()}}/>
 return <><Card><Heading>Your own sections</Heading>{list.failed?<Notice>Could not load this section.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.length&&<Muted>Nothing here yet</Muted>}
 <Row>{own.map(s=><Tap raw key={s.id} label={fill('Add to *',s.name)} press={()=>edit({section:s,record:null})}/>)}</Row></Card>
 {(list.data??[]).map(r=>{const s=own.find(x=>x.id===r.section);return !!s&&<OwnLine key={r.id} section={s} record={r}><Row><Muted raw>{s.name}</Muted><Tap label="Open" hint={fill('Open *',r.title)} press={()=>edit({section:s,record:r})}/></Row></OwnLine>})}</>
}
