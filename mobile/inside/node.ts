// Stands in for the parts of Node that the practice code names but a page inside the phone does not have.
export const randomUUID=()=>{
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128
 const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('')
 return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-')
}
const missing=():never=>{throw Error('Not available on the phone')}
// Practice webhooks are never sent, so nobody checks this signature.
export const createHmac=()=>{const h={update:()=>h,digest:()=>'practice'};return h}
export const lookup=missing,request=missing,isIP=missing
export class BlockList{addSubnet(){}check(){return true}}
// No second thread inside the page. server/pdf.ts then reads a PDF directly.
export const Worker=undefined,parentPort=undefined,workerData=undefined
