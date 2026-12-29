import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {fill,say,sayAs,sayEvent,sayName,speak,when} from '../shared/say.ts'
import {hindi} from '../shared/hindi.ts'
import {settings} from '../shared/hindi-settings.ts'
import {ads} from '../shared/hindi-ads.ts'
import {shop} from '../shared/hindi-shop.ts'
import {people} from '../shared/hindi-people.ts'
import {assistant} from '../shared/hindi-assistant.ts'
import {sections} from '../shared/hindi-sections.ts'
import {properties} from '../shared/hindi-properties.ts'
import {payments} from '../shared/hindi-payments.ts'
import {visits} from '../shared/hindi-visits.ts'
import {visitLead} from '../shared/hindi-visit-lead.ts'
import {visitAuto} from '../shared/hindi-visit-auto.ts'
import {hindiOwn} from '../shared/hindi-own.ts'
import {courses} from '../shared/hindi-courses.ts'
import {members} from '../shared/hindi-members.ts'
import {quotes} from '../shared/hindi-quotes.ts'
import {jobs} from '../shared/hindi-jobs.ts'
import {packages} from '../shared/hindi-packages.ts'
import {rooms} from '../shared/hindi-rooms.ts'
import {bookings} from '../shared/hindi-bookings.ts'
import {vehicles} from '../shared/hindi-vehicles.ts'
import {food} from '../shared/hindi-food.ts'
import {finance} from '../shared/hindi-finance.ts'
import {trade} from '../shared/hindi-trade.ts'
import {ready} from '../shared/hindi-ready.ts'
import {later} from '../shared/hindi-later.ts'
import {cash} from '../shared/hindi-money.ts'
import {boss} from '../shared/hindi-owner.ts'
import {rewards} from '../shared/hindi-rewards.ts'
import {gifts} from '../shared/hindi-gifts.ts'
import {desk} from '../shared/hindi-desk.ts'
import {classes} from '../shared/hindi-classes.ts'
import {before} from '../shared/hindi-before.ts'
import {collections} from '../shared/hindi-collections.ts'
import {dealerPrices} from '../shared/hindi-dealer-prices.ts'
import {branches} from '../shared/hindi-branches.ts'
import {dine} from '../shared/hindi-dine.ts'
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
test('sentences with names inside keep the names',()=>{
 assert.equal(fill('Type * to confirm','A * B'),'Type A * B to confirm');assert.equal(sayEvent('Deal added: Open'),'Deal added: Open')
 speak('hi')
 try{
   assert.equal(fill('Type * to confirm','A * B'),'पक्का करने के लिए A * B लिखें');assert.equal(fill('Every * at *','Mon','10 am'),'हर Mon को 10 am पर')
   assert.equal(sayName('Move Mira to $& New'),'Mira को $& New में ले जाएँ');assert.equal(sayName('Edit deal Hostel'),'सौदा Hostel बदलें');assert.equal(sayName('Step 12 moves to 5 star'),'चरण 12 लीड को 5 star में ले जाए')
   // Somebody's own words stay, even when they are words of the app.
   assert.equal(sayEvent('Deal added: Open · Done'),'सौदा जोड़ा: Open · Done');assert.equal(sayEvent('New → Won'),'New → Won')
   assert.equal(sayEvent('Template not sent: the lead has no phone number'),'टेम्पलेट नहीं भेजा गया: लीड का फ़ोन नंबर नहीं है')
   assert.equal(sayEvent('Merged with duplicate: Mira\nIt also had: Stage: Visit; Another agent'),'डुप्लिकेट लीड मिलाई: Mira\nउसमें यह भी था: चरण: Visit; दूसरा एजेंट')
   assert.equal(say('Cancelled'),'Cancelled');assert.equal(sayAs('Cancelled','Cancelled state'),'रद्द')
 }finally{speak('en')}
 assert.equal(sayAs('Cancelled','Cancelled state'),'Cancelled')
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
 // The lists are merged into one, so a phrase in two of them would hide one.
 const daily=readFileSync('shared/hindi.ts','utf8').replace(/\.\.\.(settings|ads|shop|assistant|sections|properties|visits|payments|visitLead|visitAuto|hindiOwn|courses|people|members|quotes|jobs|packages|rooms|bookings|vehicles|food|finance|trade|ready|later|cash|boss|rewards|gifts|desk|classes|before|collections|dealerPrices|branches|dine),/g,'').replace(/^import .*\n/gm,'').replace('export const hindi:Record<string,string>=','(')+')',own=eval(daily.slice(daily.indexOf('({'))) as object
 const lists=[own,settings,ads,shop,assistant,sections,properties,visits,payments,visitLead,visitAuto,hindiOwn,courses,people,members,quotes,jobs,packages,rooms,bookings,vehicles,food,finance,trade,ready,later,cash,boss,rewards,gifts,desk,classes,before,collections,dealerPrices,branches,dine].flatMap(l=>Object.keys(l));assert.deepEqual(lists.filter((k,i)=>lists.indexOf(k)!==i),[],'twice')
 // A translation nobody uses is usually one whose English text changed.
 const code=readdirSync('shared').filter(f=>/\.tsx?$/.test(f)&&!f.startsWith('hindi')).map(f=>readFileSync('shared/'+f,'utf8')).concat(readFileSync('mobile/Inside.tsx','utf8')).join('\n').replace(/\\'/g,"'").replace(/&apos;/g,"'")
 // The database writes history in small letters, and a lead's activity and reasons in whole sentences: 'Deal added: ', 'Template not sent: ' and a reason.
 const events=readdirSync('supabase/migrations').map(f=>readFileSync('supabase/migrations/'+f,'utf8')).join('\n')
 const written=(k:string)=>["'","E'\\n",'not sent: '].some(before=>events.includes(before+k.replace(/'/g,"''")))
 // Three kinds of history are put together from parts in SQL, so the whole sentence is not in it.
 const joined=(k:string)=>/^Higher daily (message|automation) limit (requested|declined by operator)$|^Webhook (removed|turned on|turned off)$/.test(k)
 const lost=Object.keys(hindi).filter(k=>!/[#*]/.test(k)&&!code.includes(k)&&!joined(k)&&!written(k)&&!written(k[0].toLowerCase()+k.slice(1))&&!k.startsWith('You are the ')&&!k.includes(' · '))
 assert.deepEqual(lost,[])
})
