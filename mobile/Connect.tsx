import React,{useEffect,useState} from 'react'
import {ScrollView,StatusBar,View,useColorScheme} from 'react-native'
import * as SecureStore from 'expo-secure-store'
import Icon from '../shared/Icon'
import {Safe} from '../shared/safe'
import {Body,Card,Field,Heading,Muted,Notice,Pill,Tap,Title,color,paint} from '../shared/ui'
import {address} from './address'

const key='crm.test.address'
export default function Connect({open,inside}:{open:(server:string)=>void,inside:()=>void}){
 const scheme=useColorScheme();paint(scheme)
 const [text,write]=useState(''),[busy,wait]=useState(false),[problem,tell]=useState('')
 useEffect(()=>{SecureStore.getItemAsync(key).then(old=>{if(old)write(now=>now||old)},()=>{})},[])
 const connect=async()=>{
   const host=address(text)
   if(!host){tell('Type the four numbers your computer shows, for example 192.168.1.5.');return}
   wait(true);tell('')
   const stop=new AbortController(),timer=setTimeout(()=>stop.abort(),8000)
   try{
     const answer=await fetch(`http://${host}:54321/demo`,{signal:stop.signal})
     if(!answer.ok||(await answer.json()).demo!==true)throw Error('Not the demo')
     await SecureStore.setItemAsync(key,host).catch(()=>{})
     open(`http://${host}:54321`)
   }catch{tell('Could not reach the demo. Check that it is running, that both are on the same Wi-Fi, and that the numbers are right.')}
   finally{clearTimeout(timer);wait(false)}
 }
 return <Safe><StatusBar barStyle={scheme==='dark'?'light-content':'dark-content'}/><ScrollView keyboardShouldPersistTaps="handled" style={{flex:1,backgroundColor:color.page}} contentContainerStyle={{padding:20,paddingTop:72,gap:14}}>
 <View style={{alignItems:'center',gap:12,paddingBottom:8}}><View style={{width:88,height:88,borderRadius:44,alignItems:'center',justifyContent:'center',backgroundColor:color.on}}><Icon name="chats" size={42} tint={color.onInk}/></View>
 <Title>CRM Test</Title><View><Pill tone="warn" label="Test version · made-up data only"/></View></View>
 {!!problem&&<Notice>{problem}</Notice>}
 <Card><Heading>On this phone</Heading><Body>Try everything right here. You need no computer, Wi-Fi or account.</Body>
 <Tap tone="primary" label="Start" disabled={busy} press={inside}/>
 <Muted>Your changes are gone when the app closes.</Muted></Card>
 <Card><Heading>With your computer</Heading><Body>Start the demo on your computer and join the same Wi-Fi.</Body>
 <Field label="Computer address" placeholder="192.168.1.5" keyboardType="decimal-pad" autoCorrect={false} editable={!busy} value={text} onChangeText={write}/>
 <Tap label={busy?'Connecting…':'Connect'} disabled={busy||!text.trim()} press={()=>void connect()}/>
</Card>
 <Muted>Never type a real password or a real customer here.</Muted></ScrollView></Safe>
}
