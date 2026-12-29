import React from 'react'
import {z} from 'zod'
import {useAction,useLoad,type Session} from './data'
import {say} from './say'
import {Card,Choice,Heading,Muted,Notice,Switch} from './ui'

const settings=z.object({wait:z.number().nullable(),summary:z.boolean(),version:z.number()})
const waits:[string,string][]=[['','Off'],['15','After 15 minutes'],['30','After 30 minutes'],['60','After 1 hour'],['180','After 3 hours'],['1440','After 1 day']]
// Only the owner chooses. The warnings go to whoever has the chat, and to owners and managers.
export default function AlertSettings({client,workspace,changed}:Pick<Session,'client'|'workspace'>&{changed:()=>void}){
 const list=useLoad(async()=>settings.parse((await client.rpc('alert_settings',{workspace}).throwOnError()).data),workspace),{busy,problem,act}=useAction(changed),s=list.data
 const save=async(wait:number|null,summary:boolean)=>{await act(async()=>{await client.rpc('save_alerts',{workspace,expected:s!.version,wait_minutes:wait,summary}).throwOnError()});list.reload();changed()}
 return <Card><Heading>What to tell you</Heading>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load this setting.</Notice>:!s?<Muted>Loading…</Muted>:<>
 <Choice label="Warn when nobody has replied" value={s.wait===null?'':String(s.wait)} options={waits.map(([id,name])=>[id,say(name)] as [string,string])} disabled={busy} pick={v=>void save(v?Number(v):null,s.summary)}/>
 <Muted>The person who has the chat is warned, and so are you and your managers. A reply from the bot does not count.</Muted>
 <Switch label="Daily summary at 9 am" help="A notification with a link to yesterday's numbers on Home. Your managers get it too." on={s.summary} disabled={busy} set={on=>void save(s.wait,on)}/></>}</Card>
}
