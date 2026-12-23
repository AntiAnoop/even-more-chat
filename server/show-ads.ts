import {people,type buildDemo} from './demo-core.ts'

// Made-up data for `npm run demo`: a form that asks for permission, a welcome that is on, one yes and one no.
export async function showAds({db,ids,call,workspace:w}:Awaited<ReturnType<typeof buildDemo>>){
 const {owner,agent}=people,form=crypto.randomUUID(),question='May we send you offers on WhatsApp?'
 const {rows:[template]}=await db.query<{id:string}>("select id from public.templates where tenant_id=$1 and name='admission_reminder'",[w])
 await call(owner,'save_ad_form($1,$2,$3,$4,true,null,null,$5)',[w,form,'Admissions form',ids[agent],JSON.stringify({question,answers:['Yes']})])
 await call(owner,'start_ad_welcome($1,$2,$3,0,$4,$5)',[w,form,crypto.randomUUID(),template.id,JSON.stringify({name:{from:'name'},course:{from:'text',text:'BBA'}})])
 for(const [i,[name,said]] of [['Nisha Example','Yes'],['Varun Example','No']].entries())await db.query('select crm_fake.receive_ad_lead($1,$2,$3,$4,$5,$6,$7,$8)',
  [w,form,'demo-'+i,name,'+91980000001'+i,new Date(Date.now()-(i+1)*6e4),JSON.stringify({campaign_id:'demo',campaign:'Admissions 2027',adset_id:'demo',adset:'Pune, 17 to 21',ad_id:'demo',ad:'Video, students talking'}),JSON.stringify({[question]:said})])
}
