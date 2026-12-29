// A link that opens WhatsApp with the first message already written. Made on the device; nothing is sent.
export const chatLink=(number:string,words:string)=>`https://wa.me/${number}?text=${encodeURIComponent(words)}`
// The largest QR code we draw holds 287 bytes. Hindi needs nine for each letter.
export const fitsCode=(link:string)=>link.length<=287
// As the owner types it: spaces, dashes, brackets and + are fine. Ten digits are an Indian mobile number.
export const cleanNumber=(typed:string)=>{
 const plain=typed.trim().replace(/[\s().-]/g,'')
 if(!/^(\+|00)?\d+$/.test(plain))return null
 const digits=plain.replace(/^(\+|00)/,''),full=/^[6-9]\d{9}$/.test(plain)?'91'+plain:/^0[6-9]\d{9}$/.test(plain)?'91'+plain.slice(1):digits
 return /^[1-9]\d{7,14}$/.test(full)?full:null
}
