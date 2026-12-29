import React from 'react'
import {View} from 'react-native'
import {when} from './say'
import {addDays,weekday} from './visit'
import {Row,Tap} from './ui'

// One week of days to choose from, Monday first, with the weeks before and after.
export default function Week({day,pick}:{day:string,pick:(day:string)=>void}){
 const monday=addDays(day,1-weekday(day))
 return <><Row between><Tap raw label="←" hint="Previous week" press={()=>pick(addDays(day,-7))}/><Tap label="Today" press={()=>pick('')}/><Tap raw label="→" hint="Next week" press={()=>pick(addDays(day,7))}/></Row>
 <View style={{flexDirection:'row',gap:3}}>{Array.from({length:7},(_,i)=>addDays(monday,i)).map(d=>
 <Tap key={d} raw style={{flex:1,minHeight:56,paddingHorizontal:0,borderRadius:12}} label={when(d+'T00:00:00Z',{timeZone:'UTC',weekday:'narrow'})+'\n'+Number(d.slice(-2))} hint={when(d+'T00:00:00Z',{timeZone:'UTC',weekday:'long',month:'long',day:'numeric'})} selected={day===d} press={()=>pick(d)}/>)}</View></>
}
