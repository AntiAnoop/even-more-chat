import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {withDemo} from './app.mjs'
import {showcase} from '../server/demo.ts'
import {recipes,shopRecipes} from '../shared/automation.ts'
import {presets} from '../shared/crm.ts'
import {starters} from '../shared/marketing.ts'

// Walks through the app in Hindi for every role, opens the forms, and fails on any English word left on the page or in a name read aloud.
// What people wrote themselves (names, stages, tags, messages) is read from the database and left out, so only our own words are judged.
const written=`select name from tenants union select unnest(array[name,phone,source]||tags) from leads union select name from pipeline_stages union select unnest(label||options) from lead_fields
 union select body from lead_activity where kind in ('note','stage') union select evidence from consent_events union select title from deals union select title from tasks union select unnest(array[name,body]) from saved_replies
 union select unnest(array[name,body,header_text,footer]) from templates union select value from templates,jsonb_each_text(samples) union select name from workflows union select unnest(array[name,tag]) from campaigns
 union select v#>>'{}' from (select jsonb_path_query(draft,'$.steps[*].**.text') v from workflows union all select jsonb_path_query(draft,'$.steps[*].**.label') from workflows union all select jsonb_path_query(draft,'$.steps[*].title') from workflows) x
 union select body from crm_fake.inbound union select body from crm_fake.outbound_intents union select body from crm_fake.thread_notes
 union select unnest(array[title,body]) from crm_fake.assistant_entries union select unnest(array[question,answer]) from crm_fake.assistant_requests union select jsonb_path_query(sources,'$[*].title')#>>'{}' from crm_fake.assistant_requests union select v from crm_fake.assistant_settings,lateral unnest(array[notice,brand->>'name',brand->>'about',brand->'always'->>0,brand->'never'->>0]) v
 union select name from crm_fake.chat_files union select name from crm_fake.ad_forms union select permission->>'question' from crm_fake.ad_forms union select jsonb_array_elements_text(permission->'answers') from crm_fake.ad_forms union select btrim(regexp_split_to_table(body,'\\{\\{[a-z_]+\\}\\}'),' ,.?') from templates union select unnest(array[campaign,adset,ad]) from crm_fake.ad_leads union select url from crm_fake.webhooks union select name from api_keys union select hint from api_keys
 union select unnest(array[name,code,description,link]) from products union select unnest(array[name,code]) from order_lines union select unnest(array[address,note,courier,tracking]) from orders union select i->>'name' from crm_fake.carts,jsonb_array_elements(items) i
 union select unnest(array[name,details->>'type',details->>'area',details->>'address']) from crm_fake.items union select name from crm_fake.custom_sections union select title from crm_fake.custom_records union select f->>'label' from crm_fake.custom_sections,jsonb_array_elements(fields) f union select f->>'name' from crm_fake.custom_sections,jsonb_array_elements(steps) f`
// Allowed, with the reason: brands and technical terms Hindi speakers know by these letters, e-mail addresses, units and clock times.
const allowed=[/\S+@\S+/g,/https?:\/\/\S*/g,/\{\{\w+\}\}/g,
 /\b(whsec|crm)_\S+/g,/\b(https|WhatsApp|Meta|Facebook|Instagram|CRM|CSV|Excel|Google Sheets|API|STOP|PDF|JPEG|PNG|QR|ID|UTC|KB|MB|n8n|am|pm)\b/g,
 /Asia\/Kolkata|Kolkata/g,           // The time zone's own name.
 /north/g,                           // The demo's team name.
 /Name,Phone/g,                      // Column names the import understands.
 /\b(name|course|date|project)\b/g,  // {{name}} and other gaps in a template, as the owner wrote them.
 /fee_reminder/g,                    // How a template name is written: small letters, no spaces.
 /XXXX(-XXXX)+/g]                    // The shape of a recovery code.
