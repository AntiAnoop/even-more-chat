// Draws every brand picture from mark.svg. Run from a folder with the project's packages:
//   CHROME_PATH=/path/to/chrome node brand/render.mjs [folder with app screens]
// App screens are PNG files named chats, chat, leads and reports, taken from the demo at 400x582, scale 2.7.
import {existsSync,readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
const {chromium}=createRequire(process.cwd()+'/')('playwright-core')
const here=dirname(fileURLToPath(import.meta.url)),screens=process.argv[2]
const mark=readFileSync(join(here,'mark.svg'),'utf8'),png=f=>'data:image/png;base64,'+readFileSync(f).toString('base64')
const light=mark.replaceAll('#0B3D30','#fff').replaceAll('#FFB41F','#0B3D30')
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
const draw=async(file,w,h,body,clear=false)=>{
 const page=await browser.newPage({viewport:{width:w,height:h}})
 await page.setContent(`<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&display=block" rel="stylesheet"><style>*{box-sizing:border-box;margin:0}body{width:${w}px;height:${h}px;overflow:hidden;font-family:"Baloo 2";color:#0B3D30;${clear?'':'background:#FFB41F'}}svg{display:block}.c{height:100%;display:grid;place-items:center}</style>${body}`,{waitUntil:'networkidle'})
 if(body.includes('<b')&&!await page.evaluate(async()=>{await document.fonts.ready;return document.fonts.check('800 40px "Baloo 2"')&&[...document.fonts].some(f=>f.status==='loaded')}))throw Error('The brand typeface did not load')
 await page.screenshot({path:join(here,file),omitBackground:clear});await page.close()
}
const size=(svg,n)=>svg.replace('<svg ',`<svg width="${n}" height="${n}" `)
const word=(svg,colour)=>`<div class="c" style="color:${colour}"><div style="display:flex;align-items:center;gap:4px">${size(svg,230)}<b style="font-size:170px;font-weight:800;letter-spacing:-.025em;line-height:1;padding-top:26px">Pakkachat</b></div></div>`
const bub=(t,me)=>`<b style="display:block;width:fit-content;font-size:27px;font-weight:700;line-height:1.2;padding:14px 24px 10px;margin:0 0 14px ${me?'auto':'0'};border-radius:${me?'24px 24px 4px 24px':'24px 24px 24px 4px'};background:${me?'#0B3D30':'#fff'};color:${me?'#fff':'#10231D'}">${t}</b>`
const jobs=[
 ['play/icon-512.png',512,512,`<div class="c">${size(mark,512)}</div>`],
 ['icon-1024.png',1024,1024,`<div class="c">${size(mark,1024)}</div>`],
 ['icon-front-1024.png',1024,1024,`<div class="c">${size(mark,760)}</div>`,true],
 ['../site/icon.png',192,192,`<div class="c">${size(mark,192)}</div>`],
 ['logo-dark.png',1200,320,word(mark,'#0B3D30'),true],
 ['logo-light.png',1200,320,word(light,'#fff'),true],
 ['play/feature-1024x500.png',1024,500,`<div style="height:100%;display:grid;grid-template-columns:540px 1fr;align-items:center;padding:0 60px 0 48px;gap:24px"><div><div style="display:flex;align-items:center;margin-left:-14px">${size(mark,92)}<b style="font-size:50px;font-weight:800;letter-spacing:-.02em;padding-top:8px">Pakkachat</b></div><b style="display:block;font-size:62px;line-height:1.02;font-weight:800;letter-spacing:-.02em;margin-top:14px;text-wrap:balance">Turn customer chats into pakka deals</b></div><div>${bub('Is the 2 BHK available?')}${bub('Yes. Visit on Saturday?',true)}${bub('Perfect, see you then.')}<b style="display:block;width:fit-content;margin:26px 0 0 auto;transform:rotate(-9deg);border:5px solid #B92C1A;outline:2px solid #B92C1A;outline-offset:4px;color:#B92C1A;font-size:44px;line-height:1;font-weight:800;padding:12px 20px 6px;border-radius:12px">PAKKA</b></div></div>`]]
const shots=[['chats','Every customer chat, one team inbox'],['chat','Answer from your phone or computer'],['leads','Every chat becomes a lead you can track'],['reports','See what is working, person by person']]
if(screens)shots.forEach(([name,line],i)=>{const f=join(screens,name+'.png');if(!existsSync(f))throw Error('Missing '+f)
 jobs.push([`play/draft-screen-${i+1}-${name}.png`,1080,1920,`<div style="height:349px;display:flex;align-items:center;padding:20px 64px 0"><b style="font-size:84px;line-height:1.04;font-weight:800;letter-spacing:-.02em;text-wrap:balance">${line}</b></div><img src="${png(f)}" style="width:1080px;height:1571px;display:block">`])})
await Promise.all(jobs.map(j=>draw(...j)))
await browser.close()
