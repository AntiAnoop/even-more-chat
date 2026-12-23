import type {Input,Output,Part,Provider} from './assistant.ts'

// The made-up assistant. It finds the best matching text the workspace wrote and quotes it, word for word.
// The same question always gets the same answer. It has no network code and no key.

// Words, the same way as crm_fake.words_of in migration 066. A test compares the two.
export const plain=(text:string)=>text.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f\u093c\u200b-\u200d\u2060\ufeff]/g,'').replaceAll('ँ','ं')
export const common=('the and are for you your yours our ours can could what which when where who how why does did has have had is am was were be been will would shall should may might must do an in on at to of it its this that these those there here with from by or if so as my me we us he she they them his her their about any some please tell know want need give get let hi hello hey thank thanks dear sir madam message okay ok yes no not much many also just more very too now '
 +'kya hai hain ka ki ke ko se me mein mai main hum aap apka aapka apki aapki kitna kitni kitne kab kaha kahan kaise kaun kon ho hoga hogi tha thi raha rahi mujhe mera meri batao bataiye batayein bata chahiye kar karo karna karte aur ya bhi toh nahi nahin haan ji namaste '
 +'क्या है हैं का की के को से में मैं हम आप आपका आपकी आपके कितना कितनी कितने कब कहां कैसे कौन हो होगा होगी था थी रहा रही मुझे मेरा मेरी बताओ बताइए बताएं बता चाहिए कर करो करना करते और या भी तो नहीं हां जी पर नमस्ते धन्यवाद संदेश लिए कृपया यह वह ये वे इस उस एक').split(' ')
const skip=new Set(common)
const parted=/[\s!-/:-@[-`{-~\u00a0-\u00bf\u0964\u0965\u2010-\u205e\u20b9]+/
export const tokens=(text:string)=>plain(text).split(parted).filter(Boolean)
const stem=(w:string)=>/^[a-z]{3,}s$/.test(w)&&!/(ss|us|is)$/.test(w)?w.slice(0,-1):[...w].length>4?w.replace(/(ों|ें)$/,''):w
export const wordsOf=(text:string)=>[...new Set(tokens(text).filter(w=>[...w].length<=40&&([...w].length>1||/\d/.test(w))&&!skip.has(w)).map(stem))].filter(w=>!skip.has(w))

const hindi=(text:string)=>/[\u0904-\u0939]/.test(text)
const sentences=(text:string)=>text.split(/(?<=[.?!।])\s+|\n+/).map(s=>s.trim()).filter(Boolean)
// How much of the question the text covers, from 0 to 1. The heading counts a little extra.
function fit(asked:string[],part:Part){
 const title=new Set(wordsOf(part.title)),body=new Set(wordsOf(part.text)),hits=asked.filter(w=>title.has(w)||body.has(w)).length
 return {part,cover:hits/asked.length,score:hits/asked.length+asked.filter(w=>title.has(w)).length/asked.length/2}
}
const ENOUGH=.6
function quote(asked:string[],{kind,title,text}:Part){
 if(kind==='answer'||kind==='product')return text.trim()
 const all=sentences(text).filter(s=>s!==title),hits=all.map(s=>{const w=new Set(wordsOf(s));return asked.filter(a=>w.has(a)).length}),best=hits.indexOf(Math.max(...hits))
 let out=all[best]??''
 // One more sentence often finishes the thought.
 if(all[best+1]&&(out+' '+all[best+1]).length<=300)out+=(/[.?!।]$/.test(out)?' ':'\n')+all[best+1]
 return out.length>900?out.slice(0,900).replace(/\s+\S*$/,''):out
}
const guess=(text:string)=>Math.ceil(text.length/4)
const count=(input:Input,answer:string)=>({in:guess(JSON.stringify(input)),out:guess(answer)})
const nothing=(input:Input):Output=>({answer:'',sources:[],sure:false,reason:'no_source',other:false,tokens:count(input,'')})
function reply(input:Input):Output{
 const asked=wordsOf(input.question);if(!asked.length)return nothing(input)
 const ranked=input.parts.map(p=>fit(asked,p)).filter(x=>x.cover>=ENOUGH).sort((a,b)=>b.score-a.score||a.part.text.length-b.part.text.length||(a.part.id<b.part.id?-1:1))
 if(!ranked.length)return nothing(input)
 const words=quote(asked,ranked[0].part),first=!input.messages.some(m=>m.from==='team'),own=hindi(words)&&input.brand.languages.includes('hi')
 const greet=!first||/^(hello|hi|namaste|नमस्ते|dear)/i.test(words)?'':input.brand.tone==='friendly'?own?'नमस्ते! ':'Hello! ':input.brand.tone==='formal'?own?'आपके संदेश के लिए धन्यवाद। ':'Thank you for your message. ':''
 return {answer:greet+words,sources:[ranked[0].part.id],sure:true,reason:'',other:ranked.length>1,tokens:count(input,greet+words)}
}
const label={en:{who:'Customer',asked:'Asked',open:'Still open',promised:'We said',last:'Last message'},hi:{who:'ग्राहक',asked:'पूछा',open:'जवाब बाकी',promised:'हमने कहा',last:'आखिरी संदेश'}}
const asks=/\?|(?:^|\s)(?:what|when|where|which|who|how|why|can|could|do you|is there|are there|kya|kab|kitn[aie]|kaha+n?|kaise|please share|send me)(?=\s|$)|क्या|कब|कितन|कहां|कहाँ|कैसे|कौन|बताइ|बताए/i
const promises=/(?:^|\s)(?:i|we)(?:'ll| will| shall| can)\s|will (?:send|call|share|let you|confirm|get back)|bhej|karenge|kar dunga|kar dungi|भेज|करेंगे|कर दूँगा|कर दूंगा|कर दूँगी|कर दूंगी|बताएंगे|बताएँगे|कॉल करूँगा/i
// A short piece, cut between words and never inside a number.
const piece=(text:string)=>{const one=text.replace(/\s+/g,' ').trim();if(one.length<=130)return '“'+one+'”';let cut=one.slice(0,130).replace(/\s+\S*$/,'');while(/\d\S*$/.test(cut)&&cut.includes(' '))cut=cut.replace(/\s+\S*$/,'');return '“'+cut+'…”'}
function summary(input:Input):Output{
 const say=label[input.lang],from=(who:string)=>input.messages.filter(m=>m.from===who).map(m=>m.text),last=input.messages.map(m=>m.from).lastIndexOf('team')
 const open=input.messages.slice(last+1).map(m=>m.text).filter(t=>asks.test(t)),asked=from('customer').filter(t=>asks.test(t)&&!open.includes(t)),said=from('team').flatMap(sentences).filter(t=>promises.test(t))
 const line=(name:string,list:string[],most:number)=>list.length?[name+': '+[...new Set(list)].slice(-most).map(piece).join(' ')]:[]
 const answer=[...input.customer?[say.who+': '+input.customer]:[],...line(say.asked,asked,3),...!asked.length&&!open.length?line(say.last,input.messages.slice(-1).map(m=>m.text),1):[],...line(say.open,open,3),...line(say.promised,said,2)].join('\n')
 return {answer,sources:[],sure:true,reason:'',other:false,tokens:count(input,answer)}
}
export const practice:Provider={name:'practice',answer:async input=>input.task==='summary'?summary(input):reply(input)}
