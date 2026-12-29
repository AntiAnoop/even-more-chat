import React,{useState} from 'react'
import {say} from './say'
import {Row,Tap} from './ui'
// Examples that fit the business first. The rest are one tap away, because a business is never only one thing.
export default function Examples({all,mine,press,hint=name=>'Start from '+name,disabled=false}:{all:string[],mine:string[],press:(name:string)=>void,hint?:(name:string)=>string,disabled?:boolean}){
 const fit=all.filter(name=>mine.includes(name)),[every,show]=useState(false),shown=every||!fit.length?all:fit
 return <Row>{shown.map(name=><Tap key={name} label={name} hint={hint(say(name))} disabled={disabled} press={()=>press(name)}/>)}
 {shown.length<all.length&&<Tap tone="quiet" label="More examples" press={()=>show(true)}/>}</Row>
}
