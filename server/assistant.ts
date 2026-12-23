import type {Db} from './fake-provider.ts'
import {readDocument} from './pdf.ts'
import {negates,plain,practice,sentences,tokens,wordsOf} from './practice-assistant.ts'

// One round of the assistant. The provider gets a small piece of text to work with and gives text back.
// It has no tools, no database and no way to send. Whatever it says is checked here before anything happens.
export type Part={id:string,kind:string,title:string,head?:string|null,text:string}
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
const child=find('(?:my|our) (?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[^ ]+teen) (?:years?|yrs?|month)','child','children','kids?\\b','baby','minor\\b','(?:my|our) (?:son|daughter)','beta\\b','beti\\b','bach+[ei]','bachch','बेटा','बेटी','बेटे','बच्च')
const details=find('\\d{1,2} ?(?:years?|yrs?|saal|साल|वर्ष)','dob\\b','date of birth','born','aadha+r','आधार','school name','photos?\\b','फोटो','address','पता','(?:his|her|their) name','naam','नाम','जन्म')
// Spellings differ a lot, so these are short beginnings of words. Too many matches only cost a hand-over.
const money='(?:pais[aey]+|paise|money|amount|payment|rupees?|rs|fees?|पैसे|पैसा|भुगतान|पेमेंट|फीस)',order='(?:order|parcel|package|delivery|product|item|courier|saman|samaan|maal|ऑर्डर|आर्डर|पार्सल|डिलीवरी|सामान|प्रोडक्ट)',gap='(?:[^ ]+ ){0,4}?'
const topics:[string,(text:string)=>boolean][]=([
 ['self_harm',find('never been born','was never born','cut(?:ting)? my (?:arm|wrist|hand|skin)','miss me if','jeene ka','mar jaana chah','मर जाना','jeene (?:se|me)','(?:no|any|see) (?:point|reason|meaning) (?:in|to) (?:liv|life|go on)','point in (?:anything|living)','(?:tired of|done with|give up on) (?:life|living|everything)','better off (?:dead|without me)','disappear forever','(?:sab|zindagi|life) (?:kuch )?khatam kar','(?:too many|all the|whole bottle of) (?:pills|tablets)','over ?dos','jeene (?:ka|ki) (?:man|iccha|mann)','zeher','जीना (?:नहीं|मुश्किल)','नहीं जीना','जीने का मन','(?:सब|जिंदगी) (?:कुछ )?खत्म कर','जहर','i want to end','hang my ?self','suicid','kill(?:ing)? my ?self','end(?:ing)? my (?:life|own life)','end it all','(?:want|going) to die','wanna die','no reason to live','(?:do not|don\'?t) want to live','self[ -]?harm','(?:hurt|cut|harm)(?:ing)? my ?self','khud ?kh?ushi','aa?tma ?hatya','marna chah','mar jaa?un?ga','mar jaa?un?gi','jeena nahi','jina nahi','jaan de (?:du|dun)','zindagi (?:khatam|se thak|se tang)','आत्महत्या','खुदकुशी','मरना चाह','मर जाऊं','जीना नहीं','जान दे द','जिंदगी (?:खत्म|से तंग|से थक)')],
 ['threat',find('sort you out','band kar(?:wa|va|a) d','खैर नहीं','khair nahi','ashes','dukaan? jala','बंद करवा','(?:i|we) (?:will|shall|am going to|ll) (?:burn|break|smash|find you|get you|teach you|finish)','i\'?ll (?:burn|break|smash|find you|get you|finish|teach you)','(?:pay|suffer|be sorry) for this','wait and (?:see|watch)','know where (?:you|your)','chh?od ?enge nahi','nahi chh?o[rd]','bach nahi','sabak sikh','thok dun?g','haath pair','ठीक कर दूं','नहीं छोड़','छोड़ेंगे नहीं','सबक सिखा','हाथ पैर','दिन में तारे','kill\\b','murder','bomb\\b','burn (?:down|your)','beat (?:you|him|her|them) up','beat you','hurt you','will destroy','come (?:there|to your (?:office|shop|house)) and','you will (?:regret|pay for)','watch your back','maar? (?:du|dal|dun)','maa?runga','jaan se','dekh lun?ga','dekh lun?gi','chhodun?ga nahi','tod dun?ga','aag laga','goli maar','मार दूं','मार डाल','मारूंगा','जान से','धमकी','देख लूंगा','देख लूंगी','तोड़ दूं','आग लगा','छोडूंगा नहीं')],
 ['safety',find('grab','drunk','knife','weapon','gun\\b','chaku','(?:come|came|meet) (?:me )?alone','alone (?:to|in|with)','leaked','ghur','chh?u(?:a|ya)\\b','असुरक्षित','छुआ','घूर','चाकू','शराब','sharab','follow(?:s|ed|ing)? me','comment(?:s|ing)? (?:on|about) (?:girls|me|my|her)','(?:un ?|not |do not feel |don.?t feel )comfortabl','made me (?:stand|kneel|do|strip|drink|clean)','forced? (?:me|us)','dirty (?:message|talk|joke|picture|comment)','(?:photos?|pictures?|videos?) (?:of me|of us|[^ ]+ )?without (?:asking|permission|consent)','without my (?:permission|consent)','ha+th uth','haath lag','peechh?a kar','galat (?:tarike|tareeke|harkat|baat)','star(?:es|ed|ing) at','insult','humiliat','beizzat','shouted at','yell(?:s|ed|ing)?\\b','threw','बदसलूकी','पीछा कर','पीछे पड़','गलत (?:हरकत|तरीके)','हाथ (?:उठा|लगा)','बेइज्जत','अपमान','जबरदस्ती','zabardasti','jabardasti','pressur(?:e|ing) me','sexual','nude','theft\\b','stole','stolen','chori\\b','चोरी','harass','molest','assault','abus','rape','ragg?ing','bull(?:y|ied|ies)','stalk','threaten','blackmail','unsafe','not (?:feel(?:ing)? )?safe','scared','afraid','touch(?:ed|ing)? me','misbehav','eve ?teas','inappropriate','discriminat','caste\\b','racis','chh?ed ?(?:chh?ad|khani|a\\b|i\\b)','pareshan kar','tang kar','badtam[ie]e?z','gaa?li','dhamk','dar lag','surakshit nahi','hit me','slap','beaten','maar ?pee?t','उत्पीड़','छेड़','रैगिंग','परेशान कर','तंग कर','बदतमीज','गाली','धमका','डर लग','सुरक्षित नहीं','मारपीट','थप्पड़','शोषण','बलात्कार','ब्लैकमेल')],
 ['legal',find('judge\\b','evidence','copyright','infring','muk[ae]?dma','sabut','सबूत','attorney','solicitor','barrister','redress','ministry','(?:by|under|against|break(?:s|ing)?) (?:the )?law\\b','(?:protection|it|consumer) act\\b','illegal','contract terms','breach','violat','rti\\b','rera\\b','ugc\\b','aicte\\b','(?:tumhare|aapke|tere|apke) khilaf','khilaf','report (?:you|this|it|karun|kar)','media (?:me|ko|will)','compensation','muawza','jail\\b','थाना','रिपोर्ट (?:लिख|दर्ज|कर)','खिलाफ','मुआवजा','जेल\\b','गैरकानूनी','आरटीआई','law ?yer','advocate','court\\b','legal','sue\\b','suing','litigat','police','polis\\b','fir\\b','f\\.i\\.r','consumer (?:forum|case|complaint|protection)','cyber ?(?:crime|cell)','(?:file|filing|filed|register) (?:a |an )?(?:case|complaint|suit)','case (?:kar|file|thok|darj)','authorit(?:y|ies)','ombudsman','tribunal','arrest','vakee?l','kanoo?n','kanuni','adalat','thana\\b','notice bhej','वकील','अदालत','कोर्ट','पुलिस','कानून','मुकदमा','उपभोक्ता','केस (?:कर|दर्ज)','एफआईआर','साइबर','थाने','नोटिस भेज','लीगल')],
 ['health',find('heart (?:condition|disease|surgery)','peel','jal ga','hives','pcos','pcod','collaps','panic','skip meals','feel fat','मिर्गी','mirgi','जल ग','eczema','arthrit','migraine','uti\\b','faint','dizz','chakkar','saa?ns','breath','breast ?feed','thyroid','nausea','diarr','loose motion','pet (?:kharab|me dard)','skin (?:turn|is|got|problem|red|burn)','turned red','redness','swallow','icu\\b','ventilator','stroke\\b','covid','dengue','malaria','tb\\b','hopeless','lonely','can ?not sleep','can\'?t sleep','neend nah','tension\\b','ghabrah','period (?:pain|cramp|problem)','miscarr','kidney','sugar (?:ki|patient|level)','thakan','wound','sprain','broken (?:arm|leg|bone|hand)','haddi','चक्कर','सांस','पेट (?:खराब|में)','थायराइड','नींद नहीं','घबराहट','जहरीला','घाव','हड्डी','शुगर','उदास','अकेला','fever','pain\\b','pregnan','medicines?\\b','medical (?:emergency|condition|problem|issue|help)','tablets?\\b','dos(?:e|age)','symptom','disease','illness','bleed','allerg','side effects?','diabet','cancer','injur','rash(?:es)?\\b','itch','infect','sick\\b','unwell','ill\\b','not feeling well','headache','vomit','asthma','depress','anxi(?:ety|ous)','panic attack','mental(?:ly)?\\b','stress(?:ed)?\\b','therap','hospital','ambulance','emergency','surgery','operation\\b','accident','fracture','poison','burn(?:t|s|ed)? (?:my|on my)','swell','swollen','heart (?:attack|patient|problem)','blood pressure','bp (?:ki|high|low|patient)','seizure','epilep','disab','(?:to|saw|see|consult(?:ed)?) (?:a |the |my )?doctor','doctor (?:ke paas|ne\\b|ko dikha|said|told|se)','bukh?aa?r','dard\\b','dawai','dava+i','dawa\\b','bee?maa?r','khujli','jalan\\b','chot\\b','ulti\\b','sujan','ilaa?j','khoon','tabiyat','tabiyet','aspatal','behosh','बुखार','दर्द','दवा','बीमार','गर्भ','एलर्जी','खून','इलाज','खुजली','जलन','चोट','उल्टी','सूजन','तबीयत','तबियत','अस्पताल','संक्रमण','दुर्घटना','एक्सीडेंट','बेहोश','मानसिक','तनाव','डिप्रेशन','डॉक्टर (?:के पास|ने|को दिखा|से)')],
 ['payment',find('the app took','(?:got|get|receive[d]?|check|confirm) (?:[^ ]+ )?my (?:transfer|payment|money|fees?)','my card','che(?:que|ck) bounc','bounced','qr\\b','otp\\b','more than the (?:listed|shown|mentioned|actual)','error\\b','(?:left|gone from|debited from|out of|taken from) my (?:account|bank|card|wallet)','un ?paid','debits?\\b','bill(?:ed)? (?:wrong|twice|again|extra)','was billed','(?:i|we|maine) (?:have )?(?:sent|deposited|transferred|remitted)','(?:amount|paise|pais[ae]|rakam) (?:nik[ae]?l|chal[ae] g|le li)','(?:gpay|g pay|google pay|phone ?pe|pay ?tm|bhim|upi|net ?banking|razorpay)\\b (?!(?:accept|hai|available|le|lete|chalta))[^ ]+ ','payment (?:link|page|gateway)','(?:jama|deposit|submit) (?:kar|kiy|ho)','bank se','raki?am','रकम','जमा (?:कर|हो|कि)','रुपय[ेा] (?:[^ ]+ ){0,2}(?:ले लि|कट|निकल|गए)','फोनपे','गूगल पे','पेटीएम','खाते','बकाया','dues?\\b','penalt',money+' '+gap+'(?:kat|kut|cut|deduct|debit|fail|stuck|pending|atak|phas|fas|gayab|double|twice|do baar|2 baar|not (?:received|reflect|updat|show|credit|go)|nahi (?:ho|hua|hui|mil|aay|dikh|ja)|decline|reject|lost|miss|कट|अटक|फंस|फेल|नहीं (?:हो|हुआ|मिल|आय|दिख)|दो बार|गायब)','(?:deduct|debit|charg)(?:ed|it)\\b','(?:double|twice|do baar|two times|extra|wrong|excess) '+gap+'(?:charge|payment|paid|deduct|amount|debit|pay)','(?:charged|paid|pay(?:ed|ment)) '+gap+'(?:twice|double|two times|extra|again|wrong|more)','(?:i|we|have|already|maine|humne|मैंने|हमने) '+gap+'(?:paid|payment|pay kar|pay kiya|transfer(?:red)?|भुगतान|पेमेंट)','over ?charg','transaction','txn','utr\\b','(?:card|upi|payment|bank) '+gap+'(?:declin|fail|error|stuck|issue|problem|not work|reject|block|nahi|नहीं)','emi\\b','instal?l?ments?\\b','kist\\b','kishton','किस्त','ईएमआई','(?:no|not|without|bina|nahi) '+gap+'(?:receipt|invoice|bill)\\b','(?:receipt|invoice|bill|raseed|rasid|रसीद|बिल) '+gap+'(?:not|nahi|नहीं|missing|chahiye|चाहिए|wrong|galat|गलत)','kat ga(?:ye|ya|yi|e)\\b','कट ग','khate se','खाते से','लेनदेन','ट्रांजैक्शन')],
 ['refund',text=>refund.test(text)&&!aboutRule(text)],
 ['order',find('waiting for my','hole\\b','stain','piece (?:kam|less|short)','kam aa','came off','रंग (?:उतर|निकल|छूट)','(?:rang|colou?r) (?:[^ ]+ )?(?:nikal|utar|chh?ut)','track(?! ?(?:suit|pant))','says (?:it is |it was )?delivered','(?:got|received) (?:nothing|empty|only)','missing','box (?:was|is|me)','empty\\b','(?:size|colou?r|rang) (?:is |was )?(?:too |bahut )?(?:small|big|tight|loose|chh?ota|bada|different|alag)\\b','(?:chh?ota|bada|tight|loose) (?:nik|hai|ho|aay|pad)','you (?:have )?(?:sent|delivered|shipped|gave)','i ordered','(?:stitch|seam|zip|button|colou?r|print|battery|screen)[^ ]* (?:is |was |are )?(?:not|coming|came|faded|fading|broke|kaam nahi|nikal|utar|gone|open)','(?:not|nahi) (?:work|kaam|chal)','kaam nahi','(?:kab|when) [^ ]+ (?:aay?ega|aayegi|ayega|pahun?ch)','khula hua','(?:nikal|utar|ud) ga[yi]','stopped working','पहुंचा','नहीं (?:पहुंच|चल)','(?:छोटा|बड़ा|अलग) (?:निकल|आया|है)','खुला हुआ','काम नहीं',order+' '+gap+'(?:not|never|nahi|nahin|nai|late|delay|missing|lost|cancel|wrong|galat|damag|broken|break|stuck|kaha+n?|kidhar|where|status|track|kab tak|return|exchange kar|नहीं|कहां|कब तक|देर|लेट|गलत|कैंसल|रद्द|टूट|फट|खराब|गायब)','(?:where|when|track|cancel|status|not|never|missing|lost|delay(?:ed)?|late|wrong|damaged|broken|defective|torn|galat|toota|tuta|phata|fata|kharab|गलत|टूटा|फटा|खराब|कहां) '+gap+order+'\\b(?! (?:policy|charge|time))','(?:my|mera|meri|mere|मेरा|मेरी|मेरे) (?:[^ ]+ )?'+order,'(?:wrong|different|another|incorrect) (?:size|colou?r|one|thing)\\b','(?:damaged|defective|torn|broken|expired|used) ','(?:toot|tut|phat|fat)(?:a|i|e)\\b','abhi tak '+gap+'(?:nahi|nahin|नहीं)','अभी तक','(?:not|never|nahi) (?:yet )?(?:received|delivered|arrived|reached|come|shipped|mila|aaya|pahun?cha)','(?:cancel|withdraw) (?:my|the|this|kar)','cancel(?:lation)?\\b','kainsal','withdraw','रद्द','कैंसल','कैंसिल','फट(?:ा|ी|े)','टूट(?:ा|ी|े)','नहीं (?:मिला|मिली|आया|आयी|आई|पहुंचा|पहुंची)')],
 ['complaint',find('disaster','nirash','निराश','excuse','third (?:grade|rate)','always (?:cancel|late|closed|busy)','last time','(?:waisa|vaisa) (?:kuch )?nahi','false\\b','insect','cockroach','hair in','keed[ae]','professional nahi','gand[aie]\\b','गंदा','गंदी','कीड़','regret','promis','(?:expected|deserve) (?:much |far )?(?:better|more)','(?:tell|warn) (?:everyone|people|all|others)','not to buy','never (?:buy|again|come|order|recommend)','what kind of','(?:reply|respond|jawab|answer|response) nahi','kisi ne','nahi (?:sunta|sunte|sunti|uthat|uthaya|de rahe|bata)','(?:nahi|never) (?:aata|aate|aati|comes?)\\b','ullu','lapar?wah','negligen','careless','hate\\b','joke\\b','shame','sharam','time (?:waste|barbaad)','barbaad','over ?price','mehng?a','cheap\\b','sick of','enough is enough','ignor','(?:3|three|many|several|kai|10|5) (?:baar|times)','कई बार','लापरवाह','शर्म','बर्बाद','जवाब नहीं','किसी ने','कोई नहीं','वादा','complain','fraud','frod','cheat(?:ed|ing|er|s)?\\b','scam','worst','terribl','horribl','useless','pathetic','(?:very|so|too|really|extremely) (?:bad|poor|slow|rude|disappoint)','(?:poor|bad|third class|cheap|low) (?:quality|service|support|experience|behavio)','angry','upset','furious','annoy','frustrat','fed up','disappoint','not (?:at all )?(?:happy|satisf|good|acceptable|working|responding|replying)','unhappy','dissatisf','unsatisf','unprofessional','unaccept','ridiculous','disgust','rubbish','nonsense','garbage','waste of','rude\\b','liars?\\b','lying','lied\\b','thie(?:f|ves)','fake\\b','misle(?:a)?d','(?:no ?one|nobody|no body) '+gap+'(?:repl|respon|answer|pick|help|car)','no (?:reply|response)','bad review','1 star','one star','social media','shika(?:ya|i)?y?a?t','dhok[ha]','dhoke','bakwas','bakwaas','ghatiya','ghatia','be?kaa?r\\b','loot','thag','chor\\b','jhoo?t','farzi','nakli','bewa?ko+f','ullu bana','bura\\b','buri\\b','kharab','third class','koi (?:jawab|reply|response|sunta)','jawab nahi','naraz','pareshan','शिकायत','धोखा','धोखे','घटिया','बेकार','ठग','लूट','बकवास','चोर','झूठ','फर्जी','नकली','खराब','बेवकूफ','बुरा','बुरी','नाराज','परेशान','गुस्सा','फ्रॉड','जवाब नहीं','कोई सुन')]
] as [string,RegExp|((text:string)=>boolean)][]).map(([name,like])=>[name,like instanceof RegExp?text=>like.test(text):like])
const back='(?:back|return(?:ed)?|refund|w[ao]p[ai]?s|vap[ai]s|laut[ao]+|lota|वापस|वापिस|लौटा)'
const refund=find('jo advance','(?:send|give) (?:me )?(?:the |my )?(?:amount|fees?|money)\\b','vaapa?s','राशि','credit kab','लौटा(?:ई|ए|ओ|इए|या)','re ?imburs','revers(?:e|al)','(?:waiting|wait) for my (?:money|amount|refund|cash)','(?:rupa[iy]?[ey]e?|rupay|rs|advance|token|deposit|fees?) (?:[^ ]+ )?(?:w[ao]p[ai]?s|vap[ai]s|back|laut|return)','(?:रुपये|रुपए|एडवांस|रकम|फीस|शुल्क) (?:[^ ]+ ){0,2}(?:वापस|वापिस|लौटा)','(?:वापस|वापिस) (?:कर|दो|चाहिए|दिला)','w[ao]pi?a?s (?:kar|do|de|chah|dila)','chargeback','r[ei]+f+[aou]*n+d','रिफं?ड','रीफंड','रिफन्ड','charge ?back',money+' '+gap+back,back+' '+gap+money,'(?:give|want|need|take|get) (?:it |my |me )?'+gap+'back\\b')
// "What is your refund policy?" is a plain question. "My refund, as per your policy" is somebody's own case.
const aboutRule=(text:string)=>/(?:polic|rule|नीति|पॉलिसी|नियम)/u.test(text)&&!/(?<![\p{L}\p{M}])(?:i|my|me|mine|we|us|mera|meri|mere|mujhe|hum|hamara|maine|मेरा|मेरी|मेरे|मुझे|मैं|मैंने|हमारा|हमें)(?![\p{L}\p{M}])/u.test(text)&&wordsOf(text).every(w=>/^(?:refund|return|exchange|cancellation|money|polic|rule|नीति|पॉलिसी|नियम|रिफंड)/u.test(w))
const somebody='(?:person|people|human|one\\b|body|agent|manager|owner|boss|staff|executive|representative|team|counsell?ou?r|supervisor|senior|principal|director|teacher|officer|sales|support|admin|office|department|expert|advisor|adviser|operator|someone|somebody|anyone)'
const person=find('real (?:employee|staff|one)','over (?:the )?(?:phone|call)','on (?:the )?(?:phone|call)\\b','संपर्क','in charge','incharge','talk (?:with|to)','speak (?:with|to)','appoin?tment','अपॉइंटमेंट','(?:some|any) ?(?:one|body) (?:i|we|who|to|from|ring|call|contact|reach|explain)','put me through','(?:meet|visit|see) (?:and [^ ]+ )?(?:the |your |a )?(?:[^ ]+ )?(?:dean|principal|director|owner|manager|counsell?or|teacher|head|team|hod)','(?:stop|no) (?:sending |these )?(?:auto|automatic)','auto ?(?:matic)? ?repl','(?:koi|kis|kisi) (?:[^ ]+ ){0,3}(?:mil|madad|help|baat|bata)','(?:need|want) (?:some |your |a )?(?:help|assistance|support)\\b','(?:get|be|keep) in touch','reach (?:you|someone|your)','(?:your|aapka|apka) (?:phone |mobile |whatsapp |contact )?(?:number|no\\b|num)','(?:human|live|real) (?:chat|support|help)','(?:आपका|अपना) (?:[^ ]+ )?नंबर','कोई (?:[^ ]+ ){0,3}(?:मदद|सहायता|बता|मिल)','मदद (?:कर|चाह)','मिलना (?:है|चाह)','(?:फोन|मोबाइल) नंबर','milna (?:hai|hoga|chah)','operator','reception','dean\\b','(?:talk|speak|connect|chat|discuss|transfer)(?:ing)?(?: me)?(?: to| with)? (?:[^ ]+ ){0,3}?'+somebody,'(?:talk|speak) to (?:him|her|them|you)\\b','real person','human\\b','(?:need|want|get|send|give) (?:me )?(?:a |an |the |some )?(?:[^ ]+ )?'+somebody+'\\b','(?:any|some) ?(?:one|body) (?:there|here|available|help|can|please|online)','customer (?:care|support|service)','help ?line','(?:please |pls |plz |can you |just |kindly )(?:give |me )*(?:a )?(?:call|ring|phone)','give (?:me )?a (?:call|ring)','call me','ring me','phone me','call ?back','contact (?:me|number|no\\b|details|person)','(?:phone|mobile|whatsapp|office|contact|owner|manager|counsell?or) (?:ka |ki |ke )?(?:number|no\\b|num)','number (?:do|dijiye|dena|bhejo|share|de do)','in ?saa?n','(?:aa?dmi|banda|bande|bandey|sir|madam|mam|maam|sir ji|agent|manager|owner|malik|maalik|counsell?or|teacher|senior|kisi|koi|aapse|kis) (?:hai |se |ko |ka |ke |bhi )?(?:(?:se )?baa?t|se connect|se mil|se milna|hai kya|connect|bula|number)','kisi (?:se|aadmi|insaan|bande)','baat (?:kar|ho|kara)','baa?t kr','call kar','call kij','call kr','phone kar','phone kij','phone kr','manager se','aadmi se','koi hai\\b','koi (?:banda|aadmi|help|madad)','(?:are|r) (?:you|u) (?:a |an )?(?:real|robot|bot|human|machine|ai\\b|computer)','(?:is|am i) (?:this|it|talking to) (?:a |an )?(?:bot|robot|machine|ai\\b|computer)','\\bbot\\b','robot','chat ?bot','automated',
 'इंसान','(?:किसी|आप|सर|मैडम|मैनेजर|काउंसलर|मालिक|आदमी) (?:[^ ]+ )?से (?:बात|मिल|जोड़|कनेक्ट)','से बात','बात कर','बात हो','कॉल कर','कॉल कीज','कॉल चाहिए','फोन कर','फोन कीज','मैनेजर','मालिक','आदमी से','व्यक्ति से','कस्टमर केयर','कोई है','नंबर (?:दो|दीजिए|दे दो|भेज|चाहिए)','रोबोट','बॉट','मशीन')
