import React,{useState,useEffect} from 'react'
import {View,Text,TextInput,Button,Pressable} from 'react-native'
import type {SupabaseClient} from '@supabase/supabase-js'
import {z} from 'zod'
import {stages} from './model'
import Thread from './Thread'

const inbox=z.array(z.object({thread_id:z.uuid(),lead_name:z.string().nullable(),last_inbound:z.iso.datetime({offset:true}),preview:z.string().nullable(),opted_out:z.boolean()}))
const usage=z.array(z.object({resource:z.enum(['outbound','automation']),committed:z.number().int().nonnegative(),held:z.number().int().nonnegative()}))
const roles=['agent','manager','analyst'] as const
const staff=z.array(z.object({member_id:z.uuid(),address:z.string(),member_role:z.enum(roles),team_name:z.string().nullable()}))
const leads=z.array(z.object({id:z.uuid(),name:z.string(),stage:z.enum(stages),version:z.number(),assigned:z.uuid().nullable().optional()}))
const history=z.array(z.object({id:z.uuid(),event:z.string(),occurred_at:z.string(),actor:z.uuid(),subject:z.uuid(),assigned_role:z.string().nullable(),assigned_team:z.string().nullable()}))
const card={borderWidth:1,borderColor:'#b9d5ca',padding:12,borderRadius:12,gap:8}
const heading={fontSize:19,color:'#153631',fontWeight:'600' as const}
type Member=z.infer<typeof staff>[number]
type Action=(name:string,args:Record<string,unknown>)=>void
function Choice({label,active,press,disabled}:{label:string,active:boolean,press:()=>void,disabled:boolean}){
 return <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{selected:active}} onPress={press} style={{padding:12,borderRadius:10,backgroundColor:active?'#086653':'#e6f0ed'}}>
 <Text style={{color:active?'white':'#153631'}}>{label}</Text></Pressable>
}
function Editor({person,send,busy}:{person:Member,send:Action,busy:boolean}){
 const [team,setTeam]=useState(person.team_name??'')
 const [role,setRole]=useState(person.member_role)
 const [confirm,setConfirm]=useState(false)
 return <View style={card}>
 <Text>{person.address} · {person.member_role} · {person.team_name??'No team'}</Text>
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>
 {roles.map(r=><Choice key={r} label={r} active={r===role} disabled={busy} press={()=>setRole(r)}/>)}
 </View>
 <TextInput style={card} autoCapitalize="none" editable={!busy} accessibilityLabel="Team name" placeholder="Team, e.g. north" maxLength={40} value={team} onChangeText={setTeam}/>
 <Button title="Save access" disabled={busy||(!team.trim()&&role!=='agent')||!!team.trim()&&!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(team.trim())} onPress={()=>send('set_access',{target:person.member_id,new_role:role,team_name:team})}/>
 {confirm?<><Text>Revoke access and unassign this member’s leads?</Text>
 <Button title="Confirm revocation" disabled={busy} color="#9c3022" onPress={()=>send('remove_agent',{target:person.member_id,pending:false})}/>
 <Button title="Keep member" onPress={()=>setConfirm(false)}/></>:<Button title="Revoke access" disabled={busy} onPress={()=>setConfirm(true)}/>}
 </View>
}
function Assignment({item,members,busy,send}:{item:z.infer<typeof leads>[number],members:Member[],busy:boolean,send:Action}){
 const [editing,toggle]=useState(false)
 const [target,pick]=useState(item.assigned??'')
 const current=members.find(m=>m.member_id===item.assigned)
 return <View style={{gap:6}}>
 <Text>{current?'Assigned to '+current.address:item.assigned?'Assignment needs review':'Unassigned'}</Text>
 {!editing?<Button title="Change assignment" disabled={busy} onPress={()=>toggle(true)}/>:<>
 {members.filter(m=>m.member_role==='agent').map(m=><Choice key={m.member_id} label={'Assign to '+m.address} disabled={busy} active={target===m.member_id} press={()=>pick(m.member_id)}/>)}
 <Choice label="Unassigned" disabled={busy} active={!target} press={()=>pick('')}/>
 <Button title="Save assignment" disabled={busy||target===(item.assigned??'')} onPress={()=>send('assign_lead',{lead_id:item.id,expected:item.version,assignee:target||null})}/>
 <Button title="Cancel" disabled={busy} onPress={()=>{pick(item.assigned??'');toggle(false)}}/>
 </>}
 </View>
}
type Props={client:SupabaseClient,workspace:string,role:string,busy:boolean,run:(task:()=>Promise<void>)=>Promise<void>,refresh:()=>Promise<void>}
export default function Access({client,workspace,role,busy,run,refresh}:Props){
 const owner=role==='owner'
 const pages=owner?['Leads','Inbox','Usage','Team','History']:role==='agent'||role==='manager'?['Leads','Inbox']:['Leads']
 const [threads,setThreads]=useState<z.infer<typeof inbox>>([])
 const [units,setUnits]=useState<z.infer<typeof usage>>([])
 const [page,setPage]=useState('Leads')
 const [open,show]=useState('')
 const [members,setMembers]=useState<z.infer<typeof staff>>([])
 const [items,setItems]=useState<z.infer<typeof leads>>([])
 const [events,setEvents]=useState<z.infer<typeof history>>([])
 const [loading,status]=useState('Loading…')
 const [name,edit]=useState(''),[agent,choose]=useState('')
 const [offset,skip]=useState(0)
 const [more,next]=useState(false)
 useEffect(()=>{
   let active=true
   status('Loading…')
   async function load(){
     if(page==='Inbox'){
       const {data}=await client.rpc('demo_inbox',{workspace}).throwOnError()
       if(active)setThreads(inbox.parse(data))
     }else if(page==='Usage'){
       const {data}=await client.rpc('demo_usage',{workspace}).throwOnError()
       if(active)setUnits(usage.parse(data))
     }else if(page==='History'){
       const {data}=await client.from('access_history').select('id,event,occurred_at,actor,subject,assigned_role,assigned_team').eq('tenant_id',workspace).order('occurred_at',{ascending:false}).order('id').range(offset,offset+20).throwOnError()
       if(active){const list=history.parse(data);setEvents(list.slice(0,20));next(list.length>20)}
     }else{
       if(owner){
         const {data}=await client.rpc('member_scopes',{workspace}).throwOnError()
         if(active)setMembers(staff.parse(data))
       }
       if(page==='Leads'){
         const {data}=await client.from('leads').select(owner?'id,name,stage,version,assigned':'id,name,stage,version').eq('tenant_id',workspace).order('id').range(offset,offset+20).throwOnError()
         if(active){const list=leads.parse(data);setItems(list.slice(0,20));next(list.length>20)}
       }
     }
     if(active)status('')
   }
   void load().catch(()=>{if(active)status('Could not load records. Refresh to check your access.')})
   return ()=>{active=false}
 },[workspace,page,offset,client,owner,open])
 const send:Action=(fn,args)=>void run(async()=>{
   await client.rpc(fn,{workspace,...args}).throwOnError()
   await refresh()
 })
 return <View style={{gap:12}}>
 {pages.length>1&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>
 {pages.map(label=><Choice key={label} active={page===label} label={label} disabled={busy} press={()=>{show('');if(label!==page){status('Loading…');skip(0);setPage(label)}}}/>)}
 </View>}
 {page==='Inbox'&&open?<Thread key={open} client={client} workspace={workspace} id={open} title={threads.find(t=>t.thread_id===open)?.lead_name??'Unlinked conversation'} back={()=>show('')}/>:loading?<Text>{loading}</Text>:page==='Inbox'?<>
 <Text style={heading}>Recent conversations</Text>
 <Text>Latest 50 synthetic conversations in your scope</Text>
 {!threads.length&&<Text>No conversations in your scope.</Text>}
 {threads.map(t=><View key={t.thread_id} style={card}>
 <Text style={heading}>{t.lead_name??'Unlinked conversation'}</Text>
 {t.opted_out&&<Text style={{color:'#942d20'}}>Opted out</Text>}
 <Text>{t.preview??'No message preview'}</Text>
 <Text>{new Date(t.last_inbound).toLocaleString()}</Text>
 <Button title={'Open conversation with '+(t.lead_name??'unlinked contact')} disabled={busy} onPress={()=>show(t.thread_id)}/>
 </View>)}
 </>:page==='Usage'?<>
 <Text style={heading}>Workspace usage</Text>
 <Text>Simulated units used today (UTC) and outstanding holds across all days</Text>
 {!units.length&&<Text>No usage recorded.</Text>}
 {units.map(u=><View key={u.resource} style={card}>
 <Text style={heading}>{u.resource==='outbound'?'Outbound replies':'Automation'}</Text>
 <Text>{u.committed} used today · {u.held} on hold</Text>
 </View>)}
 </>:page==='Team'?<>
 <Text style={heading}>Member access</Text>
 <Text>Use the same team name to group members. Managers can update team leads. Analysts can only read them. Agents see their assigned leads.</Text>
 {!members.length&&<Text>No members yet. Invite an agent below.</Text>}
 {members.map(person=><Editor key={person.member_id} person={person} send={send} busy={busy}/>)}
 </>:page==='History'?<>
 <Text style={heading}>Access history</Text>
 {!events.length&&<Text>No events recorded yet.</Text>}
 {events.map(e=><View style={card} key={e.id}><Text>{e.event} · {new Date(e.occurred_at).toLocaleString()}</Text>
 <Text>Actor {e.actor.slice(0,8)} · Target {e.subject.slice(0,8)}</Text>
 {e.assigned_role!==null&&<Text>{e.assigned_role} · {e.assigned_team??'No team'}</Text>}</View>)}
 </>:<>
 <Text style={heading}>Workspace leads</Text>
 {owner&&<View style={card}><Text>Assign a synthetic lead</Text>
 <TextInput style={card} editable={!busy} placeholder="Test lead name" accessibilityLabel="Test lead name" maxLength={100} value={name} onChangeText={edit}/>
 {!members.some(m=>m.member_role==='agent')&&<Text>Invite an agent before adding leads.</Text>}
 {members.filter(m=>m.member_role==='agent').map(m=><Choice key={m.member_id} active={agent===m.member_id} label={m.address} disabled={busy} press={()=>choose(m.member_id)}/>)}
 <Button disabled={busy||!name.trim()||!agent} title="Create assigned lead" onPress={()=>send('create_lead',{lead_name:name.trim(),assignee:agent})}/>
 </View>}
 {!items.length&&<Text>No leads in your scope.</Text>}
 {items.map(item=><View key={item.id} style={card}><Text>{item.name} · {item.stage}</Text>
 {owner&&<Assignment item={item} members={members} busy={busy} send={send}/>}
 {role!=='analyst'&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>
 {stages.map(s=><Choice key={s} active={item.stage===s} label={s} disabled={busy||s===item.stage} press={()=>send('move_lead',{lead_id:item.id,expected:item.version,next_stage:s})}/>)}
 </View>}</View>)}
 </>}
 {!loading&&(page==='Leads'||page==='History')&&<View style={{flexDirection:'row',justifyContent:'space-between'}}>
 {offset>0&&<Button title="Previous" onPress={()=>skip(offset-20)}/>}
 {more&&<Button title="Next" onPress={()=>skip(offset+20)}/>}
 </View>}
 </View>
}