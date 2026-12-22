import React,{useState} from 'react'
import {View,Text,Pressable,TextInput,type TextInputProps,type ViewStyle} from 'react-native'
import Icon from './Icon'
import type {IconName} from './icons'

// One palette and one set of controls for web and phones. Familiar chat-app look, own artwork.
const light={ink:'#0a0a0a',muted:'#5b6368',green:'#147a4a',accent:'#1daa61',onGreen:'#ffffff',on:'#d9fdd3',onInk:'#15603e',soft:'#f0eeeb',mine:'#d9fdd3',line:'#e9e7e4',page:'#f7f5f3',white:'#ffffff',them:'#ffffff',wall:'#f5f1eb',field:'#84898c',red:'#b3261e',redSoft:'#fdecea',amber:'#7a5200',amberSoft:'#fff3d1'}
const dark:typeof light={ink:'#f0f2f3',muted:'#b1b8bc',green:'#21c063',accent:'#21c063',onGreen:'#0a0a0a',on:'#103529',onInk:'#d9fdd3',soft:'#2a2c2d',mine:'#144d37',line:'#2c2f30',page:'#0b0c0c',white:'#161717',them:'#282a2b',wall:'#121313',field:'#7d8488',red:'#ff9a90',redSoft:'#3b1d1b',amber:'#f2c35c',amberSoft:'#3a2e12'}
export const color={...light}
// Called by Root before each render, so every screen drawn below it uses the phone's light or dark setting.
export const paint=(scheme:string|null|undefined)=>{Object.assign(color,scheme==='dark'?dark:light)}
type Tone='primary'|'soft'|'danger'|'quiet'
const tones=():Record<Tone,[string,string]>=>({primary:[color.green,color.onGreen],soft:[color.soft,color.ink],danger:[color.redSoft,color.red],quiet:['transparent',color.green]})
export const ripple=()=>({color:color.line})
export function Tap({label,press,tone='soft',disabled=false,selected,hint,style}:{label:string,press:()=>void,tone?:Tone,disabled?:boolean,selected?:boolean,hint?:string,style?:ViewStyle}){
 const [back,front]=selected?[color.on,color.onInk]:tones()[tone]
 return <Pressable accessibilityRole="button" accessibilityLabel={hint??label} accessibilityState={{disabled,selected}} disabled={disabled} onPress={press} hitSlop={4} android_ripple={ripple()}
   style={({pressed})=>[{minHeight:44,justifyContent:'center',alignItems:'center',paddingHorizontal:18,borderRadius:22,overflow:'hidden',backgroundColor:back,opacity:disabled&&!selected?.45:pressed?.75:1},style]}>
 <Text style={{color:front,fontWeight:'600',fontSize:15,textAlign:'center'}}>{label}</Text></Pressable>
}
export function IconTap({icon,label,press,disabled=false,tint,back='transparent',size=44}:{icon:IconName,label:string,press:()=>void,disabled?:boolean,tint?:string,back?:string,size?:number}){
 return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled} onPress={press} android_ripple={{...ripple(),borderless:true,radius:size/2}}
   style={({pressed})=>({width:size,height:size,borderRadius:size/2,alignItems:'center',justifyContent:'center',backgroundColor:back,opacity:disabled?.4:pressed?.6:1})}><Icon name={icon} tint={tint??color.ink}/></Pressable>
}
export function Card({children,style}:{children:React.ReactNode,style?:ViewStyle}){
 return <View style={[{backgroundColor:color.white,borderRadius:16,padding:16,gap:12},style]}>{children}</View>
}
export function Title({children}:{children:React.ReactNode}){
 return <Text accessibilityRole="header" style={{fontSize:22,fontWeight:'700',color:color.ink}}>{children}</Text>
}
export function Heading({children}:{children:React.ReactNode}){
 return <Text accessibilityRole="header" style={{fontSize:17,fontWeight:'600',color:color.ink}}>{children}</Text>
}
// Text cleared by retention or erasure is stored as a marker.
export const cleared=(text:string)=>text==='[removed]'||text==='[erased]'?'Message text removed':text
export function Body({children,strong=false}:{children:React.ReactNode,strong?:boolean}){
 return <Text style={{fontSize:16,color:color.ink,fontWeight:strong?'600':'400'}}>{children}</Text>
}
export function Muted({children,lines}:{children:React.ReactNode,lines?:number}){
 return <Text numberOfLines={lines} style={{fontSize:14,color:color.muted}}>{children}</Text>
}
export function Pill({label,tone='good'}:{label:string,tone?:'good'|'warn'|'bad'}){
 const [back,front]=tone==='bad'?[color.redSoft,color.red]:tone==='warn'?[color.amberSoft,color.amber]:[color.on,color.onInk]
 return <View style={{backgroundColor:back,borderRadius:99,paddingHorizontal:10,paddingVertical:3,alignSelf:'flex-start'}}>
 <Text style={{color:front,fontSize:12,fontWeight:'600'}}>{label}</Text></View>
}
export function Badge({count}:{count:number}){
 return <View accessible accessibilityLabel={count+' unread'} style={{minWidth:20,height:20,borderRadius:10,paddingHorizontal:6,alignItems:'center',justifyContent:'center',backgroundColor:color.green}}>
 <Text style={{color:color.onGreen,fontSize:12,fontWeight:'700'}}>{count>99?'99+':count}</Text></View>
}
export function Notice({children,tone='bad'}:{children:React.ReactNode,tone?:'bad'|'warn'}){
 return <View accessibilityRole="alert" style={{padding:14,borderRadius:12,backgroundColor:tone==='bad'?color.redSoft:color.amberSoft}}>
 <Text style={{color:tone==='bad'?color.red:color.amber,fontSize:15}}>{children}</Text></View>
}
export function Empty({title,help,icon='chatsLine'}:{title:string,help?:string,icon?:IconName}){
 return <View style={{alignItems:'center',padding:32,gap:8}}><View style={{width:72,height:72,borderRadius:36,alignItems:'center',justifyContent:'center',backgroundColor:color.on,marginBottom:4}}><Icon name={icon} size={32} tint={color.onInk}/></View>
 <Heading>{title}</Heading>{!!help&&<Text style={{color:color.muted,textAlign:'center',fontSize:15}}>{help}</Text>}</View>
}
// The visible caption is also the accessible name.
export function Field({label,style,...rest}:TextInputProps & {label:string}){
 const [on,focus]=useState(false)
 return <View style={{gap:6}}><Text style={{fontSize:14,fontWeight:'500',color:on?color.green:color.muted}}>{label}</Text>
 <TextInput accessibilityLabel={label} placeholderTextColor={color.muted} {...rest} onFocus={()=>focus(true)} onBlur={()=>focus(false)}
   style={[{minHeight:48,borderWidth:on?2:1,borderColor:on?color.green:color.field,borderRadius:12,paddingHorizontal:on?13:14,paddingVertical:on?11:12,fontSize:16,backgroundColor:color.white,color:color.ink,outlineWidth:0},style]}/></View>
}
export function Search({label,...rest}:TextInputProps & {label:string}){
 return <View style={{flexDirection:'row',alignItems:'center',gap:10,height:46,borderRadius:23,paddingHorizontal:14,backgroundColor:color.soft}}><Icon name="search" size={20} tint={color.muted}/>
 <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={color.muted} autoCapitalize="none" {...rest} style={{flex:1,minWidth:0,height:46,fontSize:16,color:color.ink,outlineWidth:0}}/></View>
}
export function Row({children,between=false}:{children:React.ReactNode,between?:boolean}){
 return <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,alignItems:'center',justifyContent:between?'space-between':'flex-start'}}>{children}</View>
}
// One line of a list: picture or icon, name, detail, and something at the end.
export function Item({title,label,detail,icon,avatar,end,press,selected=false,lines=1}:{title:string,label?:string,detail?:React.ReactNode,icon?:IconName,avatar?:boolean,end?:React.ReactNode,press:()=>void,selected?:boolean,lines?:number}){
 return <Pressable accessibilityRole="button" accessibilityLabel={label??title} accessibilityState={{selected}} onPress={press} android_ripple={ripple()}
   style={({pressed})=>({flexDirection:'row',gap:14,alignItems:'center',minHeight:avatar?72:60,paddingHorizontal:16,paddingVertical:10,backgroundColor:pressed||selected?color.soft:'transparent'})}>
 {avatar&&<Avatar name={title}/>}{icon&&<Icon name={icon} tint={color.muted}/>}
 <View style={{flex:1,minWidth:0,gap:2}}><Text numberOfLines={1} style={{fontSize:16,fontWeight:avatar?'600':'400',color:color.ink}}>{title}</Text>
 {typeof detail==='string'?<Muted lines={lines}>{detail}</Muted>:detail}</View>{end}</Pressable>
}
const hues=[['#dfe5e7','#4a5a62'],['#d6f1e4','#0d6446'],['#fde3d4','#8a3d12'],['#e3e1fb','#4a3d9e'],['#fbe0ea','#8d2450'],['#d9ebfb','#1a5488']]
export function Avatar({name,size=50}:{name:string,size?:number}){
 const [back,front]=hues[[...name].reduce((n,c)=>(n*31+c.charCodeAt(0))%9973,7)%hues.length]
 return <View aria-hidden style={{width:size,height:size,borderRadius:size/2,backgroundColor:back,alignItems:'center',justifyContent:'center'}}>
 <Text style={{fontWeight:'600',color:front,fontSize:size*.4}}>{(name.trim()[0]??'?').toUpperCase()}</Text></View>
}
export function when(at:string){
 const date=new Date(at),today=new Date(),days=Math.round((new Date(today).setHours(0,0,0,0)-new Date(at).setHours(0,0,0,0))/864e5)
 return !days?date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):days===1?'Yesterday':days>1&&days<7?date.toLocaleDateString([],{weekday:'long'}):date.toLocaleDateString([],{day:'numeric',month:'short'})
}
