import {randomUUID} from 'node:crypto'
import {answerQuestions} from './assistant.ts'
import {people,type buildDemo} from './demo-core.ts'

const answers:[string,string][]=[
 ['What is the fee for BBA?','The BBA fee is ₹85,000 a year. You can pay it in two parts.'],
 ['What is the MBA fee structure?','The MBA fee is ₹1,20,000 a year. The first half is due at admission and the second half in January.'],
 ['Are BBA admissions open?','Yes, BBA admissions are open until 30 June. Please bring your marksheets and one photo.'],
 ['When can I visit the campus?','You can visit the campus from Monday to Saturday, between 10 am and 4 pm.'],
 ['Is there a hostel?','Yes. A shared hostel room costs ₹40,000 a year, with meals.'],
 ['हॉस्टल की फीस कितनी है?','हॉस्टल के कमरे की फीस खाने के साथ ₹40,000 सालाना है।']]
const rules=`Admission rules
Applicants need at least 50% in class 12. Bring the original marksheet and one copy.
A seat is kept for 7 days after the form is accepted.
BBA admissions are open to students from every state.
Classes start on 1 August. The library is open from 8 am to 8 pm on class days.`
// Made-up data for `npm run demo`: what the assistant was taught, and two questions it already looked at.
export async function showAssistant({db,call,ids,workspace:w}:Awaited<ReturnType<typeof buildDemo>>){
 const {owner,agent}=people
 await call(owner,'save_assistant_brand($1,0,$2)',[w,JSON.stringify({name:'Demo Academy',about:'A made-up college for BBA and MBA, with a hostel.',tone:'friendly',languages:['en','hi'],always:['Offer a campus visit'],never:['guaranteed admission']})])
 for(const [title,text] of answers)await call(owner,'save_knowledge($1,$2,null,$3,$4,$5)',[w,randomUUID(),'answer',title,text])
 await call(owner,'save_knowledge($1,$2,null,$3,$4,$5)',[w,randomUUID(),'document','Admission rules',rules])
 const {version}=await call<{version:number}>(owner,'assistant_page($1)',[w])
 await call(owner,'save_assistant_settings($1,$2,$3,$4,null)',[w,version,'suggest',JSON.stringify({person:ids[owner],cap:50,hours:'any',opens:9,closes:18,notice:'Thank you. A person from our team will reply soon.'})])
 for(const name of ['Arjun Example','Sana Example']){
   const thread=await call<string>(owner,'(select thread_id from demo_inbox($1) where lead_name=$2)',[w,name])
   await call(agent,"ask_assistant($1,$2,$3,'suggest',null,'en',null)",[w,thread,randomUUID()])
 }
 await answerQuestions(db)
}
