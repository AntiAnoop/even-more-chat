import {z} from 'zod'
import {orderParts,rule,type Template} from './marketing.ts'
import {reached} from './canvas.ts'
const target=z.string()
// go: the step after this one, when it is not the next in the list. x and y: its place on the drag-and-drop page.
const base={id:z.string(),go:target.optional(),x:z.number().optional(),y:z.number().optional()}
export const step=z.discriminatedUnion('type',[
 z.object({...base,type:z.literal('message'),text:z.string()}),
 z.object({...base,type:z.literal('template'),template:z.string(),mapping:z.record(z.string(),rule)}),
 z.object({...base,type:z.literal('ask'),text:z.string(),options:z.array(z.object({label:z.string(),go:target}))}),
 z.object({...base,type:z.literal('condition'),test:z.enum(['stage','tag','hours','field']),value:z.string(),field:z.string().optional(),yes:target,no:target}),
 z.object({...base,type:z.literal('wait'),minutes:z.number()}),
 z.object({...base,type:z.literal('tag'),tag:z.string()}),
 z.object({...base,type:z.literal('stage'),stage:z.string()}),
 z.object({...base,type:z.literal('task'),title:z.string(),days:z.number()}),
 // agent: a person, or 'least' for whoever has the fewest open leads. free: only when nobody has the lead yet.
 z.object({...base,type:z.literal('assign'),agent:z.string(),free:z.boolean()}),
 // The customer books, moves or cancels an appointment by answering with numbers (102_book_in_chat.sql).
 z.object({...base,type:z.literal('booking'),lang:z.enum(['en','hi'])}),
 z.object({...base,type:z.literal('handoff')})])
export type Step=z.infer<typeof step>
export const graph=z.object({trigger:z.object({type:z.enum(['inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application','membership','later']),wait:z.number().optional(),field:z.string().optional(),section:z.string().optional(),form:z.string().optional(),status:z.string().optional(),meeting:z.enum(['visit','call','appointment']).optional(),keyword:z.string().optional(),tag:z.string().optional(),stage:z.string().optional(),days:z.array(z.number()).optional(),hour:z.number().optional()}),steps:z.array(step)})
export type Graph=z.infer<typeof graph>
export const adForms=z.array(z.object({id:z.uuid(),name:z.string()}))
export type AdForm=z.infer<typeof adForms>[number]
export const workflows=z.array(z.object({id:z.uuid(),name:z.string(),draft:graph,enabled:z.boolean(),published:z.number(),version:z.number(),mine:z.boolean(),changed:z.boolean(),counts:z.record(z.string(),z.number()),
 recent:z.array(z.object({id:z.uuid(),state:z.string(),reason:z.string().nullable(),started_at:z.string(),lead_name:z.string().nullable(),log:z.array(z.string())}))}))
// Monday is 1, as in the database.
export const weekdays=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'] as const
export const hourName=(h:number)=>`${h%12||12} ${h<12?'am':'pm'}`
export type Workflow=z.infer<typeof workflows>[number]
export const trial=z.object({end:z.string(),trace:z.array(z.object({step:z.number(),type:z.string(),text:z.string().nullable()}))})
export const stepNames:Record<Step['type'],string>={message:'Send message',template:'Send template',ask:'Ask a question',condition:'Check',wait:'Wait',tag:'Add tag',stage:'Move stage',task:'Add follow-up',assign:'Give to agent',booking:'Appointment by the customer',handoff:'Hand to a person'}
export const endings:Record<string,string>={ready:'Starting',waiting:'Waiting',asking:'Waiting for an answer',done:'Finished',handed_off:'Handed to a person',stopped:'Stopped'}
export const reasons:Record<string,string>={human_replied:'A person replied',turned_off:'The automation was turned off',opted_out:'Customer opted out',reply_not_allowed:'Reply window closed or customer opted out',limit:'Daily limit reached',no_answer:'No answer',answer_not_understood:'Answer not understood',no_times:'No free time to offer',access_changed:'The author lost access',workspace_closed:'Workspace was closed',workspace_restricted:'Sending was paused for this workspace',
 no_lead:'Not linked to a lead',no_phone:'No phone number',no_consent:'No marketing permission recorded',template_unavailable:'Template is no longer approved',template_changed:'Template changed after publishing',
 missing_data:'Missing information for the message',same_phone:'Already sent to this phone number today',too_long:'Message too long with this lead’s details',number_off:'No WhatsApp number is turned on',chat_busy:'Another automation is active in this chat',bought:'The customer bought',cart_emptied:'The cart was emptied',order_cancelled:'The order was cancelled',order_returned:'The order was returned',return_changed:'The return moved on',coupon_over:'The coupon ended or does not fit this cart',visit_changed:'The visit was changed',payment_changed:'The payment was made or changed',entry_changed:'The entry was moved or changed',application_changed:'The application moved on or changed',came_back:'The customer came back, or returned the goods',membership_changed:'The membership was renewed or changed',booking_changed:'The booking was changed or cancelled',stock_gone:'The product is not in stock any more'}
