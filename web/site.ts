// Settings of a build for a real server. Without VITE_SUPABASE_URL the build talks to this computer only.
export type Site={url:string,key:string,name:string,business:string,contact:string,address:string,reviewed:string}
const need=(value:string|undefined,name:string)=>{if(!value?.trim())throw Error(name+' is missing');return value.trim()}
// A key that opens everything must never end up in a web page.
export function publicKey(key:string){
 if(/^sb_publishable_\w+/.test(key))return key
 let role=''
 try{role=String(JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role)}catch{/* Reported below */}
 if(role!=='anon')throw Error('VITE_SUPABASE_PUBLISHABLE_KEY must be the publishable key, never a secret one')
 return key
}
export function site(env:Record<string,string|undefined>):Site|null{
 if(!env.VITE_SUPABASE_URL)return null
 let url:URL
 try{url=new URL(env.VITE_SUPABASE_URL)}catch{throw Error('VITE_SUPABASE_URL is not valid')}
 if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('VITE_SUPABASE_URL must look like https://name.example.com')
 const name=need(env.VITE_APP_NAME,'VITE_APP_NAME'),contact=need(env.VITE_CONTACT_EMAIL,'VITE_CONTACT_EMAIL')
 if(/whats\s*app|\bmeta\b/i.test(name))throw Error('VITE_APP_NAME must be your own name. WhatsApp and Meta are trademarks.')
 if(!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(contact))throw Error('VITE_CONTACT_EMAIL is not valid')
 const reviewed=env.VITE_LEGAL_REVIEWED_ON?.trim()??''
 if(reviewed&&!/^\d{4}-\d\d-\d\d$/.test(reviewed))throw Error('VITE_LEGAL_REVIEWED_ON must be a date such as 2027-01-31')
 return {url:url.origin,key:publicKey(need(env.VITE_SUPABASE_PUBLISHABLE_KEY,'VITE_SUPABASE_PUBLISHABLE_KEY')),name,contact,business:need(env.VITE_BUSINESS_NAME,'VITE_BUSINESS_NAME'),address:env.VITE_BUSINESS_ADDRESS?.trim()??'',reviewed}
}
// The same checks for a store build of the phone app. Expo asks for them before it builds (app.config.js).
export function app(env:Record<string,string|undefined>){
 if(env.EXPO_PUBLIC_PHONE_TEST==='1'||!env.EXPO_PUBLIC_SUPABASE_URL&&!env.EXPO_PUBLIC_APP_NAME&&!env.EXPO_PUBLIC_SITE_URL)return
 site({VITE_SUPABASE_URL:need(env.EXPO_PUBLIC_SUPABASE_URL,'EXPO_PUBLIC_SUPABASE_URL'),VITE_SUPABASE_PUBLISHABLE_KEY:env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  VITE_APP_NAME:env.EXPO_PUBLIC_APP_NAME,VITE_CONTACT_EMAIL:'not-used@example.com',VITE_BUSINESS_NAME:'not used'})
 if(!/^https:\/\/[^\s/]+\/?$/.test(env.EXPO_PUBLIC_SITE_URL??''))throw Error('EXPO_PUBLIC_SITE_URL must look like https://app.example.com')
}
export const safe=(text:string)=>text.replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`)
// The page may only talk to the chosen server.
export function lockTo(html:string,s:Site){
 const next=html.replace(/connect-src [^;]*;/,`connect-src 'self' ${s.url} ${s.url.replace(/^https/,'wss')};`).replace(/<title>[^<]*<\/title>/,`<title>${safe(s.name)}</title>`)
 if(next.includes('127.0.0.1')||!next.includes(`connect-src 'self' ${s.url} `))throw Error('The page still names a local server')
 return next
}
