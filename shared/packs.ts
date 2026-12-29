import type {IconName} from './icons'

// What each kind of business starts with. Only starting points: a workspace gets its own copy and the owner changes it freely.
export type Outcome='open'|'won'|'lost'
export type SectionKey='properties'|'courses'|'applications'|'people'|'services'|'packages'|'rooms'|'bookings'|'vehicles'|'drives'|'tables'|'filings'|'dealers'|'visits'|'memberships'|'quotes'|'jobs'|'payments'|'offers'|'products'|'orders'|'ads'|'assistant'
// page: its place in the menu. extra: only some businesses need it, so it is added with +.
export const sections:Record<SectionKey,{page:string,extra:boolean,needs?:SectionKey}>={properties:{page:'Properties',extra:true},courses:{page:'Courses',extra:true},applications:{page:'Applications',extra:true,needs:'courses'},people:{page:'Staff and timings',extra:true},services:{page:'Services',extra:true},packages:{page:'Packages',extra:true},rooms:{page:'Rooms',extra:true},bookings:{page:'Bookings',extra:true},vehicles:{page:'Vehicles',extra:true},drives:{page:'Drives and service',extra:true},tables:{page:'Table bookings',extra:true},visits:{page:'Site visits',extra:true},filings:{page:'Company applications',extra:true},dealers:{page:'Dealers',extra:true},memberships:{page:'Memberships',extra:true},quotes:{page:'Quotes',extra:true},jobs:{page:'Jobs',extra:true},payments:{page:'Payments',extra:true},offers:{page:'Offers',extra:true},products:{page:'Products',extra:true},orders:{page:'Orders',extra:true,needs:'products'},ads:{page:'Meta ads',extra:false},assistant:{page:'AI assistant',extra:false}}
// Education plans calls and campus visits in the same calendar. Everywhere else the page keeps its own name.
export const pageName=(page:string,category?:string|null)=>page==='Site visits'&&category==='education'?'Calls and visits':page==='Site visits'&&(category==='clinic'||category==='salon')?'Appointments':page==='Staff and timings'&&category==='clinic'?'Doctors':category==='food'&&page==='Products'?'Menu':category==='food'&&page==='Orders'?'Food orders':category==='finance'&&page==='Memberships'?'Policies and renewals':page
export const keyOf=(page:string)=>(Object.keys(sections) as SectionKey[]).find(k=>sections[k].page===page)
export type NewField={label:string,kind:'text'|'number'|'date'|'select',options?:string[]}
export type Pack={id:string,name:string,icon:IconName,types:string[],stages:[string,Outcome][],fields:NewField[],
 // Finished sections it starts with, and those it will get when they are built. A coming section is never shown as if it worked.
 starts:SectionKey[],coming:string[],templates:string[],recipes:string[]}
