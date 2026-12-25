import React from 'react'
import type {Session} from './data'
import {Heading} from './ui'
export default function Visits(_:Session & {denied:()=>void}){return <Heading>Site visits</Heading>}
