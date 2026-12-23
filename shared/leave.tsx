import React,{useEffect,useRef,useState} from 'react'
import {Modal,View} from 'react-native'
import {useBack} from './back'
import {isWorking} from './working'
import {Card,Heading,Muted,Row,Tap} from './ui'

// Forms with something typed and not saved. Leaving one asks first.
const unsaved=new Set<object>()
let ask:((go:()=>void)=>void)|null=null
export function useUnsaved(on:boolean){
 const key=useRef({}).current
 useEffect(()=>{if(on)unsaved.add(key);return ()=>{unsaved.delete(key)}},[on,key])
}
// Something that is being saved at this moment is not lost by leaving.
export const leaving=(go:()=>void)=>{if(unsaved.size&&ask&&!isWorking())ask(go);else go()}
export function LeaveQuestion(){
 const [next,hold]=useState<(()=>void)|null>(null),stay=()=>hold(null)
 useEffect(()=>{ask=go=>hold(()=>go);return ()=>{ask=null}},[])
 useBack(!!next&&stay)
 return <Modal visible={!!next} transparent animationType="fade" onRequestClose={stay}><View style={{flex:1,alignItems:'center',justifyContent:'center',padding:24,backgroundColor:'rgba(0,0,0,.4)'}}>
 <Card style={{width:'100%',maxWidth:360,padding:20}}><Heading>Leave without saving?</Heading><Muted>What you typed here will be lost.</Muted>
 <Row><Tap tone="primary" label="Keep editing" press={stay}/><Tap tone="danger" label="Leave" press={()=>{stay();next?.()}}/></Row></Card></View></Modal>
}
