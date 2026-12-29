import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {home,showcase,startDemo} from '../server/demo.ts'

// The installed app on an emulator, driven by touch, with the real demo behind it.
const app='app.crmtest.phone',adb=(...args)=>execFileSync('adb',args,{encoding:'utf8',maxBuffer:3e7})
const mine=home();assert.ok(mine.length,'This computer has no home-network address')
const demo=await startDemo({phone:mine});await showcase(demo)
const shot=name=>writeFileSync(`phone-shots/${name}.png`,execFileSync('adb',['exec-out','screencap','-p'],{maxBuffer:3e7}))
const plain=text=>text.replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(+n)).replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')
function screen(){
 try{adb('shell','uiautomator','dump','/sdcard/ui.xml')}catch{return []}
 return [...adb('exec-out','cat','/sdcard/ui.xml').matchAll(/<node [^>]*>/g)].map(([node])=>{
   const of=name=>plain(new RegExp(` ${name}="([^"]*)"`).exec(node)?.[1]??''),b=of('bounds').match(/\d+/g)?.map(Number)??[0,0,0,0]
   return {text:of('text'),label:of('content-desc'),kind:of('class'),taps:of('clickable')==='true',on:of('enabled')==='true',x:(b[0]+b[2])>>1,y:(b[1]+b[3])>>1,high:b[3]-b[1]}
 })
}
async function find(match,what,tries=40){
 let nodes=[]
 for(let i=0;i<tries;i++){nodes=screen();const hit=nodes.find(n=>n.high>0&&match(n));if(hit)return hit;await wait(700)}
 shot('failed');throw Error(`Not on screen: ${what}. Seen: ${nodes.map(n=>n.label||n.text).filter(Boolean).join(' | ').slice(0,900)}`)
}
// A heading can have the same words as its button.
const button=name=>find(n=>n.taps&&n.on&&(n.label===name||n.text===name),'button '+name),shows=text=>find(n=>n.text.includes(text)||n.label.includes(text),text)
const tap=async name=>{const n=await button(name);adb('shell','input','tap',String(n.x),String(n.y));await wait(500)}
// The menu is longer than the screen.
const reach=async name=>{for(let i=0;i<8&&!screen().some(n=>n.taps&&n.on&&n.high>60&&(n.label===name||n.text===name));i++){adb('shell','input','swipe','540','1600','540','900','400');await wait(900)}await tap(name)}
const field=name=>find(n=>n.on&&n.kind.endsWith('EditText')&&(n.label===name||n.text===name),'field '+name)
const type=async(name,text)=>{const n=await field(name);adb('shell','input','tap',String(n.x),String(n.y));await wait(700);adb('shell','input','text',text.replaceAll(' ','%s'));await wait(400)}
const back=async()=>{adb('shell','input','keyevent','4');await wait(700)}
// Closes the keyboard only when it is open. Otherwise Back would leave the page.
const keys=async()=>{if(/mInputShown=true/.test(adb('shell','dumpsys','input_method')))await back()}
try{
 adb('shell','monkey','-p',app,'-c','android.intent.category.LAUNCHER','1')
 await shows('With your computer');shot('1-start')
 // First everything on the phone alone, with no connection at all.
 adb('shell','cmd','connectivity','airplane-mode','enable');await wait(1500)
 const from=Date.now();await tap('Start');await field('Email');console.log('demo ready after',Date.now()-from,'ms')
 await type('Email','owner@demo.test');await type('Password','demo');await keys();await tap('Sign in')
 await tap('Open workspace');await shows('Mira Example');shot('1a-alone-chats')
 await tap('Open conversation with Mira Example');await shows('Hello, are BBA admissions open')
 await type('Reply','No computer needed');await tap('Send reply');await keys();await shows('No computer needed')
 // A photo from the phone's own files, larger than the limit.
 await tap('Attach and more');await tap('Attach a file');await tap('Choose file');await wait(2500);shot('1b-picker')
 // Its preview button also carries the name, so the exact name is needed.
 const photo=await find(n=>n.text==='campus.png','the photo in the file picker');adb('shell','input','tap',String(photo.x),String(photo.y))
 await shows('Chosen picture');shot('1c-photo');await tap('Send file');await shows('Picture campus.jpg');await wait(3000);shot('1d-alone-chat')
 await tap('Back to Chats');await tap('Leads');await tap('Open lead Mira Example');await shows('Lead info');await tap('Back to Leads');await tap('More');await reach('Reports');await shows('New leads');shot('1e-alone-reports')
 adb('shell','input','keyevent','3');await wait(2500);adb('shell','monkey','-p',app,'-c','android.intent.category.LAUNCHER','1');await shows('New leads')
 assert.ok(!adb('logcat','-d','-s','AndroidRuntime:E').includes('Process: '+app),'The app crashed')
 // Then the other way, with the demo on a computer.
 adb('shell','am','force-stop',app);adb('shell','cmd','connectivity','airplane-mode','disable');await wait(5000)
 adb('shell','monkey','-p',app,'-c','android.intent.category.LAUNCHER','1');await shows('With your computer')
 // The new demo inside does not know the saved session: it asks to sign in, without a scary error.
 await tap('Start');await shows('Please sign in again.');shot('1f-reopened')
 await type('Email','owner@demo.test');await type('Password','demo');await keys();await tap('Sign in');await tap('Open workspace');await shows('Mira Example')
 adb('shell','am','force-stop',app);adb('shell','monkey','-p',app,'-c','android.intent.category.LAUNCHER','1')
 await type('Computer address','8.8.8.8');await keys();await tap('Connect');await shows('Type the four numbers');shot('2-refused')
 const box=await field('Computer address');adb('shell','input','tap',String(box.x),String(box.y));adb('shell','input','keyevent','KEYCODE_MOVE_END',...Array(9).fill('KEYCODE_DEL'));await wait(400)
 adb('shell','input','text','10.0.2.2');await keys();await tap('Connect')
 await type('Email','owner@demo.test');await type('Password','demo');await keys();shot('3-sign-in');await tap('Sign in')
 await tap('Open workspace');await shows('Mira Example');shot('4-chats')
 await tap('Open conversation with Mira Example');await shows('Hello, are BBA admissions open');shot('5-chat')
 await type('Reply','Hello from the phone');shot('6-typing')
 // The message box sits right above the keyboard. Its height is in points of the screen, about 2.6 to a dp here.
 const top=/mFrame=\[0,(\d+)\]/.exec(adb('shell','dumpsys','window','InputMethod'))
 console.log('keyboard frame',top?.[0],'message box',JSON.stringify(await field('Reply')))
 await tap('Send reply');await keys();await shows('Hello from the phone')
 const sent=(await demo.db.query("select count(*)::int n from crm_fake.outbound_intents where body='Hello from the phone'")).rows[0].n;assert.equal(sent,1)
 await wait(3000);shot('7-sent');await tap('Back to Chats')
 await tap('Leads');await tap('Open lead Mira Example');await shows('Lead info');shot('8-lead');await tap('Back to Leads')
 await tap('Tasks');await shows('Send the fee structure');shot('9-tasks')
 await tap('More');await shows('Demo Academy');shot('10-more');await reach('Reports');await shows('New leads');shot('11-reports')
 // Leaving and coming back keeps the page.
 adb('shell','input','keyevent','3');await wait(2500);adb('shell','monkey','-p',app,'-c','android.intent.category.LAUNCHER','1');await shows('New leads');shot('12-back')
 assert.match(adb('shell','pidof',app),/\d/);assert.ok(!adb('logcat','-d','-s','AndroidRuntime:E').includes('Process: '+app),'The app crashed')
 console.log('PASS the test app on an Android emulator')
}catch(problem){shot('failed');throw problem}finally{await demo.close()}
