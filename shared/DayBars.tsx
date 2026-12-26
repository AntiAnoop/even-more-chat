import React,{useState} from 'react'
import {Pressable,View} from 'react-native'
import {when} from './say'
import {Body,Muted,Row,color} from './ui'

const day=(d:string)=>when(d.slice(0,10)+'T00:00:00',{day:'numeric',month:'short'})
// One bar for each day. show: how a number is written, for example as money.
export default function DayBars({rows,show=String}:{rows:{day:string,n:number}[],show?:(n:number)=>string}){
 const [picked,pick]=useState<number|null>(null)
 const top=Math.max(1,...rows.map(r=>r.n)),at=picked===null?null:rows[picked]
 return <View style={{gap:6}}><Body>{at?`${day(at.day)}: ${show(at.n)}`:`Busiest day: ${show(Math.max(...rows.map(r=>r.n)))}`}</Body>
 <View style={{height:120,flexDirection:'row',alignItems:'flex-end',gap:rows.length>31?1:2,borderBottomWidth:1,borderColor:color.line}}>
 {rows.map((r,i)=><Pressable key={r.day} accessibilityRole="button" accessibilityLabel={`${day(r.day)}: ${show(r.n)}`} onPress={()=>pick(i)} onHoverIn={()=>pick(i)} onHoverOut={()=>pick(null)} style={{flex:1,height:'100%',justifyContent:'flex-end',alignItems:'center'}}>
 <View style={{width:'100%',maxWidth:24,height:`${r.n/top*100}%`,minHeight:r.n?3:0,backgroundColor:color.accent,opacity:picked===null||picked===i?1:.45,borderTopLeftRadius:4,borderTopRightRadius:4}}/></Pressable>)}</View>
 <Row between><Muted>{day(rows[0].day)}</Muted><Muted>{day(rows[rows.length-1].day)}</Muted></Row></View>
}
