import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {say,sayName,speak} from '../shared/say.ts'
import {hindi} from '../shared/hindi.ts'
import {presets} from '../shared/crm.ts'

test('English is untouched, and Hindi falls back to English',()=>{
 speak('en');assert.equal(say('Chats'),'Chats')
 speak('hi')
 try{
   assert.equal(say('Chats'),'चैट');assert.equal(say('Unread 1,250'),'नई 1,250');assert.equal(say('3 of 6 done'),'3/6 पूरे')
   assert.equal(say('Demo Academy · Practice mode'),'Demo Academy · अभ्यास मोड')
   for(const same of ['Something new','constructor','+919800000001',''])assert.equal(say(same),same)
   assert.equal(say(null),null)
   assert.equal(sayName('Open lead $& Mira'),'$& Mira की लीड खोलें');assert.equal(say('Open lead Mira'),'Open lead Mira')
 }finally{speak('en')}
})
test('every translation keeps its numbers, and none is a stage name',()=>{
 for(const [from,to] of Object.entries(hindi))for(const mark of ['#','*'])assert.equal(to.split(mark).length,from.split(mark).length,from)
 for(const stage of Object.values(presets).flat().map(s=>s[0]))assert.ok(!Object.hasOwn(hindi,stage)||['Won','Lost'].includes(stage),stage)
 // A translation nobody uses is usually one whose English text changed.
 const code=readdirSync('shared').filter(f=>/\.tsx?$/.test(f)&&f!=='hindi.ts').map(f=>readFileSync('shared/'+f,'utf8')).join('\n').replace(/\\'/g,"'").replace(/&apos;/g,"'")
 const lost=Object.keys(hindi).filter(k=>!/[#*]/.test(k)&&!code.includes(k)&&!k.startsWith('You are the ')&&!k.includes(' · '))
 assert.deepEqual(lost,[])
})
