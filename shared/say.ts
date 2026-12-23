import {hindi} from './hindi.ts'

export const tongues=[['en','English'],['hi','हिन्दी']] as const
let language='en'
export const speak=(next:string)=>{language=next==='hi'?'hi':'en'}
const starts=Object.entries(hindi).filter(([k])=>k.endsWith('*')).map(([k,v])=>[k.slice(0,-1),v] as const)
const find=(text:string)=>{
 if(Object.hasOwn(hindi,text))return hindi[text]
 const numbers:string[]=[],shape=text.replace(/\d[\d,.]*\d|\d/g,n=>{numbers.push(n);return '#'})
 return numbers.length&&Object.hasOwn(hindi,shape)?hindi[shape].replace(/#/g,()=>numbers.shift()??''):undefined
}
// "Delivered: 3" keeps its value: only the label is ours for sure.
const piece=(part:string)=>{
 const hit=find(part);if(hit!==undefined)return hit
 const at=part.indexOf(': '),label=at>0?find(part.slice(0,at)):undefined
 return label===undefined?part:label+part.slice(at)
}
// Words of the app in the chosen language. Whatever has no translation stays in English.
export function say(text:string):string
export function say<T>(text:T):T
export function say(text:unknown){
 if(language==='en'||typeof text!=='string')return text
 return find(text)??text.split(' · ').map(piece).join(' · ')
}
// Dates and times in the app's language. In English they follow the device, as before.
export const when=(at:string|number,show:Intl.DateTimeFormatOptions)=>new Date(at).toLocaleString(language==='hi'?'hi-IN':[],show)
// A sentence with a date in it, such as "Expected *".
export const fill=(text:string,value:string)=>say(text).replace('*',()=>value)
// For names read aloud, such as "Open lead Mira". Only the words before the name change.
export function sayName(text:string){
 if(language==='en')return text
 const hit=say(text)
 if(hit!==text)return hit
 const start=starts.find(([words])=>text.startsWith(words)&&text.length>words.length)
 return start?start[1].replace('*',()=>text.slice(start[0].length)):text
}
