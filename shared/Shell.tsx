import React,{createContext,useContext,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {BackHandler,KeyboardAvoidingView,Platform,Pressable,ScrollView,Text,View,useWindowDimensions,type ScrollViewInstance} from 'react-native'
import Icon from './Icon'
import {useSafe} from './safe'
import type {IconName} from './icons'
import {Badge,IconTap,Muted,Notice,color,ripple} from './ui'
import {useBack} from './back'
import {leaving} from './leave'
import {Enter,ease,over} from './motion'
import {say} from './say'

export const wide=900
export const useWide=()=>useWindowDimensions().width>=wide
const marks:Record<string,[IconName,IconName]>={Chats:['chats','chatsLine'],Leads:['leads','leadsLine'],Tasks:['tasks','tasksLine'],More:['more','moreLine']}
function Tab({label,on,press,side,disabled,count}:{label:string,on:boolean,press:()=>void,side:boolean,disabled:boolean,count:number}){
 const icon=marks[label],badge=count>0&&<View style={{position:'absolute',top:side?-2:-4,right:side?-4:6}}><Badge count={count}/></View>
 // Wide screens show icons only, with the name on hover. Settings sit at the bottom.
 if(side)return <Pressable accessibilityRole="button" accessibilityLabel={say(label)} accessibilityState={{selected:on,disabled}} {...on?{'aria-current':'page'} as object:{}} disabled={disabled} onPress={press} {...{title:say(label)}}
   style={state=>[{width:44,height:44,borderRadius:22,alignItems:'center',justifyContent:'center',marginTop:label==='More'?'auto':0,backgroundColor:on||state.pressed?color.press:over(state)?color.hover:'transparent'},ease]}><Icon name={icon[on?0:1]} tint={on?color.ink:color.muted}/>{badge}</Pressable>
 return <Pressable accessibilityRole="button" accessibilityLabel={say(label)} accessibilityState={{selected:on,disabled}} {...on?{'aria-current':'page'} as object:{}} disabled={disabled} onPress={press} style={{flex:1,alignItems:'center',gap:4,paddingTop:10,paddingBottom:12}}>
 {/* Android forgets round corners when a clear background gets a colour, so it is made anew. */}
 <View key={String(on)} style={[{width:64,height:32,borderRadius:16,alignItems:'center',justifyContent:'center',backgroundColor:on?color.on:'transparent'},ease]}><Icon name={icon[on?0:1]} tint={on?color.onInk:color.ink}/>{badge}</View>
 <Text style={{color:color.ink,fontWeight:on?'600':'500',fontSize:12,lineHeight:16}}>{say(label)}</Text></Pressable>
}
type Props={tabs:string[],active:string,go:(tab:string)=>void,busy:boolean,unread:number,news:number,inside:boolean,children:React.ReactNode}
// Bottom tabs on phones, hidden inside a chat or page. A narrow rail from 900px.
export default function Shell({tabs,active,go,busy,unread,news,inside,children}:Props){
 const side=useWide(),edge=useSafe()
 const items=tabs.map(t=><Tab key={t} label={t} on={t===active} side={side} disabled={busy} count={t==='Chats'?unread:t==='More'?news:0} press={()=>go(t)}/>)
 return <KeyboardAvoidingView behavior={Platform.OS==='web'?undefined:'padding'} style={{flex:1,width:'100%',flexDirection:side?'row':'column',backgroundColor:color.white}}>
 {side&&<View style={{width:64,alignItems:'center',paddingTop:edge.top+12,paddingBottom:12,gap:8,backgroundColor:color.nav,borderRightWidth:1,borderColor:color.line}}>{items}</View>}
 <View style={{flex:1,minWidth:0,overflow:'hidden'}}>{children}</View>
 {!side&&!inside&&<View style={{flexDirection:'row',paddingBottom:edge.bottom,backgroundColor:color.white,borderTopWidth:1,borderColor:color.line}}>{items}</View>}
 </KeyboardAvoidingView>
}
// A page inside a Screen can name the bar, add its own way back, and put buttons in it.
type TopBar={title?:string,back?:()=>void,backLabel?:string,locked?:boolean,refresh?:()=>void,refreshLabel?:string,actions?:React.ReactNode,told?:Message}
type Message={text:string,tone?:'bad'|'warn',close:()=>void}
const Held=createContext<((key:object,bar:TopBar|null)=>void)|null>(null)
export function useBar(bar:TopBar){
 const put=useContext(Held),key=useRef({}).current
 // Runs after every drawing so the buttons use the newest values. Only the bar is drawn again: the page stays as it is.
 useLayoutEffect(()=>put?.(key,bar))
 useLayoutEffect(()=>()=>put?.(key,null),[put,key])
}
// The result of pressing a button. It stays in sight under the bar, however far the page is scrolled.
export function Told({children,tone}:{children:string,tone?:'bad'|'warn'}){
 const [closed,close]=useState(false),held=useContext(Held)
 useBar(closed?{}:{told:{text:children,tone,close:()=>close(true)}})
 return held||closed?null:<Notice tone={tone}>{children}</Notice>
}
const web=Platform.OS==='web'
type ScreenProps={title:string,note?:string,hero?:React.ReactNode,back?:()=>void,backLabel?:string,actions?:React.ReactNode,footer?:React.ReactNode,float?:React.ReactNode,plain?:boolean,fixed?:boolean,alone?:boolean,broad?:boolean,place?:React.RefObject<number>,top?:string,children:React.ReactNode}
// One page: a bar on top, content that scrolls, and optionally a fixed footer or floating button.
// plain: edge-to-edge list on white. fixed: the content scrolls itself.
// place: remembers how far a list was scrolled. top: scrolls up again when it changes.
export function Screen({title,note,hero,back,backLabel='Back',actions,footer,float,plain=false,fixed=false,alone=false,broad=false,place,top:turn,children}:ScreenProps){
 // Wide screens keep the list beside the page, so there is nothing to go back to.
 const [bars,hold]=useState<Map<object,TopBar>>(new Map())
 const put=useRef((key:object,bar:TopBar|null)=>hold(old=>{const next=new Map(old);if(bar)next.set(key,bar);else next.delete(key);return next})).current
 const top:TopBar=Object.assign({},...bars.values()),step=useRef(top.back);step.current=top.locked?()=>{}:top.back
 const inner=!!top.back,leave=back&&(()=>leaving(()=>step.current?step.current():back()))
 const edge=useSafe(),wide=useWide(),arrow=inner||(alone||!wide)&&!!back
 useEffect(()=>{
   if(!back||Platform.OS!=='android')return
   const press=BackHandler.addEventListener('hardwareBackPress',()=>{leaving(()=>{if(step.current)step.current();else back()});return true})
   return ()=>press.remove()
 },[back])
 useBack(leave);useBack(inner&&leave)
 const told=[...bars.values()].flatMap(b=>b.told??[])
 const scroller=useRef<ScrollViewInstance>(null),settled=useRef(false),shown=useRef(turn),root=useRef<React.ComponentRef<typeof View>>(null)
 useEffect(()=>{if(shown.current===turn)return;shown.current=turn;if(place)place.current=0;scroller.current?.scrollTo({y:0,animated:false})},[turn,place])
 // The row that opened this page is gone, so the keyboard continues at the arrow.
 useEffect(()=>{if(web&&arrow&&document.activeElement===document.body)(root.current as unknown as HTMLElement).querySelector<HTMLElement>('[role="button"]')?.focus({preventScroll:true})},[])
 return <View ref={root} style={{flex:1,minWidth:0,backgroundColor:plain?color.white:color.page}}>
 <View style={{flexDirection:'row',alignItems:'center',gap:8,minHeight:64+edge.top,paddingTop:edge.top,paddingLeft:arrow?8:wide?20:16,paddingRight:12,backgroundColor:color.white,borderBottomWidth:back?1:0,borderColor:color.line}}>
 {arrow&&<IconTap icon="back" label={inner?top.backLabel??'Back':backLabel} disabled={inner&&!!top.locked} press={leave!}/>}
 {hero??<View style={{flex:1,minWidth:0}}><Text accessibilityRole="header" numberOfLines={1} style={{fontSize:back?18:22,lineHeight:back?24:28,fontWeight:back?'500':'600',color:color.ink}}>{say(top.title??title)}</Text>{!!note&&<Muted lines={1}>{note}</Muted>}</View>}
 {actions}{top.actions}{top.refresh&&<IconTap icon="refresh" label={top.refreshLabel??'Refresh'} press={top.refresh}/>}</View>
 {told.length>0&&<View style={{width:'100%',maxWidth:plain?undefined:760,alignSelf:'center',paddingHorizontal:16,paddingVertical:8,gap:8}}>{told.map(t=><Notice key={t.text} tone={t.tone} close={t.close}>{t.text}</Notice>)}</View>}
 <Held.Provider value={put}>{fixed?children:<ScrollView ref={scroller} scrollEventThrottle={50} onScroll={place&&(e=>{place.current=e.nativeEvent.contentOffset.y})} onContentSizeChange={place&&(()=>{if(!settled.current){settled.current=true;if(place.current)scroller.current?.scrollTo({y:place.current,animated:false})}})} keyboardShouldPersistTaps="handled" contentContainerStyle={[{width:'100%',paddingBottom:float?96:24},!plain&&{padding:16,gap:14,maxWidth:broad?undefined:760,alignSelf:'center'}]}>{children}</ScrollView>}</Held.Provider>
 {float&&<View style={{position:'absolute',right:16,bottom:16}}>{float}</View>}
 {footer}</View>
}
export function Fab({icon,label,press}:{icon:IconName,label:string,press:()=>void}){
 return <Pressable accessibilityRole="button" accessibilityLabel={say(label)} onPress={press} android_ripple={ripple()} style={({pressed})=>({width:56,height:56,borderRadius:16,overflow:'hidden',alignItems:'center',justifyContent:'center',backgroundColor:color.accent,opacity:pressed?.85:1,elevation:4,shadowColor:'#000',shadowOpacity:.2,shadowRadius:6,shadowOffset:{width:0,height:2}})}><Icon name={icon} tint={color.onGreen}/></Pressable>
}
// Phones: closing a page puts the keyboard back on the row that opened it.
function useReturn(phone:boolean,open:boolean){
 const last=useRef('')
 useEffect(()=>{
   if(!web||!phone||open)return
   if(last.current&&document.activeElement===document.body)document.querySelector<HTMLElement>(`[aria-label="${CSS.escape(last.current)}"]`)?.focus({preventScroll:true})
   const note=(e:FocusEvent)=>{last.current=(e.target as Element).getAttribute('aria-label')??''}
   document.addEventListener('focusin',note)
   return ()=>document.removeEventListener('focusin',note)
 },[phone,open])
}
// Phones show the list or the detail. Wide screens show both, side by side.
// solo: the detail takes the whole width; the list stays alive behind it.
export function Split({list,detail,empty,solo=false}:{solo?:boolean,list:React.ReactNode,detail:React.ReactNode,empty:React.ReactNode}){
 const wide=useWide();useReturn(!wide,!!detail)
 if(!wide)return detail?<Enter key="detail" x={32} style={{flex:1}}>{detail}</Enter>:<>{list}</>
 return <View style={{flex:1,flexDirection:'row'}}><View style={{display:solo?'none':'flex',width:'32%',minWidth:360,maxWidth:480,borderRightWidth:1,borderColor:color.line}}>{list}</View>
 <View style={{flex:1,minWidth:0}}>{detail??<View style={{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:color.page}}>{empty}</View>}</View></View>
}
export const chipSize={minHeight:32,paddingHorizontal:12}
export function Chips({children}:{children:React.ReactNode}){
 return <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{flexGrow:0}} contentContainerStyle={{gap:8,paddingHorizontal:16,paddingVertical:8}}>{children}</ScrollView>
}
