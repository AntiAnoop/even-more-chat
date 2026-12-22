import React,{useEffect} from 'react'
import {View} from 'react-native'
import {z} from 'zod'
import {useAction,useLoad,type Session} from './data'
import {Avatar,Body,Empty,Muted,Notice,Tap,when} from './ui'

export const allowance=z.object({allowed:z.boolean(),items:z.array(z.object({id:z.uuid(),name:z.string(),at:z.string()}))})
// Chats without an agent. Nothing for other roles, or while the owner has not allowed it.
export function useWaiting({client,workspace,role}:Session,every:number){
 const list=useLoad(async()=>role==='agent'?allowance.parse((await client.rpc('unassigned_chats',{workspace}).throwOnError()).data):null,workspace+role)
 useEffect(()=>{if(role!=='agent')return;const timer=setInterval(list.reload,every);return ()=>clearInterval(timer)},[role,every,list.reload])
 return {allowed:!!list.data?.allowed,items:list.data?.items??[],reload:list.reload}
}
export function Waiting({client,workspace,items,reload,words,opened}:Session & Omit<ReturnType<typeof useWaiting>,'allowed'> & {words:string,opened:(id:string,name:string)=>void}){
 const {busy,problem,act,warn}=useAction(reload)
 const pick=async(id:string,name:string)=>{
   let result=''
   if(await act(async()=>{result=z.enum(['yours','taken']).parse((await client.rpc('pick_up_chat',{workspace,thread:id}).throwOnError()).data)})){
     if(result==='yours')opened(id,name);else warn('Someone else picked this up.')
   }
   reload()
 }
 const shown=items.filter(t=>t.name.toLowerCase().includes(words))
 return <>{!!problem&&<View style={{paddingHorizontal:16,paddingVertical:4}}><Notice>{problem}</Notice></View>}
 {!items.length?<Empty icon="tasksLine" title="No chats are waiting" help="Chats without an agent appear here."/>:!shown.length?<Empty icon="search" title="No matches"/>:<View style={{paddingHorizontal:16,paddingVertical:4}}><Muted>Pick up a chat to read it and reply. It becomes yours.</Muted></View>}
 {shown.map(t=><View key={t.id} style={{flexDirection:'row',alignItems:'center',gap:14,minHeight:72,paddingHorizontal:16,paddingVertical:10}}><Avatar name={t.name}/>
 <View style={{flex:1,minWidth:0}}><Body strong raw>{t.name}</Body><Muted>{when(t.at)}</Muted></View>
 <Tap label="Pick up chat" hint={'Pick up chat with '+t.name} disabled={busy} press={()=>void pick(t.id,t.name)}/></View>)}</>
}
