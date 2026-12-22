import React,{useState,useEffect} from 'react'
import {View,Text,Pressable,ScrollView,TextInput,SafeAreaView,KeyboardAvoidingView,Platform} from 'react-native'
import {inbox,stages,type Command,type Inbox} from './model'
const green='#086653',ink='#153631'
function button(label:string,action:()=>void,on=false,disabled=false){
 return <Pressable key={label} accessibilityRole="button" disabled={disabled} onPress={action} style={{opacity:disabled?.45:1,padding:13,borderRadius:12,backgroundColor:on?green:'#e6f0ed'}}><Text style={{color:on?'white':ink,fontWeight:'600'}}>{label}</Text></Pressable>
}
// Local correlation only, never a credential.
function key(){return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g,()=>Math.floor(Math.random()*16).toString(16))}
export default function App(){
 const scroll=React.useRef<React.ComponentRef<typeof ScrollView>>(null)
 const [rows,set]=useState<Inbox>([]),[id,select]=useState(0),[draft,edit]=useState(''),[error,warn]=useState(''),[busy,lock]=useState(false)
 const row=rows.find(r=>r.id===id)
 async function sync(kind?:Command['kind'],value=draft){
 lock(true);warn('')
 try{
 const res=await fetch('http://127.0.0.1:4781/v1/inbox',kind?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,value,id:key(),contact:id,version:row?.version})}:{})
 if(!res.ok)throw Error()
 set(inbox.parse(await res.json()))
 if(kind==='reply'||kind==='note')edit('')
 }catch{warn('Could not confirm changes. Refresh and review history before trying again.')}
 finally{lock(false)}
 }
 useEffect(()=>{void sync()},[])
 return <SafeAreaView style={{flex:1,width:'100%',maxWidth:760,alignSelf:'center',backgroundColor:'white'}}>
 <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={{flex:1,padding:20,gap:15}}>
 <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}>
 <Text style={{color:green,fontWeight:'700',letterSpacing:1}}>ADMISSIONS  /  DEMO</Text>{button('Refresh',()=>sync(),false,busy)}</View>
 <Text style={{color:'#765009'}}>Synthetic data only · No WhatsApp delivery</Text>
 {error&&<Text accessibilityRole="alert" style={{color:'#a22'}}>{error}</Text>}
 {row?<>{button('‹  Inbox',()=>{select(0);edit('')},false,busy)}
 <Text style={{fontSize:25,fontWeight:'700',color:ink}}>{row.name}</Text>
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:5}}>{stages.map(s=>button(s,()=>sync('stage',s),row.stage===s,busy))}</View>
 <ScrollView ref={scroll} onContentSizeChange={()=>scroll.current?.scrollToEnd()} contentContainerStyle={{gap:12}}>
 {row.events.map((e,i)=><View key={i} style={{alignSelf:e.kind==='Inbound'?'flex-start':'flex-end',backgroundColor:e.kind==='note'?'#fff2c9':e.kind==='Inbound'?'#f1f4f8':'#def5eb',borderRadius:14,padding:15,maxWidth:'90%'}}>
 <Text style={{fontWeight:'600',color:green}}>{e.kind}</Text><Text style={{fontSize:17,color:ink,marginTop:5}}>{e.value}</Text></View>)}</ScrollView>
 <TextInput editable={!busy} maxLength={500} value={draft} onChangeText={edit} accessibilityLabel="Message or note" placeholder="Write a reply or private note" style={{padding:14,borderWidth:1,borderColor:'#a4bdb5',borderRadius:12}}/>
 <View style={{flexDirection:'row',gap:6,flexWrap:'wrap'}}>{button('Add note',()=>sync('note'),false,busy||!draft.trim())}{row.blocked?<Text>Opted out</Text>:<>{button('Simulate STOP',()=>sync('stop','STOP'),false,busy)}{button('Reply',()=>sync('reply'),true,busy||!draft.trim())}</>}</View>
 </>:<ScrollView><Text style={{fontSize:32,fontWeight:'700',color:ink,marginVertical:20}}>Inbox</Text>
 {rows.length===0&&<Text>{busy?'Loading…':'No conversations loaded'}</Text>}
 {rows.map(r=><Pressable key={r.id} accessibilityRole="button" onPress={()=>select(r.id)} style={{borderTopWidth:1,borderColor:'#dce6e3',paddingVertical:22,gap:9}}>
 <View style={{flexDirection:'row',justifyContent:'space-between'}}><Text style={{fontWeight:'700',fontSize:19,color:ink}}>{r.name}</Text><Text style={{color:green}}>{r.blocked?'Opted out':r.stage}</Text></View>
 <Text numberOfLines={1} style={{fontSize:16,color:'#47625d'}}>{r.events.at(-1)?.value}</Text></Pressable>)}</ScrollView>}
 </KeyboardAvoidingView></SafeAreaView>
}


