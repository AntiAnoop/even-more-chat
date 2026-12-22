import React from 'react'
import {View,Text,Pressable,TextInput,type TextInputProps,type ViewStyle} from 'react-native'

// One palette and one set of controls for web, Android and iOS.
export const color={ink:'#153631',muted:'#4d6660',green:'#086653',soft:'#e6f0ed',mine:'#dff1ea',line:'#d3e0dc',page:'#f4f8f6',white:'#ffffff',red:'#942d20',redSoft:'#fbeeea',amber:'#6f4d08',amberSoft:'#fdf3d9'}
type Tone='primary'|'soft'|'danger'|'quiet'
const tones:Record<Tone,[string,string]>={primary:[color.green,color.white],soft:[color.soft,color.ink],danger:[color.redSoft,color.red],quiet:['transparent',color.green]}
export function Tap({label,press,tone='soft',disabled=false,selected,hint,style}:{label:string,press:()=>void,tone?:Tone,disabled?:boolean,selected?:boolean,hint?:string,style?:ViewStyle}){
 const [back,front]=tones[selected?'primary':tone]
 return <Pressable accessibilityRole="button" accessibilityLabel={hint??label} accessibilityState={{disabled,selected}} disabled={disabled} onPress={press}
   style={({pressed})=>[{minHeight:44,justifyContent:'center',alignItems:'center',paddingHorizontal:16,borderRadius:12,backgroundColor:back,opacity:disabled?.45:pressed?.75:1},style]}>
 <Text style={{color:front,fontWeight:'600',fontSize:15,textAlign:'center'}}>{label}</Text></Pressable>
}
export function Card({children,style}:{children:React.ReactNode,style?:ViewStyle}){
 return <View style={[{backgroundColor:color.white,borderWidth:1,borderColor:color.line,borderRadius:16,padding:16,gap:10},style]}>{children}</View>
}
export function Title({children}:{children:React.ReactNode}){
 return <Text accessibilityRole="header" style={{fontSize:24,fontWeight:'700',color:color.ink}}>{children}</Text>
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
 const [back,front]=tone==='bad'?[color.redSoft,color.red]:tone==='warn'?[color.amberSoft,color.amber]:[color.soft,color.green]
 return <View style={{backgroundColor:back,borderRadius:99,paddingHorizontal:10,paddingVertical:4,alignSelf:'flex-start'}}>
 <Text style={{color:front,fontSize:13,fontWeight:'600'}}>{label}</Text></View>
}
export function Notice({children,tone='bad'}:{children:React.ReactNode,tone?:'bad'|'warn'}){
 return <View accessibilityRole="alert" style={{padding:14,borderRadius:12,backgroundColor:tone==='bad'?color.redSoft:color.amberSoft}}>
 <Text style={{color:tone==='bad'?color.red:color.amber,fontSize:15}}>{children}</Text></View>
}
export function Empty({title,help}:{title:string,help?:string}){
 return <Card style={{alignItems:'center',paddingVertical:32}}><Heading>{title}</Heading>{!!help&&<Text style={{color:color.muted,textAlign:'center',fontSize:15}}>{help}</Text>}</Card>
}
// The visible caption is also the accessible name.
export function Field({label,style,...rest}:TextInputProps & {label:string}){
 return <View style={{gap:6}}><Text style={{fontSize:14,fontWeight:'600',color:color.ink}}>{label}</Text>
 <TextInput accessibilityLabel={label} placeholderTextColor="#6b807a" {...rest}
   style={[{minHeight:48,borderWidth:1,borderColor:'#9db8b1',borderRadius:12,paddingHorizontal:14,paddingVertical:12,fontSize:16,backgroundColor:color.white,color:color.ink},style]}/></View>
}
export function Row({children,between=false}:{children:React.ReactNode,between?:boolean}){
 return <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,alignItems:'center',justifyContent:between?'space-between':'flex-start'}}>{children}</View>
}
export function Avatar({name}:{name:string}){
 return <View aria-hidden style={{width:44,height:44,borderRadius:22,backgroundColor:color.mine,alignItems:'center',justifyContent:'center'}}>
 <Text style={{fontWeight:'700',color:color.green,fontSize:17}}>{(name.trim()[0]??'?').toUpperCase()}</Text></View>
}
export function when(at:string){
 const date=new Date(at),today=new Date()
 return date.toDateString()===today.toDateString()?date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):date.toLocaleDateString([],{day:'numeric',month:'short'})
}