const usual={starts:[] as SectionKey[],templates:['Appointment reminder'],recipes:[] as string[]}
const text=(label:string):NewField=>({label,kind:'text'}),day=(label:string):NewField=>({label,kind:'date'}),pick=(label:string,...options:string[]):NewField=>({label,kind:'select',options}),number=(label:string):NewField=>({label,kind:'number'})
export const packs:Pack[]=[
 {id:'realestate',name:'Real estate',icon:'home',types:['Builder','Broker or agency','Rentals and PG','Plots','Commercial property','Interior and construction'],
  stages:[['Inquiry','open'],['Qualified','open'],['Visit planned','open'],['Visited','open'],['Negotiation','open'],['Booked','won'],['Lost','lost']],
  fields:[number('Budget (₹)'),pick('Looking for','1 BHK','2 BHK','3 BHK','4 BHK or more','Plot','Shop or office'),text('Preferred area'),pick('Buying for','Own use','Investment')],
  starts:['properties','visits','payments','offers'],coming:[],templates:['Site visit invite','Site visit reminder','Payment reminder','Payment overdue','Payment received','Brochure follow-up'],recipes:['Property enquiry menu']},
 {id:'education',name:'Education',icon:'note',types:['Coaching','College','School','Study abroad','Online courses','Skill training'],
  stages:[['Inquiry','open'],['Counselling','open'],['Application','open'],['Registered','open'],['Admitted','won'],['Lost','lost']],
  fields:[text('Course'),pick('Intake','January','April','July','October'),text('Parent name'),number('Last marks (%)')],
  starts:['courses','applications','visits','payments'],coming:[],templates:['Payment reminder','Admissions open','Missing papers','Seat given','Counselling reminder'],recipes:['Welcome menu']},
 {id:'d2c',name:'D2C, boutique and retail',icon:'bag',types:['Online brand','Boutique','Jewellery','Beauty','Electronics','Home decor','Grocery'],
  stages:[['Inquiry','open'],['Interested','open'],['Ordered','won'],['Lost','lost']],
  fields:[text('Size'),text('City'),day('Birthday')],
  starts:['offers','products','orders'],coming:['Reviews','Loyalty points'],templates:['Order confirmed','Order shipped','Order delivered','Cart reminder with a coupon','Cart reminder','Order update','Coupon offer'],recipes:['Shop menu','Confirm each order','Send the tracking link','Ask after delivery','Remind about a left cart','Order updates']},
 {id:'clinic',name:'Doctors and clinics',icon:'person',types:['Single doctor','Clinic','Dental','Skin and hair','Eye care','Physiotherapy','Diagnostic lab','Vet'],
  stages:[['Enquiry','open'],['Appointment requested','open'],['Appointment booked','open'],['Visited','won'],['Cancelled','lost']],
  fields:[text('Doctor'),text('Service'),pick('Visit type','First visit','Follow-up visit')],
  starts:['people','services','visits','payments'],coming:[],templates:['Appointment confirmed','Your appointment is near','Follow-up visit reminder'],recipes:['Clinic menu']},
 {id:'salon',name:'Salon, spa and fitness',icon:'spark',types:['Salon','Spa','Gym','Yoga','Tattoo studio','Make-up artist'],
  stages:[['Enquiry','open'],['Trial or first visit','open'],['Member','won'],['Lost','lost']],fields:[text('Service'),text('Preferred staff'),day('Birthday')],
  ...usual,starts:['people','services','visits','memberships','payments'],coming:[],templates:['Appointment confirmed','Your appointment is near','Membership ends soon']},
 {id:'travel',name:'Travel and hotels',icon:'send',types:['Tour operator','Hotel or homestay','Visa help','Taxi and rentals'],
  stages:[['Enquiry','open'],['Quote sent','open'],['Changes','open'],['Booked','won'],['Lost','lost']],fields:[text('Destination'),day('Travel date'),number('Travellers'),number('Budget (₹)')],
  ...usual,starts:['packages','rooms','quotes','bookings','payments'],coming:[],templates:['Quote follow-up']},
 {id:'food',name:'Restaurant and food',icon:'clock',types:['Restaurant','Cloud kitchen','Bakery','Caterer','Tiffin service'],
  stages:[['Enquiry','open'],['Ordered','open'],['Regular','won'],['Lost','lost']],fields:[pick('Food choice','Veg','Non-veg','Jain'),text('Delivery area'),day('Birthday')],
  ...usual,starts:['tables','payments','products','orders'],coming:[],templates:['Coupon offer','Order update']},
 {id:'auto',name:'Automobile',icon:'key',types:['Car dealer','Bike dealer','Used vehicles','Service centre','Vehicle rentals','Spare parts'],
  stages:[['Enquiry','open'],['Test drive','open'],['Quote sent','open'],['Booked','open'],['Delivered','won'],['Lost','lost']],fields:[text('Model'),number('Budget (₹)'),text('Old vehicle')],
  ...usual,starts:['vehicles','drives','quotes','payments'],coming:[],templates:['Appointment reminder','Quote follow-up']},
 {id:'finance',name:'Insurance, loans and finance',icon:'lock',types:['Insurance agent','Loan agent','Accountant or tax adviser','Investment distributor'],
  stages:[['Enquiry','open'],['Need understood','open'],['Documents pending','open'],['Submitted','open'],['Sanctioned','won'],['Lost','lost']],fields:[pick('Interested in','Insurance','Loan','Tax and accounts','Investment'),day('Renewal date')],
  ...usual,starts:['filings','memberships','payments'],coming:[],templates:['Document reminder','Policy ends soon']},
 {id:'services',name:'Home and professional services',icon:'fields',types:['Repair','Cleaning','Pest control','Interior work','Legal','Agency','Freelancer','Photographer'],
  stages:[['Enquiry','open'],['Site check','open'],['Quote sent','open'],['Work started','open'],['Complete','won'],['Lost','lost']],fields:[text('Service'),text('Area'),day('Preferred date')],
  ...usual,starts:['services','quotes','jobs','payments'],coming:[],templates:['Appointment reminder','Quote follow-up']},
 {id:'events',name:'Events and weddings',icon:'picture',types:['Event planner','Venue','Decorator','Wedding caterer','Wedding photographer','Ticketed events'],
  stages:[['Enquiry','open'],['Meeting','open'],['Quote sent','open'],['Date held','open'],['Booked','won'],['Lost','lost']],fields:[day('Event date'),pick('Type of event','Wedding','Birthday','Corporate','Other event'),number('Guests'),number('Budget (₹)')],
  ...usual,starts:['packages','quotes','bookings','payments'],coming:[],templates:['Quote follow-up']},
 {id:'wholesale',name:'Wholesale and manufacturing',icon:'transfer',types:['Distributor','Wholesaler','Manufacturer','Exporter'],
  stages:[['Enquiry','open'],['Sample','open'],['Quote sent','open'],['Negotiation','open'],['Ordered','won'],['Lost','lost']],fields:[text('Company'),text('City'),number('Monthly quantity')],
  ...usual,starts:['dealers','quotes','payments','products','orders'],coming:[],templates:['Order update','Quote follow-up'],recipes:['Order updates']},
 {id:'general',name:'Start blank',icon:'add',types:[],stages:[['New','open'],['Qualified','open'],['Won','won'],['Lost','lost']],fields:[],...usual,coming:[]}]
export const packOf=(id:string|null|undefined)=>packs.find(p=>p.id===id)
// Useful to every business, shown beside its own examples.
export const anyRecipes=['Simple welcome menu','After hours','Follow up after 2 days','Every Monday']
