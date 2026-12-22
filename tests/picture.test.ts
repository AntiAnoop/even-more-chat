import test from 'node:test'
import assert from 'node:assert/strict'
import {clean,cleanBase64} from '../shared/picture.ts'

const ascii=(s:string)=>[...Buffer.from(s,'latin1')],seg=(mark:number,data:number[])=>[255,mark,(data.length+2)>>8,(data.length+2)&255,...data]
const scan=[...seg(0xda,[1,1,0,0,63,0]),1,2,255,0,3,255,0xd9]
const exif=(way:number)=>seg(0xe1,[...ascii('Exif\0\0II*\0'),8,0,0,0,1,0,0x12,1,3,0,1,0,0,0,way,0,0,0,0,0,0,0,...ascii('GPS 18.5204 Pune')])
const chunk=(name:string,data:number[])=>[0,0,0,data.length,...ascii(name),...data,9,9,9,9]
const words=(b:Uint8Array)=>Buffer.from(b).toString('latin1')
test('place, comments and hidden files leave a photo, and the picture stays',()=>{
 const app0=seg(0xe0,ascii('JFIF\0')),icc=seg(0xe2,ascii('ICC_PROFILE\0x')),table=seg(0xdb,[0,1,2])
 const out=clean(Uint8Array.from([255,0xd8,...app0,...exif(1),...icc,...seg(0xfe,ascii('My phone')),...table,...scan,...ascii('hidden video')]))
 assert.deepEqual([...out],[255,0xd8,...app0,...icc,...table,...scan])
 // A sideways photo still knows which way is up, and nothing else.
 const turned=clean(Uint8Array.from([255,0xd8,...exif(6),...table,...scan]));assert.doesNotMatch(words(turned),/GPS|Pune/);assert.match(words(turned),/Exif/)
 assert.deepEqual([...clean(turned)],[...turned]);assert.equal(turned[2+4+6+8+2+8+1],6)
})
test('PNG text is removed and damaged files are refused',()=>{
 const head=[137,80,78,71,13,10,26,10],ihdr=chunk('IHDR',[1,2,3]),data=chunk('IDAT',[4,5]),end=chunk('IEND',[])
 const png=Uint8Array.from([...head,...ihdr,...chunk('tEXt',ascii('Pune')),...chunk('eXIf',[1]),...data,...end,7,7]),expected=[...head,...ihdr,...data,...end]
 assert.deepEqual([...clean(png)],expected);assert.equal(cleanBase64(Buffer.from(png).toString('base64')),Buffer.from(expected).toString('base64'))
 for(const bad of [png.subarray(0,png.length-10),Uint8Array.from([255,0xd8,...seg(0xdb,[1])]),Uint8Array.from([255,0xd8,...scan.slice(0,-2)]),Uint8Array.from(ascii('GIF89a......')),new Uint8Array()])assert.throws(()=>clean(bad))
})
