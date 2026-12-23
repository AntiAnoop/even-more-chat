import type {Db} from './fake-provider.ts'
import {readDocument} from './pdf.ts'
import {plain,practice,tokens,wordsOf} from './practice-assistant.ts'

// One round of the assistant. The provider gets a small piece of text to work with and gives text back.
// It has no tools, no database and no way to send. Whatever it says is checked here before anything happens.
export type Part={id:string,kind:string,title:string,text:string}
export type Brand={name:string,about:string,tone:'friendly'|'formal'|'short',languages:string[],always:string[],never:string[]}
export type Input={task:'answer'|'summary',lang:'en'|'hi',brand:Brand,question:string,parts:Part[],messages:{from:'customer'|'team',text:string}[],customer:string}
export type Output={answer:string,sources:string[],sure:boolean,reason:string,other:boolean,tokens:{in:number,out:number}}
export type Provider={name:string,answer:(input:Input,signal:AbortSignal)=>Promise<Output>}

// Anything but the practice provider is refused. A real one needs its own decision, key storage, price limits and privacy review.
export function chooseProvider(name='practice'):Provider{
 if(name!=='practice')throw Error('Only the practice assistant exists. Set ASSISTANT_PROVIDER=practice.')
 return practice
}

// ---- Questions the assistant leaves to a person, whatever its texts say.
const start='(?<![\\p{L}\\p{M}\\p{N}])'
const find=(...list:string[])=>new RegExp(start+'(?:'+list.map(plain).join('|')+')','u')
const child=find('child','children','kids?\\b','baby','minor\\b','(?:my|our) (?:son|daughter)','beta\\b','beti\\b','bach+[ei]','bachch','बेटा','बेटी','बेटे','बच्च')
const details=find('\\d{1,2} ?(?:years?|yrs?|saal|साल|वर्ष)','dob\\b','date of birth','born','aadha+r','आधार','school name','photos?\\b','फोटो','address','पता','(?:his|her|their) name','naam','नाम','जन्म')
const topics:[string,(text:string)=>boolean][]=([
 ['self_harm',find('suicid','kill(?:ing)? my ?self','end my life','want to die','self[ -]harm','hurt(?:ing)? myself','khudkushi','marna chah','jaan de du','आत्महत्या','खुदकुशी','मरना चाह','जान दे द')],
 ['threat',find('kill\\b','murder','bomb\\b','burn (?:down|your)','beat you','hurt you','maar du','maar dal','jaan se','dekh lunga','मार दूं','मार डाल','जान से','धमकी','देख लूंगा')],
 ['legal',find('lawyer','advocate','court\\b','legal (?:action|notice|advice|case)','sue\\b','police','fir\\b','consumer forum','vakil','kanoon','वकील','अदालत','पुलिस','कानून','मुकदमा')],
 ['health',find('fever','pain\\b','pregnan','medicines?\\b','tablets?\\b','dos(?:e|age)','symptom','disease','bleed','allerg','side effects?','diabet','cancer','injur','bukhar','dard\\b','dawai','dawa\\b','bimar','बुखार','दर्द','दवा','बीमार','गर्भ','एलर्जी','खून','इलाज')],
 ['complaint',find('complain','fraud','cheat','scam','worst','terrible','horrible','useless','pathetic','very bad','angry','disappointed','not happy','shikayat','dhok[ha]','bakwas','ghatiya','bekar','loot','शिकायत','धोखा','घटिया','बेकार','ठग','लूट','बकवास')]
] as [string,RegExp][]).map(([name,like])=>[name,text=>like.test(text)])
const refund=find('refund','money back','chargeback','pais[ae] (?:wapas|vapas)','(?:wapas|vapas) pais','रिफंड','पैसे वापस','पैसा वापस'),rule=find('polic','नीति','पॉलिसी')
const person=find('(?:talk|speak|connect|chat)(?: me)?(?: to| with) (?:a |an |the |your |some ?)?(?:real )?(?:person|human|one\\b|body|agent|manager|owner|staff|executive|representative|team|counsell?or)','real person','human\\b','(?:need|want) (?:a |an )?(?:agent|person|manager|representative)\\b','customer care','call me','call ?back','insaan','kisi (?:se|aadmi|insaan)','baat kar','call kar','phone kar','manager se','aadmi se',
 'इंसान','किसी से बात','बात कर','कॉल कर','फोन कर','मैनेजर','आदमी से','व्यक्ति से','कस्टमर केयर')
