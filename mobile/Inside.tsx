import React,{useEffect,useMemo,useRef,useState} from 'react'
import {ActivityIndicator,StatusBar,View,useColorScheme} from 'react-native'
import {WebView,type WebViewMessageEvent} from 'react-native-webview'
import {Safe} from '../shared/safe'
import {Muted,Notice,Tap,Title,color,paint} from '../shared/ui'

type Answer={id?:number,status?:number,value?:unknown,ready?:boolean,failed?:string}
// Keeps the hidden page with the practice demo running and hands the app a way to ask it, in place of a server.
export default function Inside({children}:{children:(send:typeof fetch)=>React.ReactNode}){
 const scheme=useColorScheme();paint(scheme)
 const page=useRef<WebView<object>>(null),waiting=useRef(new Map<number,{done:(r:Response)=>void,fail:(e:Error)=>void}>()),last=useRef(0)
 const [state,go]=useState<'starting'|'ready'|'failed'>('starting'),worked=useRef(false)
 const stop=()=>{go('failed');for(const {fail} of waiting.current.values())fail(TypeError('The practice demo stopped'));waiting.current.clear()}
 // A page that is too old to run the demo says nothing at all.
 useEffect(()=>{if(state!=='starting')return;const late=setTimeout(()=>go('failed'),90_000);return ()=>clearTimeout(late)},[state])
 const hear=(e:WebViewMessageEvent)=>{
   const a=JSON.parse(e.nativeEvent.data) as Answer
   if(a.ready){worked.current=true;go('ready')}
   else if(a.failed){console.error('Practice demo: '+a.failed);stop()}
   else if(a.id){waiting.current.get(a.id)?.done(new Response(JSON.stringify(a.value??null),{status:a.status,headers:{'content-type':'application/json'}}));waiting.current.delete(a.id)}
 }
 const send=useMemo<typeof fetch>(()=>(input,init)=>new Promise((done,fail)=>{
   const id=++last.current,url=String(input).replace(/^https?:\/\/[^/]+/,''),token=(new Headers(init?.headers).get('authorization')??'').replace('Bearer ','')
   if(!page.current){fail(TypeError('The practice demo is not running'));return}
   const aborted=()=>Object.assign(Error('Aborted'),{name:'AbortError'})
   if(init?.signal?.aborted){fail(aborted());return}
   waiting.current.set(id,{done,fail})
   init?.signal?.addEventListener('abort',()=>{if(waiting.current.delete(id))fail(aborted())})
   page.current.postMessage(JSON.stringify({id,method:init?.method??'GET',url,token,body:typeof init?.body==='string'&&init.body?JSON.parse(init.body):{}}))
 }),[])
 return <View style={{flex:1,backgroundColor:color.page}}>
 {state==='ready'?children(send):<Safe><StatusBar barStyle={scheme==='dark'?'light-content':'dark-content'}/><View style={{flex:1,alignItems:'center',justifyContent:'center',gap:14,padding:32,backgroundColor:color.page}}>
  {state==='starting'?<><ActivityIndicator size="large" color={color.on}/><Title>Preparing the demo…</Title><Muted>This takes a few seconds.</Muted></>
  :<><Notice>{worked.current?'Android stopped the demo to free memory. Your changes in it are gone.':'The demo could not run on this phone. If it fails again, update “Android System WebView” in the Play Store.'}</Notice><Tap tone="primary" label="Start again" press={()=>go('starting')}/></>}</View></Safe>}
 {state!=='failed'&&<View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={{position:'absolute',width:1,height:1,opacity:0.01}}>
  <WebView<object> ref={page} source={{uri:'file:///android_asset/inside/index.html'}} originWhitelist={['file://*']} allowFileAccess javaScriptEnabled onMessage={hear} onError={stop} onRenderProcessGone={stop}
   onShouldStartLoadWithRequest={r=>r.url==='file:///android_asset/inside/index.html'}/></View>}
 </View>
}
