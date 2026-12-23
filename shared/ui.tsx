import React,{useEffect,useState} from 'react'
import {ActivityIndicator,View,Text,Pressable,TextInput,useWindowDimensions,type TextInputProps,type ViewStyle} from 'react-native'
import Icon from './Icon'
import {ease,over} from './motion'
import {useWorking} from './working'
import type {IconName} from './icons'
import type {Shade} from './crm'
import {say,sayName,when as dated} from './say'

// One palette and one set of controls for web and phones. Colours match WhatsApp's; the artwork is our own.
const light={ink:'#0a0a0a',muted:'rgba(0,0,0,.6)',green:'#1b8755',accent:'#1daa61',onGreen:'#ffffff',on:'#d9fdd3',onInk:'#15603e',soft:'#f6f5f4',hover:'rgba(194,189,184,.15)',press:'rgba(194,189,184,.3)',mine:'#d9fdd3',line:'rgba(0,0,0,.1)',outline:'rgba(0,0,0,.2)',page:'#f7f5f3',nav:'#f7f5f3',white:'#ffffff',card:'#ffffff',them:'#ffffff',wall:'#f5f1eb',doodle:'#eae0d3',field:'#959393',red:'#b80531',redSoft:'#fde8eb',amber:'#7a5200',amberSoft:'#fff0d4',seen:'#007bfc'}
const dark:typeof light={ink:'#fafafa',muted:'rgba(255,255,255,.6)',green:'#21c063',accent:'#21c063',onGreen:'#0a0a0a',on:'#103529',onInk:'#d9fdd3',soft:'#242626',hover:'rgba(255,255,255,.07)',press:'rgba(255,255,255,.14)',mine:'#144d37',line:'rgba(255,255,255,.1)',outline:'rgba(255,255,255,.2)',page:'#161717',nav:'#1d1f1f',white:'#161717',card:'#1d1f1f',them:'#242626',wall:'#161717',doodle:'#232525',field:'#757778',red:'#fa99a4',redSoft:'#321622',amber:'#ffd279',amberSoft:'#362c1f',seen:'#53bdeb'}
export const color={...light}
// Called by Root before each render, so every screen drawn below it uses the phone's light or dark setting.
export const paint=(scheme:string|null|undefined)=>{Object.assign(color,scheme==='dark'?dark:light)}
type Tone='primary'|'soft'|'danger'|'quiet'
const tones=():Record<Tone,[string,string]>=>({primary:[color.accent,color.onGreen],soft:['transparent',color.green],danger:[color.redSoft,color.red],quiet:['transparent',color.green]})
export const ripple=()=>({color:color.press})
// React Native has no such property, so it goes around the types. Phones use accessibilityState.
export const pressed=(on?:boolean)=>({'aria-pressed':on}) as object
// True once a save started by this button takes noticeable time.
function useSlow(){
 const saving=useWorking(),[mine,claim]=useState(false),[slow,show]=useState(false)
 useEffect(()=>{
   if(!mine)return
   if(!saving){claim(false);show(false);return}
   const timer=setTimeout(()=>show(true),400)
   return ()=>clearTimeout(timer)
 },[mine,saving])
 return [slow,()=>claim(true)] as const
}
// A button. With `selected` it is a filter chip: outlined, then filled green when chosen.
// raw, here and below: the text is somebody's own words or data, so it is never translated.
export function Tap({label,raw,press,tone='soft',disabled=false,selected,hint,style}:{label:string,raw?:boolean,press:()=>void,tone?:Tone,disabled?:boolean,selected?:boolean,hint?:string,style?:ViewStyle}){
 const chip=selected!==undefined
 const [back,front]=selected?[color.on,color.onInk]:chip?['transparent',color.muted]:tones()[tone]
 const [slow,started]=useSlow()
 const edge=selected?color.on:chip||tone==='soft'?color.outline:'transparent'
 return <Pressable accessibilityRole="button" accessibilityLabel={hint?sayName(hint):raw?label:say(label)} accessibilityState={{disabled,selected,busy:slow}} {...pressed(selected)} aria-busy={slow||undefined} disabled={disabled} onPress={()=>{started();press()}} hitSlop={4} android_ripple={ripple()}
   style={state=>[{minHeight:44,flexDirection:'row',gap:8,justifyContent:'center',alignItems:'center',paddingHorizontal:chip?14:tone==='quiet'?14:20,borderRadius:22,borderWidth:1,borderColor:edge,overflow:'hidden',backgroundColor:back==='transparent'&&(state.pressed||over(state))?color.hover:back,opacity:disabled&&!selected?.45:state.pressed?.8:back!=='transparent'&&over(state)?.92:1},ease,style]}>
 {slow&&<ActivityIndicator size="small" color={front}/>}<Text style={{flexShrink:1,color:front,fontWeight:'500',fontSize:chip?14:15,textAlign:'center'}}>{raw?label:say(label)}</Text></Pressable>
}
export function IconTap({icon,label,press,disabled=false,tint,back='transparent',size=44}:{icon:IconName,label:string,press:()=>void,disabled?:boolean,tint?:string,back?:string,size?:number}){
 return <Pressable accessibilityRole="button" accessibilityLabel={sayName(label)} accessibilityState={{disabled}} disabled={disabled} onPress={press} hitSlop={4} android_ripple={{...ripple(),borderless:true,radius:size/2}}
   style={state=>[{width:size,height:size,borderRadius:size/2,alignItems:'center',justifyContent:'center',backgroundColor:back==='transparent'&&(state.pressed||over(state))?color.press:back,opacity:disabled?.4:state.pressed?.75:1},ease]}><Icon name={icon} tint={tint??color.ink}/></Pressable>
}
export function Card({children,style}:{children:React.ReactNode,style?:ViewStyle}){
 return <View style={[{backgroundColor:color.card,borderRadius:16,padding:16,gap:12},style]}>{children}</View>
}
export function Title({children,raw}:{children:React.ReactNode,raw?:boolean}){
 return <Text accessibilityRole="header" style={{maxWidth:'100%',fontSize:22,lineHeight:28,fontWeight:'500',color:color.ink}}>{raw?children:say(children)}</Text>
}
export function Heading({children,raw}:{children:React.ReactNode,raw?:boolean}){
 return <Text accessibilityRole="header" style={{fontSize:16,lineHeight:21,fontWeight:'500',color:color.ink}}>{raw?children:say(children)}</Text>
}
// Text cleared by retention or erasure is stored as a marker.
export const cleared=(text:string)=>text==='[removed]'||text==='[erased]'?say('Message text removed'):text
export function Body({children,raw,strong=false}:{children:React.ReactNode,raw?:boolean,strong?:boolean}){
 return <Text style={{fontSize:15,lineHeight:20,color:color.ink,fontWeight:strong?'500':'400'}}>{raw?children:say(children)}</Text>
}
export function Muted({children,raw,lines}:{children:React.ReactNode,raw?:boolean,lines?:number}){
 return <Text numberOfLines={lines} style={{fontSize:14,lineHeight:20,color:color.muted}}>{raw?children:say(children)}</Text>
}
// "Open" on a button is an action. On a label it is a state, which is another word in Hindi.
const sayOpen=()=>{const word=say('Open state');return word==='Open state'?'Open':word}
// The colour an owner gave a stage. It always stands beside the stage's name, never alone.
const inks:Record<Shade,[string,string]>={grey:['#6b7680','#9aa5ad'],teal:['#028377','#42c7b8'],blue:['#027eb5','#53bdeb'],purple:['#5e47de','#a791ff'],amber:['#b26a00','#ffb938'],red:['#d42a45','#fb5061'],green:['#1b8755','#25d366']}
export const Dot=({shade,size=8}:{shade?:Shade|null,size?:number})=>shade?<View aria-hidden style={{width:size,height:size,borderRadius:size/2,backgroundColor:inks[shade][color.white===dark.white?1:0]}}/>:null
export function Pill({label,raw,shade,tone='good'}:{label:string,raw?:boolean,shade?:Shade|null,tone?:'good'|'warn'|'bad'}){
 const [back,front]=shade?[color.soft,color.ink]:tone==='bad'?[color.redSoft,color.red]:tone==='warn'?[color.amberSoft,color.amber]:[color.on,color.onInk]
 return <View style={{backgroundColor:back,borderRadius:99,paddingHorizontal:8,paddingVertical:2,alignSelf:'flex-start',flexDirection:'row',alignItems:'center',gap:6}}>
 <Dot shade={shade}/><Text style={{color:front,fontSize:12,lineHeight:16,fontWeight:'500'}}>{raw?label:label==='Open'?sayOpen():say(label)}</Text></View>
}
export function Badge({count}:{count:number}){
 return <View accessible accessibilityLabel={say(count+' unread')} style={{minWidth:20,height:20,borderRadius:10,paddingHorizontal:6,alignItems:'center',justifyContent:'center',backgroundColor:color.accent}}>
 <Text style={{color:color.onGreen,fontSize:12,lineHeight:16,fontWeight:'600'}}>{count>99?'99+':count}</Text></View>
}
export function Notice({children,tone='bad',close}:{children:React.ReactNode,tone?:'bad'|'warn',close?:()=>void}){
 const front=tone==='bad'?color.red:color.amber
 return <View accessibilityRole="alert" style={{flexDirection:'row',alignItems:'center',padding:14,paddingRight:close?4:14,paddingVertical:close?4:14,borderRadius:12,backgroundColor:tone==='bad'?color.redSoft:color.amberSoft}}>
 <Text style={{flex:1,color:front,fontSize:14,lineHeight:20,paddingVertical:close?6:0}}>{say(children)}</Text>{close&&<IconTap icon="close" label="Close" tint={front} press={close}/>}</View>
}
export function Empty({title,help,icon='chatsLine'}:{title:string,help?:string,icon?:IconName}){
 return <View style={{alignItems:'center',padding:32,gap:8}}><View style={{width:72,height:72,borderRadius:36,alignItems:'center',justifyContent:'center',backgroundColor:color.on,marginBottom:4}}><Icon name={icon} size={32} tint={color.onInk}/></View>
 <Heading>{title}</Heading>{!!help&&<Text style={{color:color.muted,textAlign:'center',fontSize:15}}>{say(help)}</Text>}</View>
}
// The visible caption is also the accessible name.
// bare: the label is read aloud but not drawn, because the page already shows it.
export function Field({label,bare,style,...rest}:TextInputProps & {label:string,bare?:boolean}){
 const [on,focus]=useState(false)
 return <View style={{gap:6}}>{!bare&&<Text style={{fontSize:14,fontWeight:'500',color:on?color.green:color.muted}}>{say(label)}</Text>}
 <TextInput accessibilityLabel={say(label)} placeholderTextColor={color.muted} {...rest} placeholder={say(rest.placeholder)} onFocus={()=>focus(true)} onBlur={()=>focus(false)}
   style={[{minHeight:48,borderWidth:on?2:1,borderColor:on?color.green:color.field,borderRadius:12,paddingHorizontal:on?13:14,paddingVertical:on?11:12,fontSize:16,backgroundColor:'transparent',color:color.ink,outlineWidth:0},ease,style]}/></View>
}
// On or off. The whole row can be pressed.
export function Switch({label,help,on,set,disabled=false}:{label:string,help?:string,on:boolean,set:(on:boolean)=>void,disabled?:boolean}){
 return <Pressable accessibilityRole="switch" accessibilityLabel={say(label)} accessibilityState={{checked:on,disabled}} aria-checked={on} disabled={disabled} onPress={()=>set(!on)} style={{flexDirection:'row',alignItems:'center',gap:16,minHeight:44,opacity:disabled?.6:1}}>
 <View style={{flex:1,minWidth:0,gap:4}}><Text style={{fontSize:16,lineHeight:21,fontWeight:'500',color:color.ink}}>{say(label)}</Text>{!!help&&<Muted>{help}</Muted>}</View>
 <View style={[{width:44,height:26,borderRadius:13,padding:3,backgroundColor:on?color.accent:color.field,alignItems:on?'flex-end':'flex-start'},ease]}><View style={{width:20,height:20,borderRadius:10,backgroundColor:'#ffffff'}}/></View></Pressable>
}
// One choice from a longer list. Closed, it looks like a field with the choice in it.
export function Choice({label,hint=label,value,options,pick,disabled=false}:{label:string,hint?:string,value:string,options:readonly (readonly [string,string])[],pick:(value:string)=>void,disabled?:boolean}){
 const [open,show]=useState(false),name=options.find(o=>o[0]===value)?.[1]??value
 return <View style={{gap:6}}><Text style={{fontSize:14,fontWeight:'500',color:open?color.green:color.muted}}>{say(label)}</Text>
 <View style={{borderWidth:1,borderColor:open?color.green:color.field,borderRadius:12,overflow:'hidden'}}>
 <Pressable accessibilityRole="button" accessibilityLabel={`${say(hint)}: ${name}`} accessibilityState={{expanded:open,disabled}} aria-expanded={open} disabled={disabled} onPress={()=>show(!open)} android_ripple={ripple()} style={state=>[{flexDirection:'row',alignItems:'center',minHeight:46,paddingHorizontal:14,gap:8,backgroundColor:over(state)?color.hover:'transparent',opacity:disabled?.6:1},ease]}><Text style={{flex:1,fontSize:16,color:color.ink}}>{name}</Text><Icon name={open?'up':'down'} tint={color.muted}/></Pressable>
 {open&&options.map(([id,text])=><Pressable key={id} accessibilityRole="button" accessibilityLabel={say(hint)+' '+text} accessibilityState={{selected:id===value,disabled}} {...pressed(id===value)} disabled={disabled} onPress={()=>{show(false);if(id!==value)pick(id)}} android_ripple={ripple()} style={state=>[{flexDirection:'row',alignItems:'center',minHeight:44,paddingHorizontal:14,borderTopWidth:1,borderColor:color.line,backgroundColor:state.pressed||over(state)?color.hover:'transparent'},ease]}><Text style={{flex:1,fontSize:15,color:id===value?color.green:color.ink,fontWeight:id===value?'500':'400'}}>{text}</Text>{id===value&&<Icon name="check" size={20} tint={color.green}/>}</Pressable>)}</View></View>
}
export function Search({label,...rest}:TextInputProps & {label:string}){
 const [on,focus]=useState(false)
 return <View style={{flexDirection:'row',alignItems:'center',gap:12,height:40,borderRadius:20,paddingHorizontal:on?11:12,borderWidth:on?2:1,borderColor:on?color.accent:color.soft,backgroundColor:on?color.white:color.soft}}><Icon name="search" size={20} tint={on?color.green:color.muted}/>
 <TextInput accessibilityLabel={say(label)} placeholderTextColor={color.muted} autoCapitalize="none" {...rest} placeholder={say(rest.placeholder??label)} onFocus={()=>focus(true)} onBlur={()=>focus(false)} style={{flex:1,minWidth:0,height:36,padding:0,fontSize:15,color:color.ink,outlineWidth:0}}/></View>
}
export function Row({children,between=false}:{children:React.ReactNode,between?:boolean}){
 return <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,alignItems:'center',justifyContent:between?'space-between':'flex-start'}}>{children}</View>
}
// One line of a list: picture or icon, name with something beside it, detail, and something at the end.
export function Item({title,raw,label,detail,icon,avatar,beside,end,press,selected=false,fresh=false,lines=1}:{title:string,raw?:boolean,label?:string,detail?:React.ReactNode,icon?:IconName,avatar?:boolean,beside?:React.ReactNode,end?:React.ReactNode,press:()=>void,selected?:boolean,fresh?:boolean,lines?:number}){
 // Wide screens: rounded rows set in from the edges. Phones: edge to edge.
 const inset=useWindowDimensions().width>=900
 return <Pressable accessibilityRole="button" accessibilityLabel={sayName(label??title)} accessibilityState={{selected}} {...selected?{'aria-current':true} as object:{}} onPress={press} android_ripple={ripple()}
   style={state=>[{flexDirection:'row',gap:avatar?14:20,alignItems:'center',minHeight:avatar?72:60,marginHorizontal:inset?10:0,paddingHorizontal:inset?10:16,paddingVertical:10,borderRadius:inset?12:0,backgroundColor:selected||state.pressed?color.press:over(state)?color.hover:'transparent'},ease]}>
 {avatar&&<Avatar name={title}/>}{icon&&<Icon name={icon} tint={color.muted}/>}
 <View style={{flex:1,minWidth:0,gap:1}}><View style={{flexDirection:'row',alignItems:'center',gap:8}}><Text numberOfLines={1} style={{flex:1,fontSize:16,lineHeight:22,fontWeight:fresh?'600':avatar?'500':'400',color:color.ink}}>{raw?title:say(title)}</Text>{beside}</View>
 {typeof detail==='string'?<Muted raw={raw} lines={lines}>{detail}</Muted>:detail}</View>{end}</Pressable>
}
const hues:[string,string,string,string][]=[['#d9fdd3','#1b8755','#103529','#25d366'],['#ffdae7','#d42a66','#36192a','#ff72a1'],['#e8e0ff','#5e47de','#242447','#a791ff'],['#fee2d8','#c4532d','#35221e','#fc9775'],['#caecfa','#027eb5','#092c3d','#53bdeb'],['#cbf2ee','#028377','#092d2f','#42c7b8'],['#fff0d4','#9d6c2c','#362c1f','#ffd279'],['#d2e8fe','#0063cb','#092642','#53a6fd']]
export function Avatar({name,size=49,icon='personFill'}:{name:string,size?:number,icon?:IconName}){
 const hue=hues[[...name].reduce((n,c)=>(n*31+c.charCodeAt(0))%9973,7)%hues.length],night=color.white===dark.white
 return <View aria-hidden style={{width:size,height:size,borderRadius:size/2,backgroundColor:hue[night?2:0],alignItems:'center',justifyContent:'center'}}>
 <Icon name={icon} size={Math.round(size*.64)} tint={hue[night?3:1]}/></View>
}
export function when(at:string){
 const date=new Date(at),today=new Date(),days=Math.round((new Date(today).setHours(0,0,0,0)-new Date(at).setHours(0,0,0,0))/864e5)
 return !days?dated(date.getTime(),{hour:'numeric',minute:'2-digit'}):days===1?say('Yesterday'):days>1&&days<7?dated(date.getTime(),{weekday:'long'}):dated(date.getTime(),{day:'numeric',month:'short'})
}
