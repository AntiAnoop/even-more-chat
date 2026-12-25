import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {crc32,inflateSync} from 'node:zlib'
import {qr,qrPicture} from '../shared/qr.ts'
import {upiLink} from '../shared/due.ts'

const most=[14,26,42,62,84,106,122,152,180,213,251,287]
// Reads a PNG and checks every checksum; inflateSync refuses a wrong Adler32.
const open=(text:string)=>{const png=Buffer.from(text,'base64'),parts:Record<string,Buffer>={},names:string[]=[]
 let at=8;while(at<png.length){const size=png.readUInt32BE(at),name=png.toString('latin1',at+4,at+8);assert.equal(png.readUInt32BE(at+8+size),crc32(png.subarray(at+4,at+8+size)),name);parts[name]=png.subarray(at+8,at+8+size);names.push(name);at+=12+size}
 assert.equal(at,png.length);assert.deepEqual(names,['IHDR','IDAT','IEND'])
 const wide=parts.IHDR!.readUInt32BE(0),tall=parts.IHDR!.readUInt32BE(4),raw=inflateSync(parts.IDAT!),row=1+wide/8
 assert.deepEqual([...parts.IHDR!.subarray(8)],[1,0,0,0,0]);assert.equal(raw.length,row*tall)
 return {wide,tall,dark:(x:number,y:number)=>!(raw[y*row+1+(x>>3)]!>>(7-x%8)&1)}}

test('the smallest version that fits is used, up to 12',()=>{
 most.forEach((n,i)=>{assert.equal(qr('a'.repeat(n)).length,21+4*i);if(i<11)assert.equal(qr('a'.repeat(n+1)).length,25+4*i)})
 // Hindi letters take three bytes each.
 assert.equal(qr('न'.repeat(4)).length,21);assert.equal(qr('न'.repeat(5)).length,25)})
test('a text that is too long is refused',()=>{for(const t of ['a'.repeat(288),'न'.repeat(96)]){assert.throws(()=>qr(t),/too long/);assert.throws(()=>qrPicture(t,'PRACTICE ONLY'),/too long/)}})
test('the squares stay as they were when macOS read them and matched its own generator',()=>{
 const print=(t:string)=>createHash('sha256').update(qr(t).map(r=>r.map(Number).join('')).join('\n')).digest('hex').slice(0,16)
 assert.deepEqual(['नमस्ते, यह भुगतान का अभ्यास है','','a'.repeat(287)].map(print),['a14148e307fb94dd','c30ac51df3031a0d','fcc00dd96f067e67'])})
test('the picture is a valid PNG with the code untouched and a banner below',()=>{
 for(const text of ['HELLO',upiLink({vpa:'sunrise@okbank',payee:'Sunrise Heights Developers & Infrastructure Private Limited',amount:12345600,code:'EMC7K2Q9'}),'a'.repeat(287)]){
  const made=qrPicture(text,'PRACTICE ONLY'),code=qr(text),n=code.length,p=open(made),plain=open(qrPicture(text,''))
  assert.ok(made.startsWith('iVBORw0KGgo'));assert.ok(made.length<1e5)
  assert.equal(p.wide,(n+8)*8);assert.equal(plain.tall,p.wide);assert.ok(p.tall>p.wide+28)
  for(let y=0;y<p.wide;y++)for(let x=0;x<p.wide;x++)if(p.dark(x,y)!==(code[(y>>3)-4]?.[(x>>3)-4]??false))assert.fail(`wrong at ${x},${y}`)
  let ink=0;for(let y=p.wide;y<p.tall;y++)for(let x=0;x<p.wide;x++)if(p.dark(x,y)){ink++;assert.ok(x>=8&&x<p.wide-8)}
  assert.ok(ink>1000)}
 assert.throws(()=>qrPicture('HELLO','PAID'),/cannot show "D"/)})
test('a picture is quick to make',()=>{qrPicture('warm up','PRACTICE ONLY');const from=performance.now();qrPicture('a'.repeat(287),'PRACTICE ONLY');assert.ok(performance.now()-from<100)})
