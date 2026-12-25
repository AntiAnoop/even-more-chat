// Draws every icon file from shared/brand.ts and compares the drawing with the owner's original, logo-512.png.
//   CHROME_PATH=/path/to/chrome node brand/render.ts
import {readFileSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright-core'
import {appName,logo} from '../shared/brand.ts'
const root=new URL('../',import.meta.url)
const art=`<path d="${logo.bubble}" fill="${logo.white}"/><path d="${logo.tick}" fill="none" stroke="${logo.green}" stroke-width="${logo.thick}" stroke-linecap="round" stroke-linejoin="round"/>`
const svg=(inner:string)=>`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="${appName}">${inner}</svg>`
const full=svg(`<rect width="512" height="512" fill="${logo.green}"/>${art}`)
// Android shows the middle two thirds of this one and cuts it to the phone's own shape.
const front=svg(`<g transform="translate(256 256) scale(.6667) translate(-256 -256)">${art}</g>`)
writeFileSync(new URL('brand/logo.svg',root),full+'\n')
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH}),page=await browser.newPage()
const draw=async(source:string,size:number)=>{await page.setViewportSize({width:size,height:size});await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px}</style>${source}`);return page.screenshot({omitBackground:true})}
for(const [file,source,size] of [['mobile/icon.png',full,1024],['mobile/icon-front.png',front,1024],['web/public/icon.png',full,192]] as const)writeFileSync(new URL(file,root),await draw(source,size))
const [a,b]=[await draw(full,512),readFileSync(new URL('brand/logo-512.png',root))].map(x=>'data:image/png;base64,'+x.toString('base64'))
const off=await page.evaluate(async([a,b])=>{const [x,y]=await Promise.all([a,b].map(async src=>{const i=new Image();i.src=src;await i.decode();const c=document.createElement('canvas');c.width=c.height=512;const g=c.getContext('2d')!;g.drawImage(i,0,0);return g.getImageData(0,0,512,512).data}));let n=0;for(let i=0;i<x.length;i+=4)if(Math.abs(x[i]-y[i])>90)n++;return n},[a,b])
await browser.close()
console.log(off+' of 262144 points differ clearly from the original');if(off>150)process.exitCode=1
