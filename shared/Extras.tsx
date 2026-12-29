import React,{useRef,useState} from 'react'
import {View} from 'react-native'
import {Told,useBar} from './Shell'
import {useShelf} from './Collections'
import type {Shop} from './Order'
import {useAction} from './data'
import {useUnsaved} from './leave'
import {fill} from './say'
import {paiseOf,typed,type Product} from './shop'
import type {Shelf} from './shelf'
import {Card,Field,Muted,Notice,Row,Tap} from './ui'

type Scope=Shop&{p:Product,denied:()=>void,close:()=>void}
export default function Extras(props:Scope){
 const shelf=useShelf(props);useBar({title:'Extras',back:props.close,backLabel:'Back to the product'})
 return shelf.failed?<Notice>Could not load the extras.</Notice>:!shelf.data?<Muted>Loading…</Muted>:<Form {...props} start={shelf.data.extras[props.p.id]}/>
}
function Form({client,workspace,p,denied,close,start}:Scope&{start?:Shelf['extras'][string]}){
 const {busy,problem,act}=useAction(denied),[list,set]=useState(()=>(start?.list??[]).map(e=>({name:e.name,price:e.price?typed(e.price):''}))),now=JSON.stringify(list),first=useRef(now).current;useUnsaved(now!==first)
 const clean=list.map(e=>({name:e.name.trim(),price:e.price.trim()?paiseOf(e.price):0})),names=clean.map(e=>e.name.toLowerCase()),wrong=clean.some(e=>!e.name||e.price==null||e.price>1e8-1),twice=new Set(names).size<names.length
 const save=async()=>{if(await act(async()=>{await client.rpc('save_extras',{workspace,product:p.id,expected:start?.version??null,add_ons:clean}).throwOnError()}))close()}
 return <>{!!problem&&<Told>{problem}</Told>}<Card><Muted>What a customer can add or ask for, such as extra cheese, less spicy or gift wrap. Leave the price empty when it is free.</Muted>
 {list.map((e,i)=><View key={i} style={{gap:4}}><View style={{flexDirection:'row',gap:12}}><View style={{flex:2}}><Field label={fill('Extra *',String(i+1))} maxLength={30} editable={!busy} value={e.name} onChangeText={name=>set(list.map((x,j)=>j===i?{...x,name}:x))}/></View><View style={{flex:1}}><Field label={fill('Adds, extra *',String(i+1))} placeholder="₹0" keyboardType="decimal-pad" maxLength={10} editable={!busy} value={e.price} onChangeText={price=>set(list.map((x,j)=>j===i?{...x,price}:x))}/></View></View><Row><Tap tone="quiet" label="Remove" hint={fill('Remove extra *',String(i+1))} disabled={busy} press={()=>set(list.filter((_,j)=>j!==i))}/></Row></View>)}
 {twice&&<Muted>Two extras have the same name.</Muted>}{list.length<12&&<Row><Tap label="Add an extra" disabled={busy} press={()=>set([...list,{name:'',price:''}])}/></Row>}</Card>
 <Row><Tap tone="primary" label="Save extras" disabled={busy||wrong||twice||now===first} press={()=>void save()}/></Row></>
}
