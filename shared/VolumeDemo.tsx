import React,{useState} from 'react'
import {Body,Card,Heading,Muted,Notice,Row,Tap} from './ui'
import {simulateVolume,scenarios,volumes,type Scenario} from './volume'

const labels={
 blocked:'Blocked before sending',queued:'Still queued',unknown:'Unconfirmed attempts',
 failed:'Failed attempts',sent:'Sent only',delivered:'Delivered but unread',read:'Read messages'
}
const format=(n:number)=>n.toLocaleString('en-US')

export default function VolumeDemo(){
 const [total,setTotal]=useState(1000)
 const [mode,setMode]=useState<Scenario>('Typical day')
 const counts=simulateVolume(total,mode)
 return <Card>
   <Heading>Volume simulator</Heading>
   <Muted>Fixed examples only. No messages are sent or limits used. These figures do not measure capacity.</Muted>
   <Body strong>Simulated recipients</Body>
   <Row>{volumes.map(n=><Tap key={n} label={format(n)} selected={total===n} press={()=>setTotal(n)}/>)}</Row>
   <Row>{scenarios.map(s=><Tap key={s} label={s} selected={mode===s} press={()=>setMode(s)}/>)}</Row>
   {(Object.keys(labels) as Array<keyof typeof labels>).map(k=><Row between key={k}>
     <Body>{labels[k]}</Body><Body strong raw>{format(counts[k])}</Body>
   </Row>)}
   {counts.unknown>0&&<Notice>Check unconfirmed attempts before retrying to avoid duplicates.</Notice>}
 </Card>
}
