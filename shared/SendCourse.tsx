import React,{useRef} from 'react'
import {z} from 'zod'
import type {Place} from './ChatFiles'
import {CourseFacts} from './Courses'
import {courseList} from './course'
import {requestId} from './crm'
import {useAction,useLoad} from './data'
import {Body,Card,Muted,Notice,Tap} from './ui'

export default function SendCourse({workspace,client,thread,close,changed}:Place & {close:()=>void,changed:()=>void}){
 const list=useLoad(async()=>courseList.parse((await client.rpc('list_courses',{workspace}).throwOnError()).data),workspace),{act,busy,problem,warn}=useAction(changed),requests=useRef(new Map<string,string>())
 const send=async(course:string)=>{
   const request=requests.current.get(course)??requestId();requests.current.set(course,request)
   let state=''
   if(await act(async()=>{state=z.string().parse((await client.rpc('send_course',{workspace,thread,request,course}).throwOnError()).data)},{changed:'This course has just changed.'})){if(['queued','sent','sending','unknown'].includes(state)){close();changed()}else warn('Check the chat before trying again.')}else list.reload()
 }
 return <>{!!problem&&<Notice>{problem}</Notice>}{list.failed?<Notice>Could not load courses.</Notice>:!list.data?<Muted>Loading…</Muted>:!list.data.courses.length?<Muted>There are no courses yet. An owner or manager adds them in Courses.</Muted>:list.data.courses.map(c=><Card key={c.id}><Body strong raw>{c.name}</Body><CourseFacts course={c}/>
 <Tap label="Send this course" hint={'Send course '+c.name} tone="primary" disabled={busy} press={()=>void send(c.id)}/></Card>)}</>
}
