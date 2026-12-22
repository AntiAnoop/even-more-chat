import React from 'react'
import {View,Text,Pressable,ScrollView,KeyboardAvoidingView,Platform,SafeAreaView,useWindowDimensions} from 'react-native'
import {color} from './ui'

export const wide=900
function Item({label,on,press,side,disabled}:{label:string,on:boolean,press:()=>void,side:boolean,disabled:boolean}){
 return <Pressable accessibilityRole="button" accessibilityState={{selected:on,disabled}} disabled={disabled} onPress={press}
   style={side?{minHeight:48,justifyContent:'center',paddingHorizontal:16,borderRadius:12,backgroundColor:on?color.mine:'transparent'}
   :{flex:1,minHeight:56,alignItems:'center',justifyContent:'center',borderTopWidth:3,borderColor:on?color.green:'transparent'}}>
 <Text style={{color:on?color.green:color.muted,fontWeight:on?'700':'500',fontSize:side?16:14}}>{label}</Text></Pressable>
}
type Props={name:string,status:string,tabs:string[],active:string,go:(tab:string)=>void,busy:boolean,children:React.ReactNode}
// Bottom tabs on phones, a sidebar from 900px. Same destinations on both.
export default function Shell({name,status,tabs,active,go,busy,children}:Props){
 const side=useWindowDimensions().width>=wide
 const items=tabs.map(t=><Item key={t} label={t} on={t===active} side={side} disabled={busy} press={()=>go(t)}/>)
 return <SafeAreaView style={{flex:1,width:'100%',backgroundColor:color.page}}>
 <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={{flex:1,flexDirection:side?'row':'column'}}>
 {side&&<View style={{width:230,padding:16,gap:6,backgroundColor:color.white,borderRightWidth:1,borderColor:color.line}}>
 <Text numberOfLines={2} style={{fontSize:19,fontWeight:'700',color:color.ink,padding:8}}>{name}</Text>
 <Text style={{fontSize:13,color:color.amber,paddingHorizontal:8,paddingBottom:12}}>{status}</Text>{items}</View>}
 <View style={{flex:1}}>
 {!side&&<View style={{paddingHorizontal:20,paddingVertical:12,backgroundColor:color.white,borderBottomWidth:1,borderColor:color.line}}>
 <Text numberOfLines={1} style={{fontSize:18,fontWeight:'700',color:color.ink}}>{name}</Text>
 <Text numberOfLines={1} style={{fontSize:13,color:color.amber}}>{status}</Text></View>}
 <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:side?32:16,gap:14,width:'100%',maxWidth:1100,alignSelf:'center'}}>{children}</ScrollView>
 </View>
 {!side&&<View style={{flexDirection:'row',backgroundColor:color.white,borderTopWidth:1,borderColor:color.line}}>{items}</View>}
 </KeyboardAvoidingView></SafeAreaView>
}
