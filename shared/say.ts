import {hindi} from './hindi.ts'

export const tongues=[['en','English'],['hi','हिन्दी']] as const
let language='en'
export const speak=(next:string)=>{language=next==='hi'?'hi':'en'}
// Sentences that begin with our words and have a name in them. The one with the most words of ours wins: "Edit deal *" before "Edit *".
const named=Object.entries(hindi).filter(([k])=>k.includes('*')&&!k.startsWith('*')).sort(([a],[b])=>b.replace(/[*#]/g,'').length-a.replace(/[*#]/g,'').length).map(([k,v])=>({marks:k.match(/[*#]/g)!,to:v,
 like:new RegExp('^'+k.replace(/[.?+^$(){}|[\]\\]/g,'\\$&').replace(/[*#]/g,m=>m==='*'?'(.+)':'(\\d[\\d,.]*)')+'$','su')}))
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
// A sentence with names, dates or a customer's words in it, such as "Expected *". Each * takes the next value.
export const fill=(text:string,...values:string[])=>{let n=0;return say(text).replace(/\*/g,()=>values[n++]??'')}
// A word that is also an example stage name, such as "Cancelled", cannot be a key itself. It has one of its own.
export const sayAs=(text:string,key:string)=>{const word=say(key);return word===key?text:word}
// A line of history from the database: "Deal added: Hostel". The part after the colon is somebody's own words, unless it says why nothing was sent.
export const sayEvent=(body:string)=>language==='en'?body:body.split('\n').map(line=>{
 const why=/^(Message not sent|Template not sent): (.)(.*)$/.exec(line)
 if(why)return say(why[1])+': '+say(why[2].toUpperCase()+why[3])
 // What a merged duplicate had: "It also had: Stage: Visit; Another agent".
 return line.startsWith('It also had: ')?say('It also had')+': '+line.slice(13).split('; ').map(piece).join('; '):piece(line)
}).join('\n')
// For names read aloud, such as "Open lead Mira" or "Move Mira to New". Only our words change, never the name.
// Use it only for text the app wrote itself: a message that starts with "Edit" would match as well.
export function sayName(text:string){
 if(language==='en')return text
 const hit=say(text)
 if(hit!==text)return hit
 for(const {like,marks,to} of named){
   const found=like.exec(text);if(!found)continue
   const next={'*':0,'#':0},of=(mark:'*'|'#')=>found.slice(1).filter((_,i)=>marks[i]===mark)
   return to.replace(/[*#]/g,m=>of(m as '*')[next[m as '*']++])
 }
 return text
}
