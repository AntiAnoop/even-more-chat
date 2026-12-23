import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {fill,say,sayName,speak,when} from '../shared/say.ts'
import {hindi} from '../shared/hindi.ts'
import {settings} from '../shared/hindi-settings.ts'
import {presets} from '../shared/crm.ts'

test('English is untouched, and Hindi falls back to English',()=>{
 speak('en');assert.equal(say('Chats'),'Chats')
 speak('hi')
 try{
   assert.equal(say('Chats'),'चैट');assert.equal(say('Unread 1,250'),'नई 1,250');assert.equal(say('3 of 6 done'),'3/6 पूरे')
   assert.equal(say('Demo Academy · Practice mode'),'Demo Academy · अभ्यास मोड')
   assert.equal(say('Delivered: 3 · Not delivered: 1'),say('Delivered')+': 3 · नहीं पहुँचा: 1');assert.equal(say('Template: Won: today'),'टेम्पलेट: Won: today')
   for(const same of ['Something new','constructor','+919800000001',''])assert.equal(say(same),same)
   assert.equal(say(null),null)
   assert.equal(sayName('Open lead $& Mira'),'$& Mira की लीड खोलें');assert.equal(say('Open lead Mira'),'Open lead Mira')
 }finally{speak('en')}
})
test('dates follow the chosen language, inside sentences too',()=>{
 const day=()=>when('2026-12-05T06:00:00Z',{day:'numeric',month:'long',timeZone:'Asia/Kolkata'})
 assert.equal(fill('Expected *','$& 5 Dec'),'Expected $& 5 Dec')
 speak('hi')
 try{assert.equal(day(),'5 दिसंबर');assert.equal(say(fill('Raised to 100 a day on *.',day())),'रोज़ 100 की गई, 5 दिसंबर को।')}finally{speak('en')}
 // A date written any other way would stay in the device's language.
 const direct=readdirSync('shared').filter(f=>/\.tsx?$/.test(f)&&f!=='say.ts'&&/toLocale(Date|Time)String|toLocaleString\(\[/.test(readFileSync('shared/'+f,'utf8')));assert.deepEqual(direct,[])
})
test('every translation keeps its numbers, and none is a stage name',()=>{
 for(const [from,to] of Object.entries(hindi))for(const mark of ['#','*'])assert.equal(to.split(mark).length,from.split(mark).length,from)
 for(const stage of Object.values(presets).flat().map(s=>s[0]))assert.ok(!Object.hasOwn(hindi,stage)||['Won','Lost'].includes(stage),stage)
 // The second list is merged into the first, so a phrase in both would hide one of them.
 const daily=readFileSync('shared/hindi.ts','utf8').replace(/\.\.\.settings,/,'').split('\n').slice(1).join('\n').replace('export const hindi:Record<string,string>=','(')+')',own=eval(daily.slice(daily.indexOf('({'))) as object
 for(const k of Object.keys(settings))assert.ok(!Object.hasOwn(own,k),'twice: '+k)
 // A translation nobody uses is usually one whose English text changed.
 const code=readdirSync('shared').filter(f=>/\.tsx?$/.test(f)&&!f.startsWith('hindi')).map(f=>readFileSync('shared/'+f,'utf8')).join('\n').replace(/\\'/g,"'").replace(/&apos;/g,"'")
 // History is written by the database, in small letters.
 const events=readdirSync('supabase/migrations').map(f=>readFileSync('supabase/migrations/'+f,'utf8')).join('\n')
 const lost=Object.keys(hindi).filter(k=>!/[#*]/.test(k)&&!code.includes(k)&&!events.includes("'"+k[0].toLowerCase()+k.slice(1))&&!k.startsWith('You are the ')&&!k.includes(' · '))
 assert.deepEqual(lost,[])
})
