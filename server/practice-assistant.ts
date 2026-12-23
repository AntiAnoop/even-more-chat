import type {Input,Output,Part,Provider} from './assistant.ts'

// The made-up assistant. It finds the best matching text the workspace wrote and quotes it, word for word.
// The same question always gets the same answer. When it is not clear which text is meant, it gives none. It has no network code and no key.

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
export const sentences=(text:string)=>text.split(/(?<=[.?!।])\s+|\n+/).map(s=>s.trim()).filter(Boolean)
// ---- Does a text answer this question? A person is always better than a wrong answer, so every word that carries meaning has to be there.
// Different words for one thing. Everything else has to match as it is written.
const same=new Map(Object.entries({
 money:'fee cost price charge rate amount fare tuition kimat keemat daam dam kharcha kharch फीस कीमत दाम शुल्क खर्च खर्चा रेट किराया rupee rupaye रुपये रुपए रुपयों',
 time:'time timing hour samay समय टाइम टाइमिंग',stock:'available availability stock instock उपलब्ध stok',year:'year yearly annual annually saal sal salana saalana साल सालाना वर्ष वार्षिक',
 open:'open opening khula khuli khulta khulti खुला खुली खुलता खुलती खुले',start:'start starting begin beginning shuru शुरू शुरु',delivery:'delivery deliver delivered shipping ship shipment डिलीवरी',
 admission:'admission एडमिशन प्रवेश दाखिला',document:'document paper दस्तावेज कागज कागजात',colour:'colour color rang रंग',pay:'pay payment paid भुगतान',company:'company companie',cod:'cod',visit:'visit visited visiting'
}).flatMap(([name,words])=>words.split(' ').map(w=>[w,name])))
// Said without changing what is asked.
const soft=new Set(('course program programme structure detail info information require required requirement need needed necessary kindly share send bhejo bhejiye bhej dijiye dijie dena milta milti milega milegi milte sakta sakti sakte possible provide offer offered facility option still currently currentli per '
 +'कोर्स जानकारी विवरण भेजो भेजिए भेजें दीजिए मिलता मिलती मिलेगा मिलेगी मिलते सकता सकती सकते जरूरी जरूरत').split(' '))