export const fresh=(type:Step['type'],id:string):Step=>type==='message'?{id,type,text:''}:type==='template'?{id,type,template:'',mapping:{}}:type==='ask'?{id,type,text:'',options:[{label:'',go:'next'},{label:'',go:'next'}]}:
 type==='condition'?{id,type,test:'hours',value:'9-18',yes:'next',no:'end'}:type==='wait'?{id,type,minutes:60}:type==='tag'?{id,type,tag:''}:type==='stage'?{id,type,stage:''}:type==='task'?{id,type,title:'',days:1}:type==='assign'?{id,type,agent:'least',free:true}:type==='booking'?{id,type,lang:'en'}:{id,type}
// IDs are kept when steps move, so jumps keep pointing at the same step.
export const stepId=(steps:Step[])=>{let n=steps.length+1;while(steps.some(s=>s.id==='s'+n))n++;return 's'+n}
const targets=(s:Step)=>s.type==='ask'?s.options.map(o=>o.go):s.type==='condition'?[s.yes,s.no]:s.type==='handoff'?[]:[s.go??'next']
// Which words a message can use. Of the timed starts only this one speaks of a booking.
export const startOf=(t:Graph['trigger']):string=>t.type==='later'&&(t.status==='before'||t.status==='stock')?t.status:t.type
export function problems(g:Graph,approved:Template[]=[]){
 const found:string[]=[],seen=reached(g.steps)
 if(!g.steps.length)found.push('Add at least one step.')
 if(g.trigger.type==='stage'&&!g.trigger.stage)found.push('Choose the stage that starts this.')
 if(g.trigger.type==='tag'&&!g.trigger.tag?.trim())found.push('Write the tag that starts this.')
 if(g.trigger.type==='own'&&!g.trigger.section)found.push('Choose the section that starts this.')
 if(g.trigger.type==='later'){
   const {status,wait=-1,field}=g.trigger,early=status==='date'||status==='before'
   if(status==='date'&&!field)found.push('Choose the date that starts this.')
   if(status!=='stock'&&!(wait>=(early?0:1)&&wait<=(early?60:730)))found.push(early?'Write a number of days from 0 to 60.':'Write a number of days from 1 to 730.')
 }
 if(g.trigger.type==='schedule'&&!g.trigger.days?.length)found.push('Choose at least one day.')
 g.steps.forEach((s,i)=>{
   const say=(text:string)=>found.push(`Step ${i+1}: ${text}`)
   if((s.type==='message'||s.type==='ask')&&!s.text.trim())say('write the message.')
   if((s.type==='message'||s.type==='ask')&&/\{\{|\}\}/.test(s.text.replace(/\{\{name\}\}/g,'')))say('only {{name}} can be used in braces.')
   if(s.type==='template'){
     const t=approved.find(x=>x.id===s.template)
     if(!t)say('choose an approved template.')
     else if(t.variables.some(v=>{const r=s.mapping[v];return !r||r.from==='text'&&!r.text.trim()||r.from==='order'&&!orderParts[startOf(g.trigger)]?.some(p=>p[0]===r.part)&&!(g.trigger.type==='cart'&&/^coupon:[0-9a-f-]{36}$/.test(r.part))&&!(g.trigger.type==='own'&&/^[0-9a-f-]{36}$/.test(r.part))}))say('choose what fills each part of the template.')
   }
   if(s.type==='ask'){
     const labels=s.options.map(o=>o.label.trim().toLowerCase())
     if(!labels.length||labels.some(l=>!l)||new Set(labels).size<labels.length)say('give every answer a different name.')
   }
   if(s.type==='condition'&&(s.test==='field'?!s.field:!s.value.trim()||s.test==='hours'&&!/^([01]?\d|2[0-3])-([01]?\d|2[0-4])$/.test(s.value)))say('complete the check.')
   if(s.type==='assign'&&!s.agent)say('choose an agent.')
   if(s.type==='wait'&&!(s.minutes>=1&&s.minutes<=43200))say('choose how long to wait.')
   if(s.type==='tag'&&!s.tag.trim())say('write the tag.')
   if(s.type==='stage'&&!s.stage)say('choose a stage.')
   if(s.type==='task'&&!s.title.trim())say('write the follow-up.')
   if(targets(s).some(t=>t!=='next'&&t!=='end'&&g.steps.findIndex(x=>x.id===t)<=i))say(seen.has(s.id)?'jumps can only go to a later step.':'connect this step to the others, or remove it.')
 })
 return found
}
export const recipes:Record<string,{name:string,graph:Graph}>={
 'Welcome menu':{name:'Welcome menu',graph:{trigger:{type:'inbound',keyword:''},steps:[
   {id:'s1',type:'ask',text:'Hello {{name}}, thank you for your message. What do you need?',options:[{label:'Fees',go:'next'},{label:'Book a visit',go:'s4'},{label:'Talk to a person',go:'s6'}]},
   {id:'s2',type:'message',text:'Our team will share the fee details with you shortly.'},{id:'s3',type:'task',title:'Share fee details',days:0,go:'s6'},
   {id:'s4',type:'tag',tag:'visit'},{id:'s5',type:'message',text:'Please tell us a day that suits you and we will confirm.'},{id:'s6',type:'handoff'}]}},
 'Property enquiry menu':{name:'Property menu',graph:{trigger:{type:'inbound',keyword:''},steps:[
   {id:'s1',type:'ask',text:'Hello {{name}}, thank you for your message. What do you need?',options:[{label:'Price list',go:'next'},{label:'Book a site visit',go:'s4'},{label:'Talk to a person',go:'s6'}]},
   {id:'s2',type:'message',text:'Our team will share the price list and brochure with you shortly.'},{id:'s3',type:'task',title:'Share price list and brochure',days:0,go:'s6'},
   {id:'s4',type:'tag',tag:'visit'},{id:'s5',type:'message',text:'Please tell us a day that suits you and we will confirm.'},{id:'s6',type:'handoff'}]}},
 'Shop menu':{name:'Shop menu',graph:{trigger:{type:'inbound',keyword:''},steps:[
   {id:'s1',type:'ask',text:'Hello {{name}}, thank you for your message. What do you need?',options:[{label:'See products',go:'next'},{label:'Help with my order',go:'s4'},{label:'Talk to a person',go:'s6'}]},
   {id:'s2',type:'message',text:'Our team will send you our products shortly.'},{id:'s3',type:'task',title:'Send products',days:0,go:'s6'},
   {id:'s4',type:'tag',tag:'order help'},{id:'s5',type:'message',text:'Please send us your order number and we will check it.'},{id:'s6',type:'handoff'}]}},
 'Clinic menu':{name:'Clinic menu',graph:{trigger:{type:'inbound',keyword:''},steps:[
   {id:'s1',type:'ask',text:'Hello {{name}}, thank you for your message. What do you need?',options:[{label:'Timings and fees',go:'next'},{label:'Book an appointment',go:'s4'},{label:'Talk to a person',go:'s6'}]},
   {id:'s2',type:'message',text:'Our team will share the timings and fees with you shortly.'},{id:'s3',type:'task',title:'Share timings and fees',days:0,go:'s6'},
   {id:'s4',type:'tag',tag:'appointment'},{id:'s5',type:'booking',lang:'en',go:'end'},{id:'s6',type:'handoff'}]}},
 'Simple welcome menu':{name:'Welcome',graph:{trigger:{type:'inbound',keyword:''},steps:[{id:'s1',type:'message',text:'Hello {{name}}, thank you for your message. Our team will reply to you soon.'},{id:'s2',type:'handoff'}]}},
 'After hours':{name:'After hours reply',graph:{trigger:{type:'inbound',keyword:''},steps:[
   {id:'s1',type:'condition',test:'hours',value:'9-18',yes:'end',no:'next'},{id:'s2',type:'message',text:'Hello {{name}}, our office is closed now. We will reply after 9 am.'},{id:'s3',type:'handoff'}]}},
 'Follow up after 2 days':{name:'Two day follow-up',graph:{trigger:{type:'created'},steps:[{id:'s1',type:'wait',minutes:2880},{id:'s2',type:'task',title:'Check in with this lead',days:0}]}},
 'Every Monday':{name:'Monday check-in',graph:{trigger:{type:'schedule',days:[1],hour:10,tag:'weekly'},steps:[{id:'s1',type:'task',title:'Check in with this lead',days:0}]}}}
