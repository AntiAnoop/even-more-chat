import type {Start} from './own.ts'
// Ready-made sections for each business. One tap makes a copy that the owner can change. They keep notes and states, never documents or ID numbers.
const who='Phone number',when='Date',amount='Amount',extra='Details'
export const ready:Record<string,Start[]>={
 realestate:[
  {name:'Home loan help',icon:'tasks',fields:[['Bank','text'],['Loan amount','money'],['Papers still missing','text']],steps:['Papers awaited','With the bank','Loan approved','Loan paid out']},
  {name:'Agreement and registration',icon:'note',fields:[['Agreement date','date'],['Registration date','date'],[extra,'text']],steps:['Draft ready','Agreement signed','Registration done']},
  {name:'Buyer papers',icon:'picture',fields:[['Which paper?','text'],['Needed by','date']],steps:['Asked for','Seen and checked']},
  {name:'Handover and snags',icon:'home',fields:[['Flat','text'],['What must be fixed?','text'],['Handover date','date']],steps:['Inspection','Fixing','Keys given']},
  {name:'Complaints after handover',icon:'note',fields:[['Flat','text'],['What happened?','text'],['Who looks into it?','text']],steps:['Reported','Being fixed','Solved']},
  {name:'Brokers and commission',icon:'person',private:true,fields:[['Buyer they brought','text'],['Commission','money'],['Registered on','date']],steps:['Buyer registered','Commission due','Commission paid']},
  {name:'Pick-up for visits',icon:'clock',fields:[['Pick-up place','text'],['Driver','text'],[when,'date'],['Time','text']],steps:['Asked for','Car arranged','Trip done']},
  {name:'Owners and landlords',icon:'person',fields:[['Property','text'],['Rent or sale','select',['Rent','Sale']],['Expected price','money'],['Available from','date']],steps:[]}],
 education:[
  {name:'Visa steps',icon:'send',fields:[['Country','text'],['Course start','date'],['Papers still missing','text']],steps:['Papers awaited','Form filled','Interview','Visa approved']},
  {name:'Scholarships',icon:'tag',fields:[['Reason','text'],['Percent asked','number'],['Percent given','number']],steps:['Asked for','Being checked','Decided']},
  {name:'Entrance tests',icon:'clock',fields:[['Test','text'],[when,'date'],['Hall ticket sent','checkbox'],['Marks','number']],steps:['Registration done','Test given','Result told']},
  {name:'Certificates',icon:'note',fields:[['Which paper?','text'],['Needed by','date']],steps:['Asked for','Being made','Ready to collect','Collected']},
  {name:'Agents and referrals',icon:'person',private:true,fields:[['Student they brought','text'],['Commission','money']],steps:['Student registered','Commission due','Commission paid']},
  {name:'Hostel and transport',icon:'home',fields:[['Room or route','text'],['Fee','money'],['From','date']],steps:['Asked for','Place given','Left']}],
 d2c:[
  {name:'Measurements',icon:'person',fields:[['Chest (inches)','number'],['Waist (inches)','number'],['Hip (inches)','number'],['Length (inches)','number'],[extra,'text']],steps:[]},
  {name:'Stitching',icon:'tasks',fields:[['Design','text'],['Trial on','date'],['Ready by','date'],['Charge','money']],steps:['Measured','Cutting','Being stitched','Ready for trial','Handed over']},
  {name:'Custom designs',icon:'picture',fields:[['What do they want?','text'],['Link to a picture','link'],['Price told','money'],['Needed by','date']],steps:['Asked for','Price told to customer','Agreed','Handed over']},
  {name:'Influencers',icon:'phone',private:true,fields:[['Profile link','link'],['Coupon code','text'],['Amount to pay','money']],steps:['Talking','Agreed','Posted','Paid out']}],
 clinic:[
  {name:'Insurance desk',icon:'note',fields:[['Insurance company','text'],[amount,'money'],['Papers still missing','text']],steps:['Papers awaited','With the insurer','Claim approved','Claim closed']},
  {name:'Lab tests and home samples',icon:'clock',fields:[['Test','text'],['Address','text'],[when,'date'],['Come without eating','checkbox']],steps:['Asked for','Sample taken','Report ready to collect','Collected']},
  {name:'Home visits',icon:'home',fields:[['Address','text'],[when,'date'],['Time','text'],['Who goes?','text']],steps:['Asked for','Planned','Visit over']},
  {name:'Waiting list',icon:'clock',fields:[['With whom?','text'],['Days that suit','text']],steps:['Waiting','Told about a free time','Time given']},
  {name:'Doctors who refer',icon:'person',private:true,fields:[['Clinic','text'],[who,'text'],['Patients sent','number'],['Last thanked on','date']],steps:[]}],
 salon:[
  {name:'Bridal bookings',icon:'tag',fields:[['Wedding date','date'],['Trial on','date'],['Who goes?','text'],['Price told','money']],steps:['Asked for','Trial over','Date confirmed','Function over']},
  {name:'Customer preferences',icon:'person',fields:[['Style and colour','text'],['Favourite staff','text'],['Avoid','text']],steps:[]},
  {name:'Home service',icon:'home',fields:[['Address','text'],[when,'date'],['Time','text'],['Who goes?','text']],steps:['Asked for','Planned','Visit over']},
  {name:'Waiting list',icon:'clock',fields:[['With whom?','text'],['Days that suit','text']],steps:['Waiting','Told about a free time','Time given']}],
 travel:[
  {name:'Visa steps',icon:'send',fields:[['Country','text'],['Travel date','date'],['Papers still missing','text']],steps:['Papers awaited','Form filled','Interview','Visa approved']},
  {name:'Travellers',icon:'person',fields:[['Age','number'],['Food','select',['Veg food','Non-veg food','Jain food']],['Travel papers seen','checkbox'],[extra,'text']],steps:[]},
  {name:'Vehicles and drivers',icon:'phone',fields:[['Vehicle','text'],['Seats','number'],[who,'text'],['Price for a day','money']],steps:[]},
  {name:'Hotels and suppliers',icon:'shop',private:true,fields:[['Place','text'],[who,'text'],['Usual price','money'],['Amount to pay','money'],['Pay by','date']],steps:['Price asked','Held for us','Paid out']}],
 food:[
  {name:'Cakes and custom orders',icon:'tag',fields:[['Design','text'],['Weight or size','text'],['Needed by','date'],['Price told','money']],steps:['Asked for','Agreed','Being made','Handed over']},
  {name:'Catering',icon:'bag',fields:[[when,'date'],['How many guests?','number'],['Menu asked for','text'],['Price told','money']],steps:['Asked for','Price told to customer','Agreed','Function over']},
  {name:'Feedback',icon:'note',fields:[['How was it?','select',['Good','Average','Bad']],['What happened?','text']],steps:['Reported','Owner spoke to them','Solved']}],
 auto:[
  {name:'Used vehicles',icon:'tag',fields:[['Year','number'],['Distance run (km)','number'],['How many owners before?','number'],['Expected price','money']],steps:['Being checked','For sale','Sold out']},
  {name:'Exchange valuation',icon:'send',fields:[['Vehicle','text'],['Year','number'],['Distance run (km)','number'],['Price told','money']],steps:['Asked for','Seen and checked','Price told to customer','Agreed']},
  {name:'Vehicle finance help',icon:'tasks',fields:[['Bank','text'],['Loan amount','money'],['Papers still missing','text']],steps:['Papers awaited','With the bank','Loan approved','Loan paid out']},
  {name:'Delivery checklist',icon:'tasks',fields:[['Insurance is ready','checkbox'],['Number plate is fitted','checkbox'],['Accessories are fitted','checkbox'],['Delivery date','date']],steps:['Getting it ready','Ready to hand over','Handed over']}],
 finance:[
  {name:'Claims help',icon:'tasks',fields:[['Insurance company','text'],['What happened?','text'],[amount,'money'],['Papers still missing','text']],steps:['Reported','Papers awaited','With the insurer','Claim approved','Claim closed']},
  {name:'Tax and return work',icon:'note',fields:[['Which return?','select',['Income tax','GST','Other return']],['Last date','date'],['Who looks into it?','text']],steps:['Papers awaited','Being prepared','Customer agreed','Filed']},
  {name:'Partner contacts',icon:'phone',fields:[['Company','text'],[who,'text'],['What do they offer?','text']],steps:[]},
  {name:'Commission',icon:'tag',private:true,fields:[['Company','text'],['Commission expected','money'],['Commission received','money'],['Expected on','date']],steps:['Commission due','Partly received','Commission received in full']}],
 services:[
  {name:'Complaints and warranty',icon:'note',fields:[['Which job?','text'],['What happened?','text'],['Warranty until','date']],steps:['Reported','Being fixed','Solved']},
  {name:'Projects',icon:'home',fields:[['Place','text'],['Ready by','date'],['Link to the design','link']],steps:['Planning','Design shared','Customer agreed','Work running','Handed over']},
  {name:'Yearly contracts',ends:2,icon:'clock',fields:[['From','date'],['Until','date'],['Visits left','number'],[amount,'money']],steps:['Running','Renewal talk','Renewed','Stopped']},
  {name:'Materials used',icon:'bag',fields:[['Which job?','text'],['How many used?','number'],['Cost','money']],steps:[]}],
 events:[
  {name:'Vendors',icon:'shop',private:true,fields:[['Work','text'],[who,'text'],['Amount to pay','money'],['Pay by','date']],steps:['Price asked','Held for us','Work over','Paid out']},
  {name:'Event tasks',icon:'tasks',fields:[['Which event?','text'],['Who does it?','text'],['Needed by','date']],steps:['To do','Being done','Finished work']},
  {name:'Guest list',ends:2,icon:'person',fields:[['Which event?','text'],['How many people?','number'],['Food','select',['Veg food','Non-veg food','Jain food']]],steps:['To invite','Invited','Coming','Not coming']},
  {name:'Venues and halls',icon:'home',fields:[['Place','text'],['How many guests?','number'],['Price for a day','money'],['Link to pictures','link']],steps:[]}],
 wholesale:[
  {name:'Samples',icon:'bag',fields:[['Which product?','text'],['Sent on','date'],['What did they say?','text']],steps:['Asked for','Sample sent','Feedback received','Wants to order']},
  {name:'Complaints and damage',icon:'note',fields:[['Order number','text'],['What happened?','text'],['How many damaged?','number'],['Link to pictures','link']],steps:['Reported','Being checked','Solved']},
  {name:'Sales visits',icon:'home',fields:[[when,'date'],['Who goes?','text'],['What did they say?','text']],steps:['Planned','Visit over']},
  {name:'New dealer requests',ends:2,icon:'shop',fields:[['City','text'],['Shop size','text'],['Monthly buying','money']],steps:['Asked for','Being checked','Dealer accepted','Not accepted']}]}