const colours=new Set('red blue green yellow black white pink purple orange brown grey gray maroon navy beige cream gold golden silver violet teal lal laal neela neeli hara hari peela peeli kala kali safed gulabi लाल नीला नीली हरा हरी पीला पीली काला काली सफेद गुलाबी'.split(' '))
// A price for one of these is not the price of the thing itself.
const narrow=new Set('form late exam registration application deposit security penalty fine cancellation processing discount scholarship uniform installment instalment'.split(' '))
const denies=/(?<![\p{L}\p{M}\p{N}])(?:no|not|never|none|neither|nor|cannot|without|unavailable|closed|nahi|nahin|nai|mat|bina|don'?t|doesn'?t|didn'?t|won'?t|can'?t|isn'?t|aren'?t|wasn'?t|नहीं|नही|मत|बिना|न|बंद)(?![\p{L}\p{M}\p{N}])/u
export const negates=(text:string)=>denies.test(plain(text).replaceAll('’',"'"))
// Shapes that tokens would tear apart: B.Com, T-shirt, cash on delivery.
const whole=(text:string)=>plain(text).replaceAll('’',"'").replace(/\b([a-z])\.(?=[a-z]\b|com\b|tech\b|sc\b|ed\b|pharm\b|des\b|arch\b)/g,'$1').replace(/\bt[\s-]?shirt/g,'tshirt').replace(/\b(?:cash on delivery|c\.?o\.?d)\b/g,' cod ').replace(/(?:for |in )?\bthis year\b|\bis (?:saal|sal)\b|इस साल/g,' ')
const single=(text:string)=>tokens(whole(text).replace(/'(?:s|t|d|m|ll|re|ve)\b/g,'')).filter(w=>/^[b-hj-mo-qs-tv-xz]$/.test(w))
const meaning=(text:string)=>[...wordsOf(whole(text)),...single(text)].map(w=>same.get(w)??w)
const kinds:[RegExp,RegExp,RegExp|null][]=[
 // What is asked, what a heading has to ask too, or what the text has to hold.
 [/\b(?:where|kaha+n?|kidhar|address|location)\b|कहां|पता/,/\b(?:where|kaha+n?|address|location|located)\b|कहां|पता/,/\b(?:address|located|road|street|near)\b|पता|सड़क/],
 [/\b(?:who|whom|kaun|kon)\b|कौन/,/\b(?:who|whom|kaun|kon)\b|कौन/,null],
 [/\b(?:why|kyu+n?|kyon?)\b|क्यों/,/\b(?:why|kyu+n?|kyon?)\b|क्यों/,null],
 [/\b(?:when|kab)\b|कब/,/\b(?:when|kab)\b|कब/,/\d ?(?:am|pm|a\.m|p\.m|baje|बजे|days?|weeks?|months?|din|दिन|हफ्त|महीन)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\b(?:\d{1,2}(?:st|nd|rd|th)? )?(?:january|february|march|april|may|june|july|august|september|october|november|december)\b|जनवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर|सोमवार|शनिवार|रविवार/],
 [/\bhow (?:much|many|long)\b|\bkitn[aie]\b|कितन/,/\bhow (?:much|many|long)\b|\bkitn[aie]\b|कितन/,/\d/],
 [/\bhow\b(?! (?:much|many|long))|\bkaise\b|कैसे/,/\bhow\b|\bcan\b|\bkaise\b|\bprocess\b|\bsteps?\b|कैसे/,null]]
// A question about the person's own case is not answered by a rule for everybody.
const own=/\b(?:my|mera|meri|mere)\b(?! (?:son|daughter|child|kid|brother|sister|wife|husband|friend|parents|father|mother|city|area|size|budget|beta|beti|bhai|behen|dost)\b)|(?<![\p{L}\p{M}])(?:मेरा|मेरी|मेरे)(?! (?:बेटा|बेटी|बेटे|भाई|बहन|दोस्त|शहर|साइज|बजट))/u
const clock=/\d ?(?:am|pm|a\.m|p\.m|baje|बजे)|\d:\d\d/,money=/₹|\brs\b|\binr\b|rupee|रुप/
type Question={words:string[],raw:Set<string>,text:string,denied:boolean}
type Fit={part:Part,words:string,rank:number[]}
// Whether the words of a text, with its headings, hold all of the question.
function holds(q:Question,text:string,head:string,part:Part){
 const inText=new Set(meaning(text)),inHead=new Set(meaning(head)),all=plain(head+'\n'+text),has=(w:string)=>inText.has(w)||inHead.has(w)
 const kept=(w:string)=>has(w)||w==='time'&&clock.test(all)||w==='money'&&part.kind==='product'||w==='stock'&&(part.kind==='product'||/^(?:yes|no|haan?|हां|जी|नहीं)(?![\p{L}\p{M}])/u.test(plain(text)))
 if(!q.words.every(kept))return false
 if(q.denied&&!negates(head+'\n'+text))return false
 for(const [asked,named,held] of kinds)if(asked.test(q.text)&&!named.test(plain(head))&&!held?.test(all))return false
 if(part.kind==='product'&&q.words.some(w=>colours.has(w)&&!inHead.has(w)))return false
 return !(q.words.includes('money')&&(money.test(all)||/\d/.test(text))&&part.kind!=='product'&&[...inText].some(w=>narrow.has(w)&&!q.words.includes(w)))
}
// Sentences and lines that belong together. One text gives at most one answer, or null when several places in it say different things.
function look(q:Question,part:Part):Fit|null|'unclear'{
 const head=part.head??'',subjects=q.words.filter(w=>!['money','time','stock','year'].includes(w)),rank=(title:string)=>{
   const names=meaning(title).filter(w=>!soft.has(w)),named=new Set(names),plainNames=new Set(wordsOf(whole(title))),hits=q.words.filter(w=>named.has(w)).length
   return [+(hits===q.words.length&&names.every(w=>q.words.includes(w))),hits,[...q.raw].filter(w=>plainNames.has(w)).length]}
 if(part.kind==='answer'||part.kind==='product'){
   const named=new Set(meaning(part.title))
   // An answer that only mentions the thing in passing is about something else.
   if(!holds(q,part.text,part.title,part)||subjects.length&&!subjects.some(w=>named.has(w)))return null
   return {part,words:part.text.trim(),rank:rank(part.title)}
 }
 const all=sentences(part.text).filter(s=>s!==part.title),heading=head&&head!==part.title?head:'',near=new Set(meaning(heading))
 // The title of a document may add to a piece, but never picks one, and a line has to say something that its heading does not.
 const open=q.words.filter(x=>!near.has(x))
 const hit=(text:string)=>{const w=new Set(meaning(text));return (subjects.length?subjects:q.words).some(x=>w.has(x)||near.has(x))&&(!open.length||open.some(x=>w.has(x)))&&holds(q,text,part.title+'\n'+heading,part)}
 const out=(from:number,most:number)=>{let text=heading;for(let i=from;i<all.length&&(i===from||i<from+most&&(text+' '+all[i]).length<=300);i++)text+=text?(i>from&&/[.?!।]$/.test(text)?' ':'\n')+all[i]:all[i]
   return text.length>900?text.slice(0,900).replace(/\s+\S*$/,''):text}
 const section=!!heading&&q.words.every(w=>near.has(w))
 if(section&&holds(q,part.text,part.title+'\n'+heading,part))return {part,words:out(0,6),rank:rank(heading)}
 let found=all.map((s,i)=>i).filter(i=>hit(all[i]))
 if(!found.length)found=all.map((s,i)=>i).slice(0,-1).filter(i=>hit(all[i]+' '+all[i+1])&&touches(q,all[i])&&touches(q,all[i+1]))
 if(!found.length)return null
 // The line with the most words of the question itself comes first.
 const says=(i:number)=>{const w=new Set(wordsOf(whole(all[i])));return [...q.raw].filter(x=>w.has(x)).length},most=Math.max(...found.map(says))
 found=found.filter(i=>says(i)===most)
 if(found.some(i=>differ(all[i],all[found[0]])))return 'unclear'
 return {part,words:out(found[0],2),rank:rank(heading)}
}
const touches=(q:Question,text:string)=>{const w=new Set(meaning(text));return q.words.some(x=>w.has(x))}
const flat=(text:string)=>plain(text).replace(/\s+/g,' ').trim(),figures=(text:string)=>(flat(text).replace(/(\d),(?=\d)/g,'$1').match(/\d+/g)??[]).sort().join()
// Two texts say the same when they are equal, or give the same figures and neither denies what the other says.
const differ=(a:string,b:string)=>flat(a)!==flat(b)&&(!figures(a)||figures(a)!==figures(b)||negates(a)!==negates(b))
const guess=(text:string)=>Math.ceil(text.length/4)
const count=(input:Input,answer:string)=>({in:guess(JSON.stringify(input)),out:guess(answer)})
const nothing=(input:Input):Output=>({answer:'',sources:[],sure:false,reason:'no_source',other:false,tokens:count(input,'')})
function reply(input:Input):Output{
 const text=plain(input.question).replace(/\s+/g,' '),words=[...new Set(meaning(input.question))].filter(w=>!soft.has(w))
 if(!words.length||own.test(text))return nothing(input)
 const q:Question={words,raw:new Set(wordsOf(whole(input.question))),text,denied:negates(input.question)}
 const seen=input.parts.map(p=>look(q,p)),fits=seen.filter((x):x is Fit=>!!x&&x!=='unclear').sort((a,b)=>b.rank[0]-a.rank[0]||b.rank[1]-a.rank[1]||b.rank[2]-a.rank[2]||a.words.length-b.words.length||(a.part.id<b.part.id?-1:1)),best=fits[0]
 // Two that fit equally well and differ, or one that contradicts itself: nobody here can tell which is meant.
 const level=(x:Fit)=>x.rank.join()===best.rank.join()
 if(!best||seen.includes('unclear')&&!best.rank[0]||fits.some(x=>x!==best&&level(x)&&(x.part.kind==='product'&&best.part.kind==='product'||differ(x.words,best.words))))return nothing(input)
 const first=!input.messages.some(m=>m.from==='team'),hi=hindi(best.words)&&input.brand.languages.includes('hi')
 const greet=!first||/^(hello|hi|namaste|नमस्ते|dear)/i.test(best.words)?'':input.brand.tone==='friendly'?hi?'नमस्ते! ':'Hello! ':input.brand.tone==='formal'?hi?'आपके संदेश के लिए धन्यवाद। ':'Thank you for your message. ':''
 return {answer:greet+best.words,sources:[best.part.id],sure:true,reason:'',other:fits.length>1,tokens:count(input,greet+best.words)}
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