// Examples that need an approved template first, so they stay drafts until the owner chose one.
export const shopRecipes:typeof recipes={
 'Remind about a left cart':{name:'Cart reminder',graph:{trigger:{type:'cart'},steps:[{id:'s1',type:'template',template:'',mapping:{}},{id:'s2',type:'wait',minutes:1440},{id:'s3',type:'task',title:'Ask about the cart',days:0}]}},
 'Order updates':{name:'Order updates',graph:{trigger:{type:'order'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Confirm each order':{name:'Order confirmation',graph:{trigger:{type:'order',status:'confirmed'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Send the tracking link':{name:'Order shipped',graph:{trigger:{type:'order',status:'shipped'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Ask after delivery':{name:'Order delivered',graph:{trigger:{type:'order',status:'delivered'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Tell about an approved return':{name:'Return approved',graph:{trigger:{type:'order',status:'return_approved'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Tell the refund date':{name:'Refund date',graph:{trigger:{type:'order',status:'return_received'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Tell when the refund is sent':{name:'Refund sent',graph:{trigger:{type:'order',status:'return_refunded'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
// The section is filled in when it is opened.
export const ownRecipes:typeof recipes={'Tell the customer about a new step':{name:'Step update',graph:{trigger:{type:'own'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
export const laterStarts=[['before','Before a booking'],['after','After a purchase or visit'],['quiet','They have not come back'],['date','Every year on a date'],['stock','Back in stock']] as const
export const laterRecipes:typeof recipes={
 'Booking reminder':{name:'Booking reminder',graph:{trigger:{type:'later',status:'before',wait:1},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Back in stock':{name:'Back in stock',graph:{trigger:{type:'later',status:'stock',wait:0},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Ask for a review':{name:'Review request',graph:{trigger:{type:'later',status:'after',wait:3},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Buy again':{name:'Buy again',graph:{trigger:{type:'later',status:'quiet',wait:30},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'We miss you':{name:'We miss you',graph:{trigger:{type:'later',status:'quiet',wait:60},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Birthday or yearly date':{name:'Yearly date',graph:{trigger:{type:'later',status:'date',wait:0},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
export const membershipRecipes:typeof recipes={
 'Remind before a policy ends':{name:'Policy reminder',graph:{trigger:{type:'membership',status:'month'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Remind before a membership ends':{name:'Membership reminder',graph:{trigger:{type:'membership',status:'soon'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
export const applicationRecipes:typeof recipes={
 'Remind about missing papers':{name:'Missing papers',graph:{trigger:{type:'application',status:'papers'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Tell the student about the seat':{name:'Seat given',graph:{trigger:{type:'application',status:'offered'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
export const paymentRecipes:typeof recipes={
 'Payment due soon':{name:'Payment due soon',graph:{trigger:{type:'payment',status:'soon'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Payment due today':{name:'Payment due today',graph:{trigger:{type:'payment',status:'today'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Payment is late':{name:'Payment is late',graph:{trigger:{type:'payment',status:'overdue'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Thank you for paying':{name:'Thank you for paying',graph:{trigger:{type:'payment',status:'received'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
export const callRecipes:typeof recipes={
 'Call reminder':{name:'Call reminder',graph:{trigger:{type:'visit',status:'soon',meeting:'call'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
export const appointmentRecipes:typeof recipes={
 'Book in the chat':{name:'Book in the chat',graph:{trigger:{type:'inbound',keyword:'appointment'},steps:[{id:'s1',type:'booking',lang:'en'}]}},
 'Confirm each appointment':{name:'Confirm each appointment',graph:{trigger:{type:'visit',status:'booked',meeting:'appointment'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Remind before an appointment':{name:'Remind before an appointment',graph:{trigger:{type:'visit',status:'soon',meeting:'appointment'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Remind about a follow-up visit':{name:'Remind about a follow-up visit',graph:{trigger:{type:'visit',status:'back',meeting:'appointment'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
export const visitRecipes:typeof recipes={
 'Visit reminder':{name:'Visit reminder',graph:{trigger:{type:'visit',status:'soon'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}},
 'Visit confirmed':{name:'Visit confirmed',graph:{trigger:{type:'visit',status:'booked'},steps:[{id:'s1',type:'template',template:'',mapping:{}}]}}}
