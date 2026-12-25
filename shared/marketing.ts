import {z} from 'zod'
export const button=z.union([z.object({type:z.literal('reply'),text:z.string()}),z.object({type:z.literal('link'),text:z.string(),url:z.string()})])
export type Button=z.infer<typeof button>
export const header=z.union([z.object({type:z.literal('none')}),z.object({type:z.literal('text'),text:z.string()}),z.object({type:z.literal('image'),image:z.string()})])
export type Header=z.infer<typeof header>
export const picture=z.object({type:z.enum(['image/jpeg','image/png']),data:z.string()}).nullable()
export const goodLink=(url:string)=>/^https:\/\/[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(\/[^\s{}<>"]*)?$/.test(url)
export const templates=z.array(z.object({id:z.uuid(),name:z.string(),language:z.string(),category:z.enum(['marketing','utility']),body:z.string(),samples:z.record(z.string(),z.string()),buttons:z.array(button).default([]),header:header.default({type:'none'}),footer:z.string().default(''),state:z.enum(['draft','pending','approved','rejected']),reason:z.string().nullable(),version:z.number(),variables:z.array(z.string())}))
export type Template=z.infer<typeof templates>[number]
export const rule=z.union([z.object({from:z.literal('name')}),z.object({from:z.literal('text'),text:z.string()}),z.object({from:z.literal('field'),field:z.uuid()}),z.object({from:z.literal('order'),part:z.string()})])
export type Rule=z.infer<typeof rule>
// What an automation knows when it starts with an order or a cart.
export const orderParts:Record<string,[string,string][]>={order:[['number','Order number'],['items','Order items'],['total','Order total'],['state','Order status'],['tracking','Tracking link']],cart:[['items','Cart items'],['total','Cart total'],['link','Cart link']]}
const tally=z.record(z.string(),z.number())
export const campaigns=z.array(z.object({id:z.uuid(),name:z.string(),state:z.enum(['draft','scheduled','running','paused','completed','cancelled']),version:z.number(),scheduled_at:z.string().nullable(),template_id:z.uuid(),template_name:z.string(),stage_id:z.uuid().nullable(),tag:z.string().nullable(),field_id:z.uuid().nullish(),field_value:z.string().nullish(),mapping:z.record(z.string(),rule),mine:z.boolean(),counts:tally,reach:z.object({delivered:z.number(),read:z.number(),failed:z.number()}).default({delivered:0,read:0,failed:0}),skipped:tally}))
export type Campaign=z.infer<typeof campaigns>[number]
export const preview=z.object({version:z.number(),ready:z.number(),units:z.number(),excluded:tally,examples:z.array(z.object({name:z.string(),body:z.string()})),digest:z.string()})
export type Preview=z.infer<typeof preview>
export const languages:[string,string][]=[['en','English'],['hi','Hindi'],['mr','Marathi'],['ta','Tamil'],['te','Telugu'],['bn','Bengali'],['gu','Gujarati'],['kn','Kannada'],['ml','Malayalam'],['pa','Punjabi']]
export const placeholders=(body:string)=>[...new Set([...body.matchAll(/\{\{([a-z_]{1,30})\}\}/g)].map(m=>m[1]))]
export const badBraces=(body:string)=>/\{\{|\}\}/.test(body.replace(/\{\{[a-z_]{1,30}\}\}/g,''))
export const words=(name:string)=>name.replace(/_/g,' ')
export const whyNot:Record<string,string>={opted_out:'Customer opted out',no_phone:'No phone number',no_consent:'No marketing permission recorded',missing_data:'Missing information for the message',same_phone:'Same phone number as another lead',phone_changed:'Phone number changed after confirmation',access_changed:'The campaign owner lost access to the lead',template_unavailable:'Template is no longer approved'}
// Original starting drafts. They still need review like any other template.
export const starters:Record<string,{name:string,category:'marketing'|'utility',body:string,samples:Record<string,string>,buttons:Button[]}>={
 'Admissions open':{name:'admissions_open',category:'marketing',body:'Hello {{name}}, admissions for {{course}} are open. Reply to this message to talk to a counsellor. Send STOP to opt out.',samples:{name:'Mira',course:'BBA'},buttons:[{type:'reply',text:'Talk to a counsellor'},{type:'reply',text:'STOP'}]},
 'Site visit invite':{name:'site_visit_invite',category:'marketing',body:'Hello {{name}}, would you like to visit {{project}} this weekend? Reply with a time that suits you. Send STOP to opt out.',samples:{name:'Arjun',project:'Green Park'},buttons:[{type:'reply',text:'Book a visit'},{type:'reply',text:'STOP'}]},
 'Appointment reminder':{name:'appointment_reminder',category:'utility',body:'Hello {{name}}, this is a reminder of your appointment on {{date}}. Reply if you need to change it.',samples:{name:'Sana',date:'5 January, 11 am'},buttons:[{type:'reply',text:'Confirm'},{type:'reply',text:'Change time'}]},
 'Site visit reminder':{name:'site_visit_reminder',category:'utility',body:'Hello {{name}}, your visit to {{project}} is on {{date}}. Reply if you need directions or another time.',samples:{name:'Arjun',project:'Green Park',date:'Sunday, 11 am'},buttons:[{type:'reply',text:'Confirm'},{type:'reply',text:'Change time'}]},
 'Brochure follow-up':{name:'brochure_follow_up',category:'marketing',body:'Hello {{name}}, did you get a chance to see the {{project}} brochure? We can show you the flats that fit your budget. Send STOP to opt out.',samples:{name:'Arjun',project:'Green Park'},buttons:[{type:'reply',text:'Show me flats'},{type:'reply',text:'STOP'}]},
 'Document reminder':{name:'document_reminder',category:'utility',body:'Hello {{name}}, we still need {{document}} for your application. Please bring it by {{date}}.',samples:{name:'Mira',document:'your marksheet',date:'5 January'},buttons:[{type:'reply',text:'I have a question'}]},
 'Counselling reminder':{name:'counselling_reminder',category:'utility',body:'Hello {{name}}, your counselling call is on {{date}}. Reply if you need another time.',samples:{name:'Mira',date:'5 January, 4 pm'},buttons:[{type:'reply',text:'Confirm'},{type:'reply',text:'Change time'}]},
 'Coupon offer':{name:'coupon_offer',category:'marketing',body:'Hello {{name}}, use code {{code}} to get {{offer}} until {{date}}. Send STOP to opt out.',samples:{name:'Mira',code:'NEW10',offer:'10% off',date:'31 January'},buttons:[{type:'reply',text:'I have a question'},{type:'reply',text:'STOP'}]},
 'Follow-up visit reminder':{name:'follow_up_visit',category:'utility',body:'Hello {{name}}, your follow-up visit with {{doctor}} is due on {{date}}. Reply to choose a time.',samples:{name:'Sana',doctor:'Dr. Rao',date:'5 January'},buttons:[{type:'reply',text:'Choose a time'}]},
 'Quote follow-up':{name:'quote_follow_up',category:'utility',body:'Hello {{name}}, we sent you the quote you asked for on {{date}}. Would you like any change in it?',samples:{name:'Arjun',date:'5 January'},buttons:[{type:'reply',text:'Looks good'},{type:'reply',text:'I want a change'}]},
 'Cart reminder':{name:'cart_reminder',category:'marketing',body:'Hello {{name}}, you left {{items}} in your cart. The total is {{total}}. You can finish here: {{link}} Send STOP to opt out.',samples:{name:'Mira',items:'Hoodie',total:'₹999',link:'https://example.com/cart'},buttons:[{type:'reply',text:'I have a question'},{type:'reply',text:'STOP'}]},
 'Order update':{name:'order_update',category:'utility',body:'Hello {{name}}, your order {{number}} is now {{state}}. It has {{items}}. The total is {{total}}.',samples:{name:'Mira',number:'1001',state:'shipped',items:'Hoodie',total:'₹999'},buttons:[{type:'reply',text:'Talk to a person'}]}}
