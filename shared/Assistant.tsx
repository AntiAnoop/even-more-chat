import React from 'react'
import type {Session} from './data'
import {Muted} from './ui'

export default function Assistant(_:Session & {denied:()=>void}){
 return <Muted>Loading…</Muted>
}
