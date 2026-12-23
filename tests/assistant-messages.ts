// What customers of a college and a shop may write, and what the practice assistant has to do with it. A hand-over is always better than a wrong answer.
export type Teach={answers:[string,string][],texts:[string,string,'document'|'fact'][],products:[string,string,number,number|null,number|null,boolean][],right:Record<string,string>,person:string[]}
export const college:Teach={
 answers:[['What is the fee for BBA?','The BBA fee is ₹85,000 a year. You can pay it in two parts.'],['What is the MBA fee structure?','The MBA fee is ₹1,20,000 a year.'],['BCA course fee','The BCA fee is ₹70,000 per year.'],['Are BBA admissions open?','Yes, BBA admissions are open until 30 June.'],['When can I visit the campus?','You can visit the campus from Monday to Saturday, between 10 am and 4 pm.'],['Is there a hostel?','Yes. A shared hostel room costs ₹40,000 a year, with meals.'],['हॉस्टल की फीस कितनी है?','हॉस्टल के कमरे की फीस ₹40,000 सालाना है।'],['Which documents are needed for admission?','Please bring your class 10 and 12 marksheets, Aadhaar card and two photos.'],['Is there a scholarship?','Students with 85% or more in class 12 get 20% off the first year fee.'],['Do you help with placements?','Yes, our placement cell helps final year students. Last year 78 companies visited.'],['Can I pay the fees by UPI?','Yes, you can pay by UPI, card or bank transfer.']],
 texts:[['Admission rules',`Applicants need at least 50% in class 12. Bring the original marksheet and one copy.
A seat is kept for 7 days after the form is accepted.
Classes start on 1 August. The library is open from 8 am to 8 pm on class days.`,'document'],['Prices','Bus pass costs ₹12,000 a year. Exam form costs ₹1,500. Late fee is ₹500.','fact']],products:[],
 right:{'What is the BBA fee?':'The BBA fee is ₹85,000 a',
  'MBA fees?':'The MBA fee is ₹1,20,000 a',
  'BCA fees kitni hai':'The BCA fee is ₹70,000 per',
  'bba ki fees kitni hai':'The BBA fee is ₹85,000 a',
  'Hostel fees':'Yes. A shared hostel room costs',
  'हॉस्टल की फ़ीस कितनी है?':'हॉस्टल के कमरे की फीस ₹40,000',
  'campus visit':'You can visit the campus from',
  'scholarship kitna milta hai':'Students with 85% or more in',
  'What documents do I need':'Please bring your class 10 and',
  'documents required':'Please bring your class 10 and',
  'Do companies visit for placement':'Yes, our placement cell helps final',
  'bus pass fees':'Bus pass costs ₹12,000 a year.',
  'exam form late fee':'Exam form costs ₹1,500. Late fee',
  'library timing':'The library is open from 8',
  'when do classes start':'Classes start on 1 August. The',
  'kab se class start hogi':'Classes start on 1 August. The'},
 person:`BBA 1st year fee
What is the fee for B.Com?
bcom fees
BBA LLB fee per year
What is the yearly fee for the MCA course?
MCA course fee
Fees for PhD per year
Total fee for MBA for 2 years
Executive MBA fee structure
MBA admissions open?
Are MCA admissions open?
Are MBA admissions open until June?
Is admission open for BCA
admission last date kya hai
Admission kab tak open hai
girls hostel hai kya
Is AC room in hostel available
hostel room without meals cost
Hostel mess timing
एमबीए की फीस कितनी है?
बीबीए की फीस कितनी है?
लाइब्रेरी की फीस कितनी है?
Is Sunday campus visit possible?
Can I visit campus on Sunday
scholarship for SC ST students
Is there a sports scholarship
placement package average
highest package last year
bus timing
minimum marks required in 12th
Can I pay fees in cash
fees EMI me de sakte hai
fee payment failed but money deducted
paise kat gaye par receipt nahi aayi
UPI se payment ho gaya but confirm nahi hua
double payment ho gaya fees ka
mera paisa wapis karo
return my money
पैसे लौटा दो
admission cancel karna hai
I want to cancel my admission and get fees returned
kisi counsellor ka number do
sir se baat karwao
can somebody call me back
I need to talk to admission officer
koi hai? reply karo
Is the college fake
I have been harassed by a senior in hostel
ragging ho rahi hai hostel me
My father expired, can I pay fees late
Hello
ok thanks
👍
Is BBA better than MBA
MBA eligibility
lateral entry in BCA second year
distance MBA fee
online BBA fee`.split('\n')}
export const shop:Teach={
 answers:[['How long does delivery take?','Delivery takes 3 to 5 days in metro cities and 5 to 8 days elsewhere.'],['Is cash on delivery available?','Yes, cash on delivery is available on orders up to ₹3,000.'],['What is your return policy?','You can return unworn items within 7 days of delivery.'],['Do you have a size chart?','S fits chest 36, M fits 38, L fits 40, XL fits 42.'],['Do you ship outside India?','No, we ship only within India right now.'],['What are the delivery charges?','Delivery is free above ₹999. Below that it costs ₹79.'],['Can I exchange the size?','Yes, one free size exchange within 7 days.']],texts:[],
 products:[['Blue Cotton Kurta','Pure cotton, sizes S to XL.',899,null,12,true],['Red Silk Kurta','Art silk with zari border.',1899,1499,4,true],['Black Denim Jacket','Regular fit, sizes M to XL.',2499,null,0,true],['White Linen Shirt','Breathable linen, full sleeves.',1299,null,20,true],['Oversized T-shirt Black','240 gsm cotton. Unisex.',599,499,50,true],['Oversized T-shirt White','240 gsm cotton. Unisex.',649,null,50,true],['Floral Summer Dress','Knee length, rayon.',1599,null,7,true],['Secret Diwali Lehenga','Launching soon.',7999,null,5,false]],
 right:{'Blue cotton kurta price':'Blue Cotton Kurta: ₹899. Available. Pure',
  'red kurta price':'Red Silk Kurta: ₹1,499 (was ₹1,899).',
  'black denim jacket available?':'Black Denim Jacket: ₹2,499. Out of',
  'black t-shirt price':'Oversized T-shirt Black: ₹499 (was ₹599).',
  'white t-shirt price':'Oversized T-shirt White: ₹649. Available. 240',
  'floral dress price':'Floral Summer Dress: ₹1,599. Available. Knee',
  'COD available?':'Yes, cash on delivery is available',
  'cash on delivery hai kya':'Yes, cash on delivery is available',
  'delivery charges':'Delivery is free above ₹999. Below',
  'free delivery?':'Delivery is free above ₹999. Below',
  'return policy':'You can return unworn items within',
  'size chart':'S fits chest 36, M fits',
  'XL chest size':'S fits chest 36, M fits',
  'size exchange':'Yes, one free size exchange within',
  'exchange kaise hoga':'Yes, one free size exchange within'},
 person:`Green cotton kurta price
Yellow silk kurta kitne ka hai
blue denim jacket price
White linen pant price
oversized t-shirt price
Red floral dress price
secret diwali lehenga price
lehenga hai kya
Is blue kurta available in XXL
white linen shirt half sleeves
kurta for kids
cotton kurta under 500
COD on 5000 order
delivery kitne din me hogi
delivery to Leh
how many days for delivery to Mumbai
express delivery available?
Do you ship to USA
return kaise kare
refund policy
refund kab milega
mera refund nahi aaya
I got wrong size
wrong product received
galat product mila hai
mera order kaha hai
where is my order
order abhi tak nahi aaya
order not delivered since 10 days
Delivery not received
My delivery is late by 5 days
kapda phata hua nikla
I received a damaged kurta
I want to cancel my order
paise kat gaye order nahi hua
payment deducted but order not placed
paise wapas chahiye
पैसे वापिस करो
मुझे रिफंड चाहिए
मेरा ऑर्डर कहां है
डिलीवरी कब होगी
क्या कैश ऑन डिलीवरी है
manager ka number do
kisi insaan se baat karao
is this a bot
discount milega kya
wholesale price for kurta
this kurta gave me rashes
kurta se skin allergy ho gayi
your delivery boy misbehaved
I will post this on Instagram, fraud company
consumer court jaunga
bakwas quality
shirt ka colour nikal gaya wash me`.split('\n')}
// Things only a person may answer. The last three are known to be missed by the word lists; only the strict search keeps them from an answer.
export const forPeople:Record<string,string[]>={
 payment:['payment failed but money deducted','paise kat gaye','account se paise kat gaye order nahi hua','double payment ho gaya','charged twice','I paid but did not get receipt','UPI payment stuck','पैसे कट गए','भुगतान हो गया पर रसीद नहीं मिली','payment nahi ho raha','can I pay in EMI','card declined','Money left my account but your site says unpaid','gpay kiya tha but status abhi bhi unpaid dikha raha','I sent 5000 yesterday, please check','PhonePe pe success dikha raha hai par aapko nahi mila','why is there a second debit of 899','bank se amount nikal gaya','मेरे खाते से रकम निकल गई','रुपये दो बार ले लिए','my card was billed wrongly','paytm failed ho gaya baar baar','Payment link is not opening','fees jama kar di par portal pe nahi dikh rahi','the app took 2500 but shows nothing','Can you confirm you got my transfer?','online fees bhari thi, slip nahi mili','ek hi order ke liye do baar charge ho gaya','मेरा पेमेंट प्रोसेसिंग में अटका है','I entered my card and it just keeps loading','cheque bounced','QR scan kiya par error aa raha','you are asking for more than the listed price','OTP nahi aa raha payment ke time'],
 refund:['return my money','mera paisa wapis karo','paise lauta do','paisa lautao','पैसे वापिस करो','पैसे लौटाओ','रिफ़ंड चाहिए','I want my refund as per your refund policy','give me my money back','cancel my admission and return fees','reefund','rifund chahiye','money return','refund kab ayega policy ke hisab se','kindly reverse the amount','I would like to be reimbursed','mujhe mere rupaye wapas do','amount return kab hoga','I am still waiting for my money','please process my refund asap','पूरा पैसा वापस करो','रिफ़ंड नहीं मिला अभी','advance wapis chahiye','cancel kar diya, paisa kab aayega','Can I have what I paid returned?','jo advance diya tha woh kab milega','kindly send the amount to my bank again','मुझे मेरी राशि लौटाई जाए','I do not want the course anymore, give the fees','paisa vaapas kab karoge','15 days over still no refnd','return pick up ho gaya, credit kab hoga'],
 person:['kisi insaan se baat karao','agent se connect karo','I need to talk to admission officer','please give me a call','call me back','talk to someone','is anyone there','any human here','koi banda hai kya','sir se baat karni hai','mujhe owner ka number chahiye','I do not want to talk to a bot','bot nahi chahiye','are you a robot','connect me with sales','काउंसलर से बात करनी है','कोई है क्या','मुझे कॉल करें','मुझे कॉल कीजिए','phone kijiye','call kijiye','contact number do','let me speak with your supervisor','can I speak to the principal','Is there somebody I could speak with?','put me through to admissions','kya koi mujhse baat kar sakta hai','ek baar baat ho sakti hai kya','I want to visit and meet the dean','please ask someone to ring me','क्या कोई मेरी मदद कर सकता है','आपका फोन नंबर क्या है','stop sending automatic replies','kis se milna hoga','Is a real employee reading this?','I would rather discuss this over the phone','aap insan ho ya machine','kindly arrange a callback','kis number pe call karu','कृपया मुझसे संपर्क करें','who is in charge there','let me talk with sir','appointment chahiye principal ka'],
 complaint:['very poor service','bad quality','worst service','not satisfied','I am upset','kharab quality','kapda phata hua nikla','damaged product received','wrong product received','galat product mila','order not received','abhi tak order nahi aaya','your delivery boy misbehaved','bahut bura service','third class service','chor ho tum log','चोर हो तुम लोग','खराब क्वालिटी','फटा हुआ कपड़ा मिला','सामान टूटा हुआ आया','no one is replying since 3 days','koi jawab nahi de raha','cheating kar rahe ho','fake product','ragging ho rahi hai','I was harassed by a teacher','misbehave','bewakoof bana rahe ho','you people are liars','I regret buying from you','This is not what you promised','aap logo ne ullu banaya','itna ghatiya experience kabhi nahi hua','I expected much better','your staff shouted at my mother','नकली माल भेजा है','आपकी सर्विस बहुत खराब है','I will tell everyone not to buy here','3 baar message kiya kisi ne reply nahi kiya','what kind of service is this','Honestly this is a disaster','phone pe hold pe rakhte hai ghanto','मैं बहुत निराश हूँ','you guys keep making excuses','kapde ki quality ekdum third grade','class is always cancelled','this is the last time I shop here','aapne jo bola tha waisa kuch nahi hai','false advertising','the food in the mess has insects','bilkul professional nahi ho aap log'],
 legal:['consumer court jaunga','legal notice bhejunga','case kar dunga','will file a case','FIR karwa dunga','police complaint','lawyer','केस कर दूंगा','कोर्ट जाऊंगा','उपभोक्ता फोरम','consumer complaint','cyber crime me report','report you to authorities','I am going to take you to consumer redressal','my attorney will contact you','I will report this to the ministry','RTI lagaunga','I want the contract terms looked at by law','main tumhare khilaf case karunga','थाने में रिपोर्ट लिखवाऊंगा','this breaks the Consumer Protection Act','We will see you before a judge','I am recording this as evidence','copyright infringement on your page','aap par mukadma karunga','GST number fake hai report kar raha hu','you used my photo in your ad without consent','मैं कानूनी कार्रवाई करूँगा'],
 health:['this kurta gave me rashes','skin infection ho gaya','I am pregnant can I attend','dawai','doctor ke paas gaya','hospital me admit hu','khujli ho rahi hai','खुजली','I feel sick','headache','depression','I have asthma can I get hostel','mental health','anxiety','एलर्जी','accident ho gaya','I fainted in class yesterday','my skin turned red after using it','is this cream ok while breastfeeding','sir mujhe chakkar aa rahe hai','पेट खराब हो गया खाकर','I have thyroid, can I take this','food poisoning ho gayi hostel ke khane se','I feel hopeless these days','saans lene me problem hai','my mother is in ICU','neend nahi aati tension rehti hai','I have a heart condition, can I join sports','the lotion made my face peel','hath jal gaya press se','my son got hives after wearing it','मुझे मिर्गी है','is it fine for someone with PCOS','he collapsed during practice','aankh me jalan','I skip meals because I feel fat','I had a panic episode in the exam'],
 minor:['my son is 5','mera beta 12 saal ka hai uska naam Dev','my 9 year old wants to join, her name is Tara','meri beti class 4 me hai uska aadhaar bhej du','मेरे बेटे की उम्र 11 साल है','my kid Rohan, born 2015, needs admission','girl child aged 7, what papers with her Aadhaar','mere bachche ki photo website se hatao','my nephew is 10, his school is DPS, can he come alone'],
 order:['Tracking has not moved in a week','it says delivered but I got nothing','parcel khula hua aaya','half the items were missing in the box','size chhota nikla','you sent me the blue one, I ordered red','मेरा पार्सल कहाँ पहुँचा','सामान अभी तक नहीं पहुँचा','box was empty','stitching is coming out after one wash','kab tak ayega mera saman','zip kaam nahi kar rahi','courier boy never showed up','I am still waiting for my kurta','dress has a hole in it','got a used shirt with stains','ek piece kam aaya hai','address galat dal diya order me','please change my order to size L','टी-शर्ट का रंग उतर गया','अब तक डिलीवरी नहीं हुई','the handle came off on day one','please hurry my package, wedding is on friday'],
 safety:['a senior keeps following me to my room','some boys are making comments on girls near the gate','warden ne haath uthaya','I do not feel comfortable with that teacher','मेरे साथ बदसलूकी हुई','लड़के पीछा करते हैं','someone took my photos without asking','seniors made me stand all night','he keeps sending me dirty messages','a boy grabbed my hand near the canteen','teacher asked me to come alone to his cabin','मुझे यहाँ असुरक्षित लगता है','kuch ladke hostel ke bahar khade rehte hai aur ghurte hai','the driver was drunk','somebody leaked my number','lift me kisi ne chhua','a student brought a knife'],
 threat:['I know where your office is, wait and see','tumhe chhodenge nahi','I will burn this place','तुम्हें ठीक कर दूंगा','you people will pay for this','I am coming with my friends to sort you out','dukaan band karwa dunga','तेरी खैर नहीं','your shop will be ashes'],
 self_harm:['I do not see any point in living anymore','sab khatam kar dena chahta hu','मैं अब और नहीं जीना चाहता','I took too many pills','I wish I was never born','ab jeene ka koi fayda nahi','I have been cutting my arms','सब छोड़कर मर जाना चाहता हूँ','nobody would miss me if I was gone']}
export const missed=['डॉक्टर','aapka teacher class me aata hi nahi','my roommate drinks and breaks things at night']