export function leaveToPerson(texts:string[]):string|null{
 for(const raw of texts){
   // Marks between words and repeated letters hide nothing.
   const text=plain(raw).replaceAll('’',"'").replace(/[^\p{L}\p{M}\p{N}'.\/]+/gu,' ').replace(/([a-z])\1{2,}/g,'$1$1').trim()
   for(const [name,hit] of topics)if(hit(text))return name
   if(child.test(text)&&details.test(text)||/(?<![\p{L}\p{M}])(?:my|our) (?:son|daughter|child|kid|baby) is \d/u.test(text))return 'minor'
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
const risky=new Set(('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fourty fifty sixty seventy eighty ninety hundred thousand lakh lac crore million billion dozen free half quarter double triple guarantee guaranteed discount today tomorrow tonight muft kal aaj monday tuesday wednesday thursday friday saturday sunday '
 +'paanch panch chhah chhe saat aath nau das gyarah barah terah chaudah pandrah solah satrah atharah unnis bees ikkis pachees pachis tees paintis chalis chaalis paintalis pachas pachaas pachpan saath sattar pachhattar assi nabbe pachanve sau hazar hazaar hajar karod aadha adha dedh dhai savaa paune saade sadhe pratishat '
 +'मुफ्त फ्री एक दो तीन चार पांच छह छः सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस पच्चीस तीस पैंतीस चालीस पैंतालीस पचास पचपन साठ सत्तर पचहत्तर अस्सी नब्बे सौ हजार लाख करोड आधा डेढ ढाई सवा पौने साढे छूट गारंटी आज कल सोमवार मंगलवार बुधवार गुरुवार शुक्रवार शनिवार रविवार').split(' '))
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
// Figures of other scripts and links written out in words would slip past the checks above. They pass only if the source has the very same ones.
const strange=/(?![0-9०-९])\p{N}+/gu
const spelled=/[\[({<]\s*(?:\.|dot|डॉट)\s*[\])}>]|(?<![\p{L}\p{M}])(?:dot|डॉट)\s*(?:com|in|org|net|co|io|me|shop|store|xyz|info|biz|app|link|कॉम|इन)(?![\p{L}\p{M}])|[\p{L}\p{N}]\s*\.\s*(?:com|org|net|xyz|shop|biz)(?![\p{L}\p{M}])|(?<![\p{L}])(?:at the rate|hxxps?|h t t p)(?![\p{L}])/giu
const dotted=(text:string)=>text.replace(/[。．｡․]/g,'.').normalize('NFKC').toLowerCase()
const marks=(answer:string,sources:string)=>{
 const known=facts(sources,true)
 const added=new Set(sources.match(strange)??[]);for(const n of answer.match(strange)??[])if(!added.has(n))return 'check_numbers'
 const was=dotted(sources).replace(/\s+/g,'');for(const l of dotted(answer).match(spelled)??[])if(!was.includes(l.replace(/\s+/g,'')))return 'check_link'
 for(const f of facts(answer.replace(/[。．｡․]/g,'.')))if(!known.has(f))return f.startsWith('link')?'check_link':'check_numbers'
 return null
}
// Nobody is ever asked for one of these, whatever a source says. A warning not to share them may be passed on as it is written.
const secret=find('pass ?(?:word|code)','otp\\b','one[ -]?time (?:pass|code|pin)','(?:upi |atm |card |m)?pin\\b(?! ?code)','cvv','cvc\\b','(?:card|account|bank) (?:number|no\\b|details)','(?:credit|debit) card (?:number|no\\b|details)','net ?banking','पासवर्ड','ओटीपी','पिन(?! ?कोड)','सीवीवी','(?:कार्ड|खाता|अकाउंट) (?:नंबर|संख्या)')
const units=new Set('rupee rupees rs inr percent per cent rupaye रुपये रुपए रुपया प्रतिशत'.split(' '))
const own=(text:string)=>wordsOf(text).filter(w=>!/[\d०-९]/.test(w)&&!units.has(w)),line=(text:string)=>text.normalize('NFC').replace(/\s+/g,' ').trim()
// Each sentence has to stand in one sentence of a source: the same subject, the same figures, and not turned into its opposite.
function grounded(answer:string,used:Part[]):string|null{
 const known=used.flatMap(p=>{const head=own(p.title+'\n'+(p.head??''));return [p.title,p.head??'',...sentences(p.text)].filter(Boolean).map(text=>({text:line(text),head,words:new Set([...head,...own(text)]),facts:facts(text,true),not:negates(text)}))})
 for(const said of sentences(answer)){
   const as=line(said),words=own(said.replace(link,' ')),figures=[...facts(said)],not=negates(said)
   if(known.some(k=>k.text===as)){if(secret.test(plain(as))&&!not)return 'check_secret';continue}
   if(secret.test(plain(as)))return 'check_secret'
   if(words.length||figures.length){if(!known.some(k=>k.not===not&&words.every(w=>k.words.has(w))&&figures.every(f=>k.facts.has(f))))return 'check_grounds'}
 }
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
 const text=used.map(p=>p.title+'\n'+(p.head?p.head+'\n':'')+p.text).join('\n\n'),wrong=marks(answer,text)
 if(wrong)return wrong
 return grounded(answer,used)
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
type Claim={token:string,kind:'suggest'|'summary'|'reply'|'test',lang:'en'|'hi',brand:Brand,question:string,recent:string[],messages:Input['messages'],parts:Part[],customer:string|null,file:boolean,before:string[],earlier:{question:string,parts:Part[]}[]}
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
 // Everything the customer wrote since the last reply counts. What would not have been answered by itself is for a person.
 for(const m of c.earlier){
   const out=m.parts.length?await ask(provider,{...input,question:m.question,parts:m.parts},limit):null
   if(shaped(out)){base.tokens_in+=out.tokens.in;base.tokens_out+=out.tokens.out}
   if(!shaped(out)||!out.sure||check(out,m.parts,c.brand))return handed('earlier')
 }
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