// Examples to start from. Their stage names and messages become the owner's own words, so they stay as they are.
const texts=x=>typeof x==='string'?/[A-Z]/.test(x)?[x]:[]:x&&typeof x==='object'?Object.values(x).flatMap(texts):[]
const examples=[...Object.values(presets).flat().map(s=>s[0]),...texts(Object.values({...recipes,...shopRecipes})),...texts(Object.values(starters))]
const visible=page=>page.evaluate(()=>{
 const found=new Set,shown=e=>e.checkVisibility()&&e.getClientRects().length,walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
 for(let t;t=walk.nextNode();){const e=t.parentElement;if(!/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)&&shown(e))found.add(t.data.trim())}
 for(const e of document.querySelectorAll('[aria-label],[placeholder],[title],[alt]'))if(shown(e))for(const a of ['aria-label','placeholder','title','alt'])found.add(e.getAttribute(a)??'')
 return [...found]
})
// Not pressed: leaving the page or the workspace, changing the language, and what cannot be taken back.
const never=/^(चैट|लीड|काम|और|साइन आउट|भाषा.*|वापस|.* पर वापस|वर्कस्पेस .*|हाँ, .*|.*एक्सपोर्ट करें|.*फ़ाइल.*|.*रीफ़्रेश.*|.*की बातचीत खोलें|.*की लीड खोलें.*|.*मिटाएँ|लीड देखें|.* के रूप में जुड़ें|संदेश|पूरी करें|बातचीत फिर खोलें|उनका डेटा निकालें|बंद करें|रद्द करें|फिर से|.*: \d+)$/
await withDemo(async({demo,people,enter})=>{
 await showcase(demo)
 const {call,db,workspace:w,ids}=demo,{owner}=people,form=randomUUID(),flow=randomUUID(),plan=randomUUID()
 // A little of everything, so that few pages are empty.
 const {version}=await call(owner,'crm_config($1)',[w])
 await call(owner,'save_fields($1,$2,$3)',[w,version,JSON.stringify([{label:'Batch',kind:'select',options:['Morning','Evening']},{label:'Hostel',kind:'checkbox',options:[]},{label:'Budget',kind:'number',options:[]}])])
 const [batch,hostel]=(await call(owner,'crm_config($1)',[w])).fields
 await call(owner,'save_workflow($1,$2,null,$3,$4)',[w,flow,'Greeting',JSON.stringify({trigger:{type:'schedule',days:[1,3],hour:10},steps:[{id:'s1',type:'condition',test:'field',field:hostel.id,value:'true',yes:'next',no:'end'},{id:'s2',type:'condition',test:'field',field:batch.id,value:'Morning',yes:'next',no:'end'},
  {id:'s3',type:'ask',text:'Shall we call?',options:[{label:'Call me',go:'next'},{label:'Not today',go:'end'}]},{id:'s4',type:'condition',test:'hours',value:'9-18',yes:'next',no:'end'},{id:'s5',type:'wait',minutes:120},{id:'s6',type:'assign',agent:'least',free:true},{id:'s7',type:'task',title:'Ring back',days:1},{id:'s8',type:'handoff'}]})])
 await call(owner,'publish_workflow($1,$2,0)',[w,flow])
 const {rows:[template]}=await db.query("select id from templates where name='admission_reminder'")
 await call(owner,'save_campaign($1,$2,null,$3,$4,null,null,$5,null,null)',[w,plan,'Open day',template.id,JSON.stringify({name:{from:'name'},course:{from:'text',text:'BBA'}})])
 await call(owner,'save_ad_form($1,$2,$3,$4,true,null)',[w,form,'Spring form',ids[people.agent]]);await call(owner,'practice_ad_lead($1,$2,$3)',[w,form,randomUUID()]);await call(owner,'practice_ad_chat($1,$2)',[w,randomUUID()])
 await call(owner,'create_webhook($1,$2,$3)',[w,'https://hooks.example.com/crm',['lead.created']]);await call(owner,'create_api_key($1,$2,$3,30)',[w,'Site',['leads:write']])
 // The file typed below: its column names and its rows, and the same example under the empty box.
 const setup=await call(owner,'workspace_setup($1)',[w]),site=randomUUID();await call(owner,'save_sections($1,$2,$3)',[w,setup.version,JSON.stringify([{key:'properties',shown:true}])])
 await call(owner,'save_project($1,$2,null,$3,$4,$5,null,$6,null)',[w,site,'Green Park','Baner','1 Sample Road','https://example.com/b.pdf']);await call(owner,'add_units($1,$2,$3,1,3,$4,0)',[w,site,'Tower A',JSON.stringify([{type:'2 BHK',size:950,facing:'East',price:650000000},{type:'3 BHK',price:1210000000}])])
 const mine=randomUUID(),flows=['Fresh','Over'].map((name,i)=>({id:randomUUID(),name,done:!!i}));await call(owner,"save_own_section($1,$2,null,'Claims','note',$3,$4,false)",[w,mine,JSON.stringify([{id:randomUUID(),label:'Cost',kind:'money',options:[]},{id:randomUUID(),label:'Day',kind:'date',options:[]}]),JSON.stringify(flows)]);await call(owner,"save_record($1,$2,$3,null,null,'Broken mixer',null,'{}')",[w,mine,randomUUID()])
 const left=new Map,typed=[],theirs=new Set // Words somebody wrote stay theirs, also in the moment after they are removed.
 const walk=async(who,width,most)=>{
   const s=await enter(people[who],width),{page,click}=s;await click('More');await click('Language: English');await click('Language हिन्दी');await page.getByText('भाषा',{exact:true}).first().waitFor()
   const check=async where=>{
     await page.waitForTimeout(60)
     for(const r of (await db.query(written)).rows)theirs.add(Object.values(r)[0])
     const own=[...theirs].concat(examples,typed).filter(x=>x?.length>1).flatMap(x=>[x,x.split('\n')[0],x.toLowerCase()]).sort((a,b)=>b.length-a.length)
     for(const text of await visible(page)){
       if(!/[A-Za-z]{2}/.test(text))continue
       let rest=text;for(const x of own)rest=rest.replaceAll(x,' ');for(const x of allowed)rest=rest.replace(x,' ')
       if(/[A-Za-z]{2}/.test(rest)&&!left.has(text))left.set(text,who+', '+where)
     }
   }
   const names=()=>page.evaluate(()=>[...document.querySelectorAll('button,[role=button],[role=switch]')].filter(e=>e.checkVisibility()&&!e.disabled&&e.getAttribute('aria-disabled')!=='true').map(e=>e.getAttribute('aria-label')??e.textContent))
   const button=name=>page.locator('button,[role=button],[role=switch]').and(page.getByLabel(name,{exact:true}).or(page.getByText(name,{exact:true}))).last()
   // The question about unsaved work is part of the walk. The answer is always to leave.
   const leave=async()=>{await page.waitForTimeout(80);const question=page.getByText('सेव किए बिना जाएँ?');if(await question.isVisible()){await check('leaving');await button('जाएँ').click();await question.waitFor({state:'hidden'})}}
   const home=async()=>{if(width<900)for(let i=0;i<3;i++){const back=page.locator('[aria-label$="वापस"]').first();if(!await back.isVisible())break;await back.click();await leave();await page.waitForTimeout(100)}}
   // Presses each button of the page once, newest first, so that a form is looked through before the next one opens.
   const press=async(where,menu)=>{
     const done=new Set(menu)
     for(let n=0;n<most;n++){
       const next=(await names()).filter(x=>x&&!done.has(x)&&!never.test(x)).at(n%2?-1:0);if(!next)break
       done.add(next);await button(next).click({timeout:1500}).catch(()=>{});await check(where+' > '+next)
     }
   }
   for(const [tab,all,first] of [...who==='analyst'?[]:[['चैट','खुली बातचीत दिखाएँ','Mira Example की बातचीत खोलें']],['लीड','सभी चरण दिखाएँ','Mira Example की लीड खोलें'],['काम']]){
     await home();await click(tab);await leave();await page.waitForTimeout(250);await check(tab)
     if(first){await click(all);await leave();const menu=await names();await click(first);await leave();await page.waitForTimeout(300);await check(first);await press(first,menu)}
   }
   await home();await click('और');await leave();await check('और')
   const all=await names(),pages=all.slice(all.indexOf('होम'),all.findIndex(x=>x.startsWith('भाषा')))
   assert.ok(pages.length>1,'pages for '+who)
   for(const name of pages){await home();await click('और');await leave();await page.getByRole('button',{name,exact:true}).last().click();await leave();await page.waitForTimeout(250);await check(name)
     // Every form of the assistant, because pressing at random may miss one.
     if(name==='एआई सहायक')for(const x of ['अपने बिज़नेस की जानकारी बदलें','जवाब जोड़ें','रद्द करें','जानकारी जोड़ें','रद्द करें','दस्तावेज़ जोड़ें','खुद जवाब दे','कब जवाब दे: किसी भी समय','कब जवाब दे सिर्फ़ इस समय में']){await button(x).click({timeout:5000});await check(name+' > '+x)}
     if(!['होम','सूचनाएँ'].includes(name))await press(name,all)}
   if(who==='owner'){
     // The shop's forms, step by step, because the walk above does not reach the end of each.
     const open=async name=>{await home();await click('और');await leave();await page.getByRole('button',{name,exact:true}).last().click();await leave();await page.waitForTimeout(250)}
     const tap=async(name,where)=>{await button(name).click();await page.waitForTimeout(250);await check(where)}
     await open('उत्पाद');await tap('नया उत्पाद','new product');await page.locator('input').nth(0).fill('Bag');await page.locator('input').nth(1).fill('x');await check('a wrong price');await open('उत्पाद');await tap('Campus hoodie बदलें','edit product');await tap('उत्पाद हटाएँ','remove product')
     await open('उत्पाद');typed.push('Bag','Hoodie','code','price','stock','link','shown','HD-01','Q-1','Q-2','Q-3','Q-4','Q-5');await tap('फ़ाइल से लाएँ','import products');await page.locator('textarea').first().fill('code,name,price,stock,link,shown\nHD-01,Bag,1,1,,\nHD-01,Bag,1,1,,\n,Bag,1,1,,\nQ-1,,1,1,,\nQ-2,Bag,x,1,,\nQ-3,Bag,1,x,,\nQ-4,Bag,1,1,x,\nQ-5,Bag,1,1,,x');await tap('चिपकाए टेक्स्ट से आगे बढ़ें','import columns');await tap('पंक्तियाँ जाँचें','import preview');await open('उत्पाद');typed.length=0
     await open('ऑर्डर');await tap('ऑर्डर 1002 खोलें','order');await tap('ऑर्डर रद्द करें','cancel order');await open('ऑर्डर');await tap('ऑर्डर 1001 खोलें','shipped order');await tap('डिलीवरी बदलें','delivery');await open('ऑर्डर');await tap('ऑर्डर दिखाएँ: छोड़ी गई कार्ट','left carts');await tap('छोड़ी गई कार्ट आज़माएँ','practice cart');await tap('दुकान का ऑर्डर आज़माएँ','practice order')
     await open('प्रॉपर्टी सूची');await tap('नया प्रोजेक्ट','new project');await open('प्रॉपर्टी सूची');await tap('प्रोजेक्ट Green Park खोलें','project');await tap('फ़्लैट या प्लॉट जोड़ें','add flats');await page.locator('input').nth(1).fill('9x');await page.locator('input').nth(5).fill('x');await tap('मंज़िल पर एक और फ़्लैट जोड़ें','wrong price');await tap('प्लॉट या विला','add plots')
     await open('प्रॉपर्टी सूची');await tap('प्रोजेक्ट Green Park खोलें','project');await tap('प्रोजेक्ट बदलें','edit project');await tap('Tower A हटाएँ','remove tower');await open('प्रॉपर्टी सूची');await tap('प्रोजेक्ट Green Park खोलें','project');await page.getByRole('button',{name:/^101,/}).click();await page.waitForTimeout(250);await check('flat')
     await tap('होल्ड करें: 101','hold');await page.locator('input').last().fill('Mira');await page.waitForTimeout(700);await tap('लीड Mira Example चुनें','hold for');await tap('पक्का करें: होल्ड करें','held');await tap('होल्ड खत्म करें: 101','end hold');await tap('जानकारी बदलें','edit flat');await tap('101 हटाएँ','remove flat')
     await open('Claims');await check('own section');await tap('Broken mixer खोलें','own entry');await page.locator('input').last().fill('x');await check('a wrong date');await tap('ग्राहक चुनें','customer of an entry');await open('Claims');await tap('Broken mixer खोलें','own entry');await tap('यह एंट्री हटाएँ','delete an entry')
     await open('सेक्शन');await tap('अपना सेक्शन बनाएँ','builder');await tap('शिकायतें से शुरू करें','an example');await tap('चरण 1 पर काम पूरा','a step');await open('सेक्शन');await tap('सेक्शन बदलें: Claims','change a section');await tap('फ़ील्ड 1 हटाएँ','without a field');await tap('चरण 1 का नाम हटाएँ','one step')
     await home();await click('लीड');await leave();await click('सभी चरण दिखाएँ');await click('Mira Example की लीड खोलें');await page.waitForTimeout(300);await check('flats of a lead');await tap('प्रॉपर्टी ढूँढें','find a flat')
     await home();await click('चैट');await leave();await click('खुली बातचीत दिखाएँ');await click('Mira Example की बातचीत खोलें');await page.waitForTimeout(300);await tap('फ़ाइल और अन्य','chat tools');await tap('प्रॉपर्टी भेजें','send a property');await tap('Green Park का ब्रोशर चुनें','brochure');await tap('दूसरी चुनें','choose again');await tap('एक प्रॉपर्टी','one property')
     await home();await click('चैट');await leave();await click('खुली बातचीत दिखाएँ');await click('Mira Example की बातचीत खोलें');await page.waitForTimeout(300);await tap('फ़ाइल और अन्य','chat tools');await tap('उत्पाद भेजें','send a product');await tap('Notebook set चुनें','product chosen')
   }
   await page.close()
 }
 await Promise.all([walk('manager',390,14),walk('agent',390,8),walk('analyst',1280,4)])
 // Last, because the owner also changes roles on the team page.
 await walk('owner',1280,14)
 assert.deepEqual([...left].map(([text,where])=>`${text}   (${where})`),[],'English left in Hindi')
 console.log('PASS no English left in Hindi, for every role')
})
