import assert from 'node:assert/strict'
import {withDemo} from './app.mjs'

// The app in Hindi. Names, stages, tags and messages stay as people wrote them.
await withDemo(async({demo,people,enter,shot})=>{
 for(const width of [360,1280]){
   const s=await enter(people.owner,width),{page,click,fits}=s,see=text=>page.getByText(text,{exact:true}).first().waitFor()
   await click('More');await click('Language: English');await click('Language हिन्दी')
   await see('आप मालिक हैं');await see('तैयार जवाब');await fits();await shot(page,'hindi-more-'+width)
   assert.equal(await page.evaluate(()=>document.documentElement.lang),'hi')
   await click('चैट');await page.getByPlaceholder('बातचीत खोजें').waitFor();await fits();await shot(page,'hindi-chats-'+width)
   await click('Mira Example की बातचीत खोलें');await see('आज');await page.getByText('Hello, are BBA admissions open for this year?').waitFor()
   await page.getByLabel('जवाब',{exact:true}).fill('नमस्ते');await click('फ़ाइल और अन्य');await see('टेम्पलेट भेजें');await fits();await shot(page,'hindi-chat-'+width);await click('मेन्यू बंद करें')
   await click('जवाब भेजें');await page.getByText('नमस्ते').first().waitFor()
   if(width<900)await click('चैट पर वापस')
   await click('लीड');await click('Mira Example की लीड खोलें');await see('मार्केटिंग की अनुमति');await page.getByRole('button',{name:'Qualified में ले जाएँ',exact:true}).waitFor();await fits();await shot(page,'hindi-lead-'+width)
   if(width<900)await click('लीड पर वापस')
   await click('काम');await fits();await shot(page,'hindi-tasks-'+width);await click('और');await click('होम');await see('जवाब के इंतज़ार में चैट');await fits();await shot(page,'hindi-home-'+width)
   // Remembered on this device, before anyone signs in.
   await page.reload();await page.getByLabel('पासवर्ड').waitFor();await fits();await shot(page,'hindi-sign-in-'+width)
   await click('भाषा: हिन्दी');await click('भाषा English');await page.getByLabel('Password').waitFor();assert.deepEqual(s.errors,[])
 }
 console.log('PASS Hindi on phone and desktop')
})