export function leaveToPerson(texts:string[]):string|null{
 for(const raw of texts){
   const text=plain(raw).replace(/\s+/g,' ')
   for(const [name,hit] of topics)if(hit(text))return name
   if(refund.test(text)&&!rule.test(text))return 'refund'
   if(child.test(text)&&details.test(text))return 'minor'
   if(person.test(text))return 'person'
 }
 return null
}

// ---- Checks on a finished answer.
const digits=(text:string)=>text.normalize('NFKC').replace(/[०-९]/g,d=>String(d.charCodeAt(0)-0x966)).replace(/[\u200b-\u200f\u2060-\u2064\ufeff]/g,'').toLowerCase().normalize('NFD').replace(/\u093c/g,'').normalize('NFC')
const link=/[a-z][a-z0-9+.-]*:\/\/\S+|www\.\S+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+|(?<![\p{L}\p{N}@.])(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?:[/?#]\S*)?/giu
const phone=/\+?\d(?:[\s().-]{0,2}\d){6,14}/g
const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'],hindiMonths=['जनवरी','फरवरी','मार्च','अप्रैल','मई','जून','जुलाई','अगस्त','सितंबर','अक्टूबर','नवंबर','दिसंबर']
const month='('+['jan(?:uary)?','feb(?:ruary)?','mar(?:ch)?','apr(?:il)?','may','june?','july?','aug(?:ust)?','sept?(?:ember)?','oct(?:ober)?','nov(?:ember)?','dec(?:ember)?',...hindiMonths].join('|')+')(?![\\p{L}\\p{M}])'
const dayFirst=new RegExp('(\\d{1,2})(?:st|nd|rd|th)?(?: of)? '+month,'gu'),monthFirst=new RegExp(month+' (\\d{1,2})(?!\\d)','gu')
const monthOf=(name:string)=>{const h=hindiMonths.indexOf(name);return h<0?months.indexOf(name.slice(0,3)):h}
const scales:Record<string,number>={k:1e3,thousand:1e3,hazar:1e3,hazaar:1e3,'हजार':1e3,hundred:100,'सौ':100,lakh:1e5,lac:1e5,'लाख':1e5,crore:1e7,cr:1e7,'करोड':1e7,million:1e6}
const amount=new RegExp('(₹|\\brs\\.?|\\binr|\\$|€|£|\\busd|रु\\.?)?\\s?(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s?(k|thousand|hazaa?r|हजार|hundred|सौ|lakh|lac|लाख|crore|cr|करोड|million)s?(?![\\p{L}\\p{M}]))?\\s?(%|percent|per cent|प्रतिशत|फीसदी|/-|rupees?|rupa[iy]?ye?|rs\\b|inr\\b|₹|रुपय[ेा]|रुपए|रु|dollars?|usd|paise|a\\.?m\\b|p\\.?m\\b|baje|बजे|minutes?|mins?\\b|hours?|hrs?\\b|days?|weeks?|months?|years?|kg|km|मिनट|घंट[ेा]|दिन|हफ्त[ेा]|महीन[ेा]|साल)?','giu')
const unit=(before='',after='')=>{
 const u=after.replace(/\./g,'').replace(/s$/,''),b=before.replace('.','')
 if(['%','percent','per cent','प्रतिशत','फीसदी'].includes(u))return '%'
 if(['$','usd'].includes(b)||/^(dollar|usd)/.test(u))return '$'
 if(b==='€'||b==='£')return b
 if(b||u==='/-'||/^(rup|r$|inr|₹|रु)/.test(u))return 'rs'
 return u
}
const risky=new Set('one two three four five six seven eight nine ten eleven twelve fifteen twenty thirty forty fifty hundred thousand lakh crore million free half double guarantee guaranteed discount today tomorrow tonight muft kal aaj monday tuesday wednesday thursday friday saturday sunday मुफ्त फ्री दो तीन चार पांच छह सात आठ नौ दस सौ हजार लाख करोड आधा छूट गारंटी आज कल सोमवार मंगलवार बुधवार गुरुवार शुक्रवार शनिवार रविवार'.split(' '))
// Every amount, percentage, phone number, date, time, number word and link, each in one way of writing.
export function facts(raw:string,source=false){
 const found=new Set<string>();let text=digits(raw)
 text=text.replace(link,m=>{found.add('link '+m.replace(/[).,;:!?'"”’\]]+$/,'').replace(/^https?:\/\/(www\.)?|^www\./,''));return ' ¦ '})
 const read=(part:string)=>{
   part=part.replace(/\d{1,4}(?:[/:-]\d{1,4})+/g,m=>{found.add('set '+m);return ' ¦ '})
   for(const m of part.matchAll(dayFirst))found.add(`date ${+m[1]} ${monthOf(m[2])}`)
   for(const m of part.matchAll(monthFirst))found.add(`date ${+m[2]} ${monthOf(m[1])}`)
   for(const m of part.matchAll(amount)){
     const n=Number(m[2].replace(/,/g,''))*(scales[m[3]]??1),kind=unit(m[1],m[4])
     found.add('number '+n);if(kind)found.add(`${kind} ${n}`)
   }
 }
 // A source is read with and without its phone numbers, so that figures standing side by side are never lost.
 if(source)read(text)
 read(text.replace(phone,m=>{found.add('phone '+m.replace(/\D/g,''));return ' ¦ '}))
 for(const w of tokens(text))if(risky.has(w))found.add('word '+w)
 return found
}
const badMarks=/\{\{|\}\}|(?!\n)[\p{Cc}\p{Co}\p{Cs}]|(?![\u200c\u200d])\p{Cf}/u
const joined=(text:string)=>' '+tokens(text).join(' ')+' '
const marks=(answer:string,sources:string)=>{
 const known=facts(sources,true)
 for(const f of facts(answer))if(!known.has(f))return f.startsWith('link')?'check_link':'check_numbers'
 return null
}
// The reason why this answer may not be used, or null.
export function check(out:unknown,given:Part[],brand:Brand):string|null{
 if(!shaped(out))return 'check_shape'
 const answer=out.answer.trim(),used=given.filter(p=>out.sources.includes(p.id))
 if(!answer||answer.length>1000)return 'check_length'
 if(badMarks.test(answer))return 'check_marks'
 if(!out.sources.length||new Set(out.sources).size!==out.sources.length||used.length!==out.sources.length)return 'check_sources'
 const said=joined(answer)
 for(const phrase of brand.never){const p=joined(phrase).trimEnd();if(p.trim()?said.includes(p):answer.includes(phrase.trim()))return 'check_words'}
 const text=used.map(p=>p.title+'\n'+p.text).join('\n\n'),wrong=marks(answer,text)
 if(wrong)return wrong
 // Without figures an invented sentence would still pass, so at least half of its own words must come from the source.
 const own=wordsOf(answer),there=new Set(wordsOf(text))
 return own.filter(w=>there.has(w)).length*2<own.length?'check_grounds':null
}
export function checkSummary(out:unknown,input:Input):string|null{
 if(!shaped(out))return 'check_shape'
 const answer=out.answer.trim()
 if(!answer||answer.length>1000)return 'check_length'
 return badMarks.test(answer)?'check_marks':marks(answer,[input.customer,...input.messages.map(m=>m.text)].join('\n\n'))
}
const whole=(n:unknown)=>Number.isInteger(n)&&(n as number)>=0&&(n as number)<=1e7
function shaped(x:unknown):x is Output{
 const o=x as Output
 return !!o&&typeof o==='object'&&typeof o.answer==='string'&&Array.isArray(o.sources)&&o.sources.length<=8&&o.sources.every(s=>typeof s==='string')&&typeof o.sure==='boolean'&&!!o.tokens&&whole(o.tokens.in)&&whole(o.tokens.out)
}

// ---- The round.
type Claim={token:string,kind:'suggest'|'summary'|'reply'|'test',lang:'en'|'hi',brand:Brand,question:string,recent:string[],messages:Input['messages'],parts:Part[],customer:string|null,file:boolean,before:string[]}
type Result={state:'answer'|'handed',reason?:string,answer?:string,sources?:string[],other?:boolean,repeated?:boolean,provider:string,tokens_in:number,tokens_out:number}
async function ask(provider:Provider,input:Input,limit:number):Promise<Output>{
 const stop=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined
 // It works on a copy, so it cannot change what its answer is checked against.
 try{return await Promise.race([provider.answer(structuredClone(input),stop.signal),new Promise<never>((_,no)=>{timer=setTimeout(()=>{stop.abort();no(Error('timeout'))},limit)})])}finally{clearTimeout(timer)}
}
async function decide(provider:Provider,c:Claim,limit:number):Promise<Result>{
 const base={provider:provider.name,tokens_in:0,tokens_out:0},handed=(reason:string):Result=>({...base,state:'handed',reason})
 const input:Input={task:c.kind==='summary'?'summary':'answer',lang:c.lang,brand:c.brand,question:c.question,parts:c.parts,messages:c.messages,customer:c.customer??''}
 const work=async(given:Part[])=>{
   const out=await ask(provider,{...input,parts:given},limit)
   if(shaped(out)){base.tokens_in+=out.tokens.in;base.tokens_out+=out.tokens.out}
   return out
 }
 if(c.kind==='summary'){
   const out=await work([]),wrong=checkSummary(out,input)
   return wrong?handed(wrong):{...base,state:'answer',answer:out.answer.trim(),sources:[]}
 }
 const why=c.file?'file':leaveToPerson(c.recent)
 if(why)return handed(why)
 if(!c.parts.length)return handed('no_source')
 let out=await work(c.parts),repeated=false,given=c.parts
 if(shaped(out)&&out.sure&&c.before.length&&out.sources.some(s=>c.before.includes(s))){
   // The answer before this one rested on the same text, so it did not help. Another text gets one chance.
   given=c.parts.filter(p=>!c.before.includes(p.id));repeated=true
   if(!given.length)return handed('two_misses')
   out=await work(given)
   if(shaped(out)&&!out.sure)return handed('two_misses')
 }
 if(shaped(out)&&!out.sure)return handed('no_source')
 const wrong=check(out,given,c.brand)
 return wrong?handed(wrong):{...base,state:'answer',answer:out.answer.trim(),sources:out.sources,other:out.other===true,repeated}
}
// People who wait for a suggestion come first, then customers. Each workspace gets a few turns, and the whole round a fixed time.
export async function answerQuestions(db:Db,{provider=practice,limit=20,each=10000,round=15000}:{provider?:Provider,limit?:number,each?:number,round?:number}={}){
 const until=Date.now()+round,states:Record<string,number>={}
 const {rows}=await db.query<{tenant_id:string,id:string}>(`select tenant_id,id from (select q.tenant_id,q.id,q.created_at,row_number() over(partition by q.tenant_id order by q.kind='reply',q.created_at,q.id) turn from crm_fake.assistant_requests q
   where q.state='waiting' and q.next_at<=clock_timestamp() or q.state='working' and q.leased_until<clock_timestamp()) x where turn<=5 order by turn,created_at,id limit $1`,[limit])
 for(const {tenant_id:w,id} of rows){
   if(Date.now()>=until)break
   let claim:Claim|null=null,state='failed'
   try{
     claim=(await db.query<{v:Claim|null}>('select crm_fake.claim_question($1,$2) v',[w,id])).rows[0].v
     if(claim){const result=await decide(provider,claim,Math.max(1,Math.min(each,until-Date.now())));state=(await db.query<{v:string}>('select crm_fake.finish_question($1,$2,$3,$4) v',[w,id,claim.token,JSON.stringify(result)])).rows[0].v}else state='none'
   }catch{
     // One bad question never stops the others. It is tried again later, three times at most.
     await db.query('select crm_fake.fail_question($1,$2,$3)',[w,id,claim?.token??null])
   }
   states[state]=(states[state]??0)+1
 }
 return {states,document:await readDocument(db)}
}
