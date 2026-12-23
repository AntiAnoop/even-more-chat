import {chromium} from 'playwright-core'
import {createServer} from 'vite'
import {createServer as socket} from 'node:net'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'

export const launch=()=>chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})})
// Uses port 5173, or the next free one. Its own cache, so a running demo is never disturbed.
export async function startWeb(key){
 process.env.VITE_SUPABASE_PUBLISHABLE_KEY=key
 const cacheDir=await mkdtemp(join(tmpdir(),'crm-vite-'))
 const web=await createServer({root:'web',cacheDir,logLevel:'warn',server:{host:'127.0.0.1',port:5173,strictPort:false}})
 const close=async()=>{await web.close();await rm(cacheDir,{recursive:true,force:true})}
 try{await web.listen()}catch(problem){await close();throw problem}
 return {url:'http://127.0.0.1:'+web.httpServer.address().port,close}
}
const free=port=>new Promise((resolve,reject)=>{const s=socket().once('error',reject).listen(port,'127.0.0.1',()=>{const found=s.address().port;s.close(()=>resolve(found))})})
// The real app and the real SQL together, with made-up accounts and no mocks. Several of these can run at once.
export async function withDemo(work){
 const {startDemo,people}=await import('../server/demo.ts')
 const web=await startWeb('local-demo-only')
 let demo,browser
 try{
   // The app always calls port 54321. When that is taken, the browser forwards its calls to this run's own port.
   let port=await free(54321).catch(()=>free(0))
   const start=()=>startDemo({port,origin:web.url,every:300})
   demo=await start().catch(async()=>{port=await free(0);return start()})
   browser=await launch()
   const open=async(email,width)=>{
     const page=await browser.newPage({viewport:{width,height:800}})
     page.setDefaultTimeout(12000)
     if(port!==54321)await page.route('http://127.0.0.1:54321/**',route=>route.continue({url:route.request().url().replace(':54321/',`:${port}/`)}))
     const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(/Content Security Policy/.test(m.text()))errors.push(m.text())})
     const click=name=>page.getByRole('button',{name,exact:true}).click()
     await page.goto(web.url+'/',{timeout:60000}) // The first start also prepares the site, which is slow on a busy machine.
     await page.getByLabel('Email',{exact:true}).fill(email)
     await page.getByLabel('Password').fill('anything')
     await click('Sign in')
     const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
     return {page,click,fits,errors}
   }
   // Signs in and opens the demo workspace.
   const enter=async(email,width)=>{const session=await open(email,width);await session.click('Open workspace');return session}
   await work({demo,people,open,enter,until,shot})
 }finally{await browser?.close();await web.close();await demo?.close()}
}
// The simulator works in rounds, so refresh until the result appears.
async function until(session,refresh,found){
 for(let i=0;i<60;i++){
   await session.click(refresh)
   try{await found().waitFor({timeout:400});return}catch{/* Not there yet */}
 }
 throw Error('Not shown after refreshing: '+found())
}
async function shot(page,name){if(process.env.SHOTS)await page.screenshot({path:process.env.SHOTS+'/'+name+'.png'})}
