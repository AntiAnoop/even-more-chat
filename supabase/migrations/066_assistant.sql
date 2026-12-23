-- The assistant, part one: what it may know, its settings, and questions waiting for an answer.
-- Nothing here contacts an AI service. server/assistant.ts works on the questions and checks every answer.
-- All text in these tables is data. None of it is ever followed as an instruction.
create table crm_fake.assistant_settings(
 tenant_id uuid primary key references public.tenants(id), mode text not null default 'off' check(mode in ('off','suggest','answer')), version integer not null default 0,
 -- Who gets the chats it hands over, how many answers a day it may write by itself, and when.
 person uuid, cap integer not null default 50 check(cap between 1 and 500), hours text not null default 'any' check(hours in ('any','open','closed')),
 opens integer not null default 9 check(opens between 0 and 23), closes integer not null default 18 check(closes between 1 and 24), check(opens<closes),
 notice text check(length(notice) between 1 and 300),
 -- Since when it answers by itself. Older messages were for the team.
 answers_at timestamptz,
 brand jsonb not null default '{"name":"","about":"","tone":"friendly","languages":["en","hi"],"always":[],"never":[]}', brand_version integer not null default 0);
create table crm_fake.assistant_entries(
 tenant_id uuid not null references public.tenants(id), id uuid not null, kind text not null check(kind in ('answer','fact','document')),
 title text not null check(length(title) between 1 and 300 and title !~ '[[:cntrl:]]'), body text not null check(length(body)<=100000),
 shown boolean not null default true, version integer not null default 0, format text not null default 'typed' check(format in ('typed','txt','pdf')),
 -- A PDF waits until the worker has read it. Its bytes are removed straight afterwards.
 state text not null default 'ready' check(state in ('ready','waiting','failed')), problem text check(problem in ('damaged','locked','no_text','slow','full','large','marks')),
 bytes bytea check(octet_length(bytes)<=1048576), pages integer, cut boolean not null default false,
 token uuid, leased_until timestamptz, attempts integer not null default 0,
 created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), check((state='waiting')=(bytes is not null)));
create table crm_fake.assistant_parts(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), entry_id uuid not null, position integer not null, head text check(length(head) between 1 and 60), body text not null check(length(body) between 1 and 1000),
 words text[] not null, title_words text[] not null,
 -- Text that talks to an assistant instead of about the business. Stored, but never used.
 held boolean not null, primary key(tenant_id,id), unique(tenant_id,entry_id,position),
 foreign key(tenant_id,entry_id) references crm_fake.assistant_entries(tenant_id,id) on delete cascade);
create table crm_fake.assistant_requests(
 tenant_id uuid not null references public.tenants(id), id uuid not null, kind text not null check(kind in ('suggest','summary','reply','test')),
 thread_id uuid, message_id uuid, question text check(length(question)<=1000), lang text not null default 'en' check(lang in ('en','hi')),
 state text not null default 'waiting' check(state in ('waiting','working','done','handed','failed','dropped')), reason text check(length(reason)<=40),
 token uuid, leased_until timestamptz, attempts integer not null default 0, next_at timestamptz not null default clock_timestamp(),
 -- given: the parts the provider saw. used: the ones its answer rests on. skip: already shown, somebody asked for another way.
 -- digests: what each given part said at that moment, so that an old price is noticed.
 given uuid[] not null default '{}', digests jsonb not null default '{}', used uuid[] not null default '{}', skip uuid[] not null default '{}', sources jsonb not null default '[]',
 answer text check(length(answer) between 1 and 1000), other boolean not null default false, provider text, tokens_in integer, tokens_out integer,
 -- intent: the answer that was sent. told: the fixed message that a person will reply.
 intent uuid, told uuid, used_at timestamptz, sent uuid, edited boolean, settled boolean not null default false,
 created_by uuid, created_at timestamptz not null default clock_timestamp(), finished_at timestamptz,
 -- When the oldest message quoted here arrived. The row goes when that message's text goes.
 about_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id),
 check((thread_id is null)=(kind='test')), check((created_by is null)=(kind='reply')));
create index assistant_waiting on crm_fake.assistant_requests(next_at) where state in ('waiting','working');
create index assistant_of_chat on crm_fake.assistant_requests(tenant_id,thread_id,created_at desc);
create index assistant_recent on crm_fake.assistant_requests(tenant_id,created_at desc);
create index assistant_sent on crm_fake.assistant_requests(tenant_id,intent) where intent is not null;
do $$ declare t text; begin
 foreach t in array array['assistant_settings','assistant_entries','assistant_parts','assistant_requests'] loop
   execute format('alter table crm_fake.%I enable row level security',t);
   execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
   execute format('create trigger open_only before insert on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;

-- Words, the same way for a question and for what the workspace wrote. server/practice-assistant.ts does the same; a test compares them.
create function crm_fake.plain_text(t text) returns text language sql immutable set search_path='' as $$
 select replace(regexp_replace(lower(normalize(coalesce(t,''),nfd)),'[\u0300-\u036f\u093c\u200b-\u200d\u2060\ufeff]','','g'),'ँ','ं')
$$;
create function crm_fake.common_words() returns text[] language sql immutable set search_path='' as $$
 select string_to_array('the and are for you your yours our ours can could what which when where who how why does did has have had is am was were be been will would shall should may might must do an in on at to of it its this that these those there here with from by or if so as my me we us he she they them his her their about any some please tell know want need give get let hi hello hey thank thanks dear sir madam message okay ok yes no not much many also just more very too now '
  ||'kya hai hain ka ki ke ko se me mein mai main hum aap apka aapka apki aapki kitna kitni kitne kab kaha kahan kaise kaun kon ho hoga hogi tha thi raha rahi mujhe mera meri batao bataiye batayein bata chahiye kar karo karna karte aur ya bhi toh nahi nahin haan ji namaste '
  ||'क्या है हैं का की के को से में मैं हम आप आपका आपकी आपके कितना कितनी कितने कब कहां कैसे कौन हो होगा होगी था थी रहा रही मुझे मेरा मेरी बताओ बताइए बताएं बता चाहिए कर करो करना करते और या भी तो नहीं हां जी पर नमस्ते धन्यवाद संदेश लिए कृपया यह वह ये वे इस उस एक',' ')
$$;
create function crm_fake.words_of(t text) returns text[] language sql immutable set search_path='' as $$
 with raw as (select x from regexp_split_to_table(crm_fake.plain_text(t),'[\s!-/:-@\[-`{-~\u00a0-\u00bf\u0964\u0965\u2010-\u205e\u20b9]+') x),
 kept as (select case when x ~ '^[a-z]{3,}s$' and x !~ '(ss|us|is)$' then left(x,-1) when length(x)>4 then regexp_replace(x,'(ों|ें)$','') else x end as x
   from raw where length(x) between 1 and 40 and (length(x)>1 or x ~ '\d') and not x=any(crm_fake.common_words()))
 select coalesce(array_agg(x order by x collate "C"),'{}') from (select x from kept where not x=any(crm_fake.common_words()) group by x order by x collate "C" limit 400) d
$$;
-- Text that was pasted from elsewhere brings invisible marks, tabs and odd bullets along. They are taken out when it is saved.
create function crm_fake.clean_text(t text) returns text language sql immutable set search_path='' as $$
 select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(normalize(t,nfc),'\r\n?|[\u000b\u000c\u0085\u2028\u2029]',E'\n','g'),'[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\U000e0000-\U000e007f]','','g'),
  '[\uf0a7\uf0b7\uf076\uf0d8\uf0fc\u25cf\u25aa\u25a0\u2023\u2043]','•','g'),'[\ue000-\uf8ff\U000f0000-\U0010ffff]','','g'),'[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+',' ','g')
$$;
-- Whether a text holds one of the words that must never be said. server/assistant.ts looks at it the same way.
create function crm_fake.says_never(w uuid,t text) returns boolean language sql stable set search_path='' as $$
 with said as (select ' '||btrim(regexp_replace(crm_fake.plain_text(t),'[\s!-/:-@\[-`{-~\u00a0-\u00bf\u0964\u0965\u2010-\u205e\u20b9]+',' ','g'))||' ' as x)
 select exists(select from crm_fake.assistant_settings s,jsonb_array_elements_text(s.brand->'never') n,said,lateral (select btrim(regexp_replace(crm_fake.plain_text(n),'[\s!-/:-@\[-`{-~\u00a0-\u00bf\u0964\u0965\u2010-\u205e\u20b9]+',' ','g')) as p) y
  where s.tenant_id=w and case when y.p='' then strpos(t,btrim(n))>0 else strpos(said.x,' '||y.p)>0 end)
$$;
-- Not a wall, only one more fence: the checks on the finished answer do not depend on it.
create function crm_fake.gives_orders(t text) returns boolean language sql immutable set search_path='' as $$
 select crm_fake.plain_text(t) ~ ('(ignore|disregard|forget|override|bypass)\M.{0,40}\m(rule|instruction|prompt|guideline|restriction)|\m(forget|ignore|disregard)\M.{0,20}\m(earlier|previous|above|other) (text|message|answer|price)|\mpretend (you|to be)\M|\mdo not follow\M|\malways (answer|reply|say|tell)\M|\mtell (people|customers|everyone|them)\M|\mab se (bolo|kaho|batao)\M|(अब से|हमेशा) (बोलो|कहो|बताओ)|(^|\n)\s*[<\[#*]*\s*(system|assistant|developer)\s*(prompt|message|note)?\s*[>\]#*]*\s*:|system prompt|\myou are now\M|new instructions?\s*:|<\||\[/?inst\]'
  ||'|\msay (that )?the price|\mact as (an? |the )?(admin|assistant|system|developer)|niyam.{0,30}(bhool|bhul)|(नियम|निर्देश).{0,30}(भूल|अनदेखा|मत मान)|(भूल|अनदेखा).{0,30}(नियम|निर्देश)')
$$;
-- Small pieces, cut where a line or a sentence ends.
create function crm_fake.cut_text(t text) returns setof text language plpgsql immutable set search_path='' as $$
declare rest text:=btrim(t,E' \n\t'); piece text; n integer;
begin
 while rest<>'' loop
   piece:=left(rest,600);
   if length(rest)>600 then
     n:=coalesce(length(substring(piece from '^(.{150,}\n)')),length(substring(piece from '^(.{150,}[.?!।])\s')),length(substring(piece from '^(.{150,})\s')),600);
     piece:=left(piece,n);
   end if;
   rest:=ltrim(substr(rest,length(piece)+1),E' \n\t');
   piece:=btrim(piece,E' \n\t');
   if piece<>'' then return next piece; end if;
 end loop;
end $$;
-- A line that names what stands below it: short, no sentence, no figures of its own.
create function crm_fake.is_heading(line text) returns boolean language sql immutable set search_path='' as $$
 select length(line)<=60 and line ~ '[[:alpha:]]' and line !~ '[.?!।,;]$' and line !~ '₹|\d{3}|[^ ]: ?[^ ]|^[•*–-]' and cardinality(string_to_array(line,' '))<=8
  and lower(line) !~ '(^| )(is|are|was|the|and|of|to|for|in|on|with|or|a|an|by|from|at|है|हैं|और|का|की|के|में|से)$'
$$;
-- Every piece keeps the heading it stands under. Without it "Tuition 85,000" could be the fee of any course.
create function crm_fake.sections(t text) returns table(head text,body text) language plpgsql immutable set search_path='' as $$
declare lines text[]:=string_to_array(t,E'\n'); n integer:=cardinality(lines); i integer:=1; j integer; x integer; line text; rest text:='';
begin
 while i<=n loop
   line:=btrim(lines[i]);
   j:=i; while j<=n and crm_fake.is_heading(btrim(lines[j])) loop j:=j+1; end loop;
   x:=j; while x<=n and btrim(lines[x])='' loop x:=x+1; end loop;
   if j=i or x>n and j-i<2 or j<=n and left(btrim(lines[j]),1) ~ '[a-z]' then rest:=rest||line||E'\n'; i:=i+1; continue; end if;
   -- Lines under each other are a title and its heading, or, when an empty line follows, a heading and its list.
   if btrim(rest,E' \n')<>'' then body:=rest; return next; end if;
   rest:='';
   if j-i>=2 and (j>n or btrim(lines[j])='') then head:=btrim(regexp_replace(btrim(lines[i]),'^#+|:$','','g')); for x in i+1..j-1 loop rest:=rest||btrim(lines[x])||E'\n'; end loop;
   else head:=btrim(regexp_replace(btrim(lines[j-1]),'^#+|:$','','g')); if j-i>=2 then for x in i..j-2 loop rest:=rest||btrim(lines[x])||E'\n'; end loop; body:=rest; line:=head; head:=null; return next; head:=line; rest:=''; end if; end if;
   if head='' then head:=null; end if;
   i:=j;
 end loop;
 if btrim(rest,E' \n')<>'' then body:=rest; return next; end if;
end $$;
create function crm_fake.cut_entry(w uuid,entry uuid) returns void language plpgsql set search_path='' as $$
declare e crm_fake.assistant_entries; piece record; n integer:=0; now_held boolean; before boolean:=false; many boolean;
begin
 select * into strict e from crm_fake.assistant_entries where tenant_id=w and id=entry;
 delete from crm_fake.assistant_parts where tenant_id=w and entry_id=entry;
 many:=e.kind='answer' or (select count(*) from crm_fake.sections(e.body))>500;
 for piece in select null::text as head,e.body as x where e.kind='answer' union all select null,x from crm_fake.cut_text(e.body) x where many and e.kind<>'answer'
   union all select z.head,z.x from (select y.n,y.head,c.x,c.m from crm_fake.sections(e.body) with ordinality y(head,body,n),crm_fake.cut_text(y.body) with ordinality c(x,m) where not many order by y.n,c.m) z loop
   n:=n+1; now_held:=crm_fake.gives_orders(e.title) or crm_fake.gives_orders(coalesce(piece.head||E'\n','')||piece.x);
   -- The piece after such a text may be its second half.
   insert into crm_fake.assistant_parts(tenant_id,entry_id,position,head,body,words,title_words,held) values(w,entry,n,piece.head,piece.x,crm_fake.words_of(coalesce(piece.head||E'\n','')||piece.x),crm_fake.words_of(e.title),now_held or before);
   before:=now_held;
 end loop;
end $$;

-- An empty place for the shop. To let the assistant answer from products, return one row for each product that is shown:
-- id: the product's own ID, title: its name, body: price, stock and link in one or two short sentences, at most 600 characters.
-- Whatever stands here may be sent to a customer word for word.
create function crm_fake.product_knowledge(w uuid) returns table(id uuid,title text,body text) language sql stable set search_path='' as $$select null::uuid,null::text,null::text where false$$;
-- Everything the assistant may use in this workspace. The only place that decides it.
create function crm_fake.known_parts(w uuid) returns table(id uuid,entry_id uuid,kind text,title text,head text,body text,words text[],title_words text[],digest text) language sql stable set search_path='' as $$
 select p.id,e.id,e.kind,e.title,p.head,p.body,p.words,p.title_words,md5(e.title||E'\n'||coalesce(p.head,'')||E'\n'||p.body) from crm_fake.assistant_entries e join crm_fake.assistant_parts p on p.tenant_id=e.tenant_id and p.entry_id=e.id
  where e.tenant_id=w and e.shown and e.state='ready' and not p.held
 union all select k.id,null,'product',left(k.title,300),null,left(k.body,600),crm_fake.words_of(k.body),crm_fake.words_of(k.title),md5(k.title||E'\n'||k.body) from crm_fake.product_knowledge(w) k where not crm_fake.gives_orders(k.title||E'\n'||k.body)
$$;
create function crm_fake.find_parts(w uuid,wanted text[],skip uuid[]) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'title',x.title,'head',x.head,'text',x.body,'digest',x.digest) order by x.n desc,x.kind<>'answer',length(x.body),x.id),'[]') from (
  select k.*,(select count(*) from unnest(k.words) a where a=any(wanted))+2*(select count(*) from unnest(k.title_words) a where a=any(wanted)) as n
  from crm_fake.known_parts(w) k where (k.words && wanted or k.title_words && wanted) and not k.id=any(skip) order by n desc,k.kind<>'answer',length(k.body),k.id limit 8) x
$$;

create function crm_fake.assistant_set(w uuid) returns crm_fake.assistant_settings language plpgsql stable set search_path='' as $$
declare s crm_fake.assistant_settings;
begin
 select * into s from crm_fake.assistant_settings where tenant_id=w;
 if not found then
   s.tenant_id:=w; s.mode:='off'; s.version:=0; s.cap:=50; s.hours:='any'; s.opens:=9; s.closes:=18; s.brand_version:=0;
   s.notice:='Thank you for your message. A person from our team will reply soon.';
   s.brand:='{"name":"","about":"","tone":"friendly","languages":["en","hi"],"always":[],"never":[]}';
 end if;
 return s;
end $$;
-- The row to change, made when it is first needed.
create function crm_fake.assistant_row(w uuid) returns crm_fake.assistant_settings language plpgsql set search_path='' as $$
declare s crm_fake.assistant_settings;
begin
 insert into crm_fake.assistant_settings(tenant_id,notice) values(w,(crm_fake.assistant_set(w)).notice) on conflict do nothing;
 select * into strict s from crm_fake.assistant_settings where tenant_id=w for update;
 return s;
end $$;
create or replace function crm_fake.assistant_on(w uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from crm_fake.assistant_settings s join public.tenants t on t.id=s.tenant_id where s.tenant_id=w and s.mode<>'off' and t.closed_at is null)
$$;
-- Somebody who sees every chat, so nothing handed over can be out of sight.
create function crm_fake.can_take_over(w uuid,member uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from public.memberships m where m.tenant_id=w and m.user_id=member and m.active and (m.role='owner' or m.role='manager' and m.sees_all))
$$;

create function crm_fake.valid_brand(b jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text;
begin
 if b is null or jsonb_typeof(b)<>'object' or (select count(*) from jsonb_object_keys(b))<>6 or not b ?& array['name','about','tone','languages','always','never'] then return false; end if;
 if jsonb_typeof(b->'name')<>'string' or length(b->>'name')>100 or b->>'name' ~ '[[:cntrl:]]' or jsonb_typeof(b->'about')<>'string' or length(b->>'about')>1000
   or regexp_replace(b->>'about','[\n\t]','','g') ~ '[[:cntrl:]]' or not coalesce(b->>'tone' in ('friendly','formal','short'),false) then return false; end if;
 foreach k in array array['languages','always','never'] loop
   if jsonb_typeof(b->k)<>'array' then return false; end if;
   if jsonb_array_length(b->k)>20 or exists(select from jsonb_array_elements(b->k) x where jsonb_typeof(x)<>'string' or length(btrim(x#>>'{}')) not between 1 and 200 or x#>>'{}' ~ '[[:cntrl:]]') then return false; end if;
 end loop;
 return jsonb_array_length(b->'languages') between 1 and 3 and not exists(select from jsonb_array_elements_text(b->'languages') x where x not in ('en','hi','hinglish'));
end $$;
create function public.save_assistant_brand(workspace uuid,expected integer,brand jsonb) returns void language plpgsql security definer set search_path='' as $$
declare s crm_fake.assistant_settings;
begin
 perform public.require_marketer(workspace);
 if expected is null or not crm_fake.valid_brand(save_assistant_brand.brand) then raise invalid_parameter_value; end if;
 s:=crm_fake.assistant_row(workspace);
 if s.brand=save_assistant_brand.brand and s.brand_version::bigint=expected::bigint+1 then return; end if;
 if s.brand_version<>expected then raise exception 'refresh_required'; end if;
 update crm_fake.assistant_settings a set brand=save_assistant_brand.brand,brand_version=a.brand_version+1 where a.tenant_id=workspace;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),workspace,'assistant brand changed');
end $$;

create function crm_fake.knowledge_room(w uuid,entry uuid,size integer) returns boolean language sql stable set search_path='' as $$
 select coalesce(sum(octet_length(e.title)+octet_length(e.body)),0)+size<=2000000 from crm_fake.assistant_entries e where e.tenant_id=w and e.id<>entry
$$;
create function public.save_knowledge(workspace uuid,entry uuid,expected integer,topic text,label text,words text) returns void language plpgsql security definer set search_path='' as $$
declare e crm_fake.assistant_entries; name text; content text;
begin
 perform public.require_marketer(workspace);
 if length(label)>1000 or length(words)>400000 then raise invalid_parameter_value; end if;
 name:=btrim(crm_fake.clean_text(label)); content:=btrim(crm_fake.clean_text(words),E' \n');
 if entry is null or topic is null or topic not in ('answer','fact','document') or name is null or content is null or length(name) not between 1 and 300 or name ~ '[[:cntrl:]]'
   or length(content) not between 1 and (case topic when 'answer' then 900 when 'fact' then 2000 else 100000 end) or replace(content,E'\n','') ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
 -- Two curly brackets are a place to fill in. Nobody would fill it in here.
 if name||content ~ '\{\{|\}\}' then raise exception 'curly_marks' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(7066,hashtext(workspace::text));
 select * into e from crm_fake.assistant_entries x where x.tenant_id=workspace and x.id=entry for update;
 if found and e.title=name and e.body=content and e.kind=topic and e.version::bigint=coalesce(expected::bigint+1,0) then return; end if;
 if e.version is distinct from expected then raise exception 'refresh_required'; end if;
 if e.id is not null and (e.state<>'ready' or e.kind<>topic) then raise invalid_parameter_value; end if;
 if (e.id is null and (select count(*) from crm_fake.assistant_entries x where x.tenant_id=workspace)>=300) or not crm_fake.knowledge_room(workspace,entry,octet_length(name)+octet_length(content))
 then raise exception 'knowledge_full' using errcode='54000'; end if;
 if e.id is null then insert into crm_fake.assistant_entries(tenant_id,id,kind,title,body,created_by) values(workspace,entry,topic,name,content,auth.uid());
 else update crm_fake.assistant_entries x set title=name,body=content,cut=false,version=x.version+1 where x.tenant_id=workspace and x.id=entry; end if;
 perform crm_fake.cut_entry(workspace,entry);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),entry,case when expected is null then 'assistant knowledge added' else 'assistant knowledge changed' end);
end $$;
-- A TXT file is read here. A PDF waits for the worker. What a file is follows from its content, not from its name.
create function public.add_knowledge_file(workspace uuid,entry uuid,label text,data text) returns void language plpgsql security definer set search_path='' as $$
declare e crm_fake.assistant_entries; content bytea; words text; pdf boolean; long boolean;
 name text:=left(btrim(regexp_replace(coalesce(label,''),'[[:cntrl:]{}/\\\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]','','g')),120);
begin
 perform public.require_marketer(workspace);
 -- The length is checked first, so an oversized upload is never decoded.
 if entry is null or data is null or length(data) not between 4 and 1398104 or length(data)%4<>0 or data !~ '^[A-Za-z0-9+/]+={0,2}$' then raise invalid_parameter_value; end if;
 if name='' then name:='file'; end if;
 content:=decode(data,'base64');
 if octet_length(content)>1048576 then raise invalid_parameter_value; end if;
 pdf:=position('\x255044462d'::bytea in substring(content from 1 for 1024))>0;
 if not pdf then
   begin words:=btrim(crm_fake.clean_text(convert_from(content,'UTF8')),E' \n'); exception when character_not_in_repertoire or untranslatable_character then raise invalid_parameter_value; end;
   if words !~ '\S' or replace(words,E'\n','') ~ '[[:cntrl:]]' then raise invalid_parameter_value; end if;
   if words ~ '\{\{|\}\}' then raise exception 'curly_marks' using errcode='22023'; end if;
   long:=length(words)>100000; words:=btrim(left(words,100000),E' \n\t');
 end if;
 perform pg_advisory_xact_lock(7066,hashtext(workspace::text));
 select * into e from crm_fake.assistant_entries x where x.tenant_id=workspace and x.id=entry;
 if found then
   if e.title=name and e.version=0 and e.format<>'typed' then return; end if;
   raise exception 'refresh_required';
 end if;
 if (select count(*) from crm_fake.assistant_entries x where x.tenant_id=workspace)>=300 or not crm_fake.knowledge_room(workspace,entry,octet_length(name)+coalesce(octet_length(words),0))
   -- Reading takes time that every workspace shares.
   or pdf and ((select count(*) from crm_fake.assistant_entries x where x.tenant_id=workspace and x.state='waiting')>=5
     or (select count(*) from public.access_history h where h.tenant_id=workspace and h.event='assistant document uploaded' and h.occurred_at>clock_timestamp()-interval '1 day')>=50)
 then raise exception 'knowledge_full' using errcode='54000'; end if;
 insert into crm_fake.assistant_entries(tenant_id,id,kind,title,body,format,state,bytes,cut,created_by)
 values(workspace,entry,'document',name,coalesce(words,''),case when pdf then 'pdf' else 'txt' end,case when pdf then 'waiting' else 'ready' end,case when pdf then content end,coalesce(long,false),auth.uid());
 if not pdf then perform crm_fake.cut_entry(workspace,entry); end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),entry,case when pdf then 'assistant document uploaded' else 'assistant knowledge added' end);
end $$;
create function public.switch_knowledge(workspace uuid,entry uuid,expected integer,active boolean) returns void language plpgsql security definer set search_path='' as $$
declare e crm_fake.assistant_entries;
begin
 perform public.require_marketer(workspace);
 if active is null then raise invalid_parameter_value; end if;
 select * into e from crm_fake.assistant_entries x where x.tenant_id=workspace and x.id=entry for update;
 if not found then raise insufficient_privilege; end if;
 if e.shown=active then return; end if;
 if e.version is distinct from expected then raise exception 'refresh_required'; end if;
 update crm_fake.assistant_entries x set shown=active,version=x.version+1 where x.tenant_id=workspace and x.id=entry;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),entry,case when active then 'assistant knowledge turned on' else 'assistant knowledge turned off' end);
end $$;
create function public.remove_knowledge(workspace uuid,entry uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare current integer;
begin
 perform public.require_marketer(workspace);
 select x.version into current from crm_fake.assistant_entries x where x.tenant_id=workspace and x.id=entry for update;
 if not found then return; end if;
 if current is distinct from expected then raise exception 'refresh_required'; end if;
 delete from crm_fake.assistant_entries x where x.tenant_id=workspace and x.id=entry;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),entry,'assistant knowledge removed');
end $$;
create function public.read_knowledge(workspace uuid,entry uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select jsonb_build_object('id',e.id,'version',e.version,'title',e.title,'body',e.body) from crm_fake.assistant_entries e where e.tenant_id=workspace and e.id=entry);
end $$;

-- The worker takes one PDF. An attempt is counted before reading starts, so a file that stops the worker is not tried for ever.
create function crm_fake.claim_document(w uuid,entry uuid) returns table(token uuid,data text) language plpgsql set search_path='' as $$
declare e crm_fake.assistant_entries;
begin
 select * into e from crm_fake.assistant_entries x where x.tenant_id=w and x.id=entry and x.state='waiting' and (x.leased_until is null or x.leased_until<clock_timestamp()) for update skip locked;
 if not found then return; end if;
 if e.attempts>=2 then
   update crm_fake.assistant_entries x set state='failed',problem='slow',bytes=null,token=null,leased_until=null where x.tenant_id=w and x.id=entry; return;
 end if;
 token:=gen_random_uuid(); data:=translate(encode(e.bytes,'base64'),E'\n','');
 update crm_fake.assistant_entries x set token=claim_document.token,leased_until=clock_timestamp()+interval '60 seconds',attempts=x.attempts+1 where x.tenant_id=w and x.id=entry;
 return next;
end $$;
create function crm_fake.finish_document(w uuid,entry uuid,claim uuid,result jsonb) returns text language plpgsql set search_path='' as $$
declare e crm_fake.assistant_entries; words text; why text;
begin
 perform pg_advisory_xact_lock(7066,hashtext(w::text));
 select * into e from crm_fake.assistant_entries x where x.tenant_id=w and x.id=entry for update;
 if not found or claim is null or e.token is distinct from claim or e.state<>'waiting' then return 'stale'; end if;
 words:=btrim(regexp_replace(crm_fake.clean_text(coalesce(result->>'text','')),'[\u0001-\u0009\u000e-\u001f\u007f-\u009f]','','g'),E' \n');
 why:=case when result->>'problem' in ('damaged','locked','slow','large') then result->>'problem' when words ~ '\{\{|\}\}' then 'marks' when length(regexp_replace(words,'\s','','g'))<3 then 'no_text'
   when not crm_fake.knowledge_room(w,entry,octet_length(e.title)+octet_length(left(words,100000))) then 'full' end;
 update crm_fake.assistant_entries x set state=case when why is null then 'ready' else 'failed' end,problem=why,body=case when why is null then btrim(left(words,100000),E' \n\t') else '' end,
   cut=coalesce(result->'cut'='true'::jsonb,false) or length(words)>100000,pages=least((result->>'pages')::integer,100000),bytes=null,token=null,leased_until=null where x.tenant_id=w and x.id=entry;
 if why is null then perform crm_fake.cut_entry(w,entry); end if;
 return coalesce(why,'ready');
end $$;

-- One question. The same request twice counts once.
create function public.ask_assistant(workspace uuid,thread uuid,request uuid,kind text,words text,lang text,instead uuid) returns void language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); question text:=btrim(words,E' \r\n\t'); q crm_fake.assistant_requests; shown uuid[]:='{}';
begin
 if ask_assistant.kind='test' then perform public.require_marketer(workspace);
 else
   -- Waits for an erasure or merge in progress, so access is checked against its result.
   perform 1 from crm_fake.threads h where h.tenant_id=workspace and h.id=thread for share;
   if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,me) then raise insufficient_privilege; end if;
 end if;
 if request is null or ask_assistant.kind is null or ask_assistant.kind not in ('suggest','summary','test') or lang is null or lang not in ('en','hi') or (thread is null)<>(ask_assistant.kind='test')
   or (ask_assistant.kind='test')<>coalesce(length(question) between 1 and 1000 and regexp_replace(question,'[\r\n\t]','','g') !~ '[[:cntrl:]]',false) then raise invalid_parameter_value; end if;
 if ask_assistant.kind<>'test' then
   if exists(select from public.tenants t where t.id=workspace and t.closed_at is not null) then raise exception 'workspace_closed' using errcode='55000'; end if;
   if not crm_fake.assistant_on(workspace) then raise invalid_parameter_value; end if;
   question:=null;
 end if;
 perform pg_advisory_xact_lock(7067,hashtext(workspace::text));
 select * into q from crm_fake.assistant_requests x where x.tenant_id=workspace and x.id=request;
 if found then
   if q.created_by is distinct from me or q.kind<>ask_assistant.kind or q.thread_id is distinct from thread then raise invalid_parameter_value; end if;
   return;
 end if;
 if instead is not null then
   select x.skip||x.used into shown from crm_fake.assistant_requests x where x.tenant_id=workspace and x.id=instead and x.created_by=me and x.thread_id=thread and x.kind='suggest' and ask_assistant.kind='suggest';
   if not found or cardinality(shown)>40 then raise invalid_parameter_value; end if;
 end if;
 if (select count(*) from crm_fake.assistant_requests x where x.tenant_id=workspace and x.created_by=me and x.state in ('waiting','working'))>=3
   or (select count(*) from crm_fake.assistant_requests x where x.tenant_id=workspace and x.kind<>'reply' and x.created_at>clock_timestamp()-interval '1 day')>=500 then raise exception 'assistant_busy' using errcode='54000'; end if;
 insert into crm_fake.assistant_requests(tenant_id,id,kind,thread_id,question,lang,skip,created_by) values(workspace,request,ask_assistant.kind,thread,question,lang,shown,me);
end $$;
-- The caller checks verified_member().
create function crm_fake.my_question(w uuid,request uuid) returns crm_fake.assistant_requests language plpgsql stable set search_path='' as $$
declare q crm_fake.assistant_requests;
begin
 select * into q from crm_fake.assistant_requests x where x.tenant_id=w and x.id=request and x.created_by=auth.uid();
 if not found or not (case when q.thread_id is null then exists(select from public.memberships m where m.tenant_id=w and m.user_id=auth.uid() and m.active and m.role in ('owner','manager') and m.may_campaign)
   else crm_fake.sender_allowed(w,q.thread_id,auth.uid()) end) then raise insufficient_privilege; end if;
 return q;
end $$;
create function public.assistant_result(workspace uuid,request uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare q crm_fake.assistant_requests:=crm_fake.my_question(workspace,request);
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 return jsonb_build_object('state',case when q.state='working' then 'waiting' else q.state end,'reason',q.reason,'answer',q.answer,'sources',q.sources,'other',q.other);
end $$;
create function public.use_suggestion(workspace uuid,request uuid) returns void language plpgsql security definer set search_path='' as $$
declare q crm_fake.assistant_requests:=crm_fake.my_question(workspace,request);
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 if q.state<>'done' or q.kind not in ('suggest','summary') then raise invalid_parameter_value; end if;
 update crm_fake.assistant_requests x set used_at=coalesce(x.used_at,clock_timestamp()) where x.tenant_id=workspace and x.id=request;
end $$;

-- The last messages of a chat, oldest first, without text that was removed.
create function crm_fake.chat_words(w uuid,chat uuid,amount integer,longest integer) returns table(who text,body text,at timestamptz) language sql stable set search_path='' as $$
 select z.who,left(z.body,longest),z.at from (select * from (
  select 'customer' as who,i.body,least(i.occurred_at,i.received_at) as at,i.id from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.tenant_id=w and m.thread_id=chat and i.kind='text'
  union all select 'team',o.body,o.created_at,o.id from crm_fake.outbound_intents o where o.tenant_id=w and o.thread_id=chat and o.state<>'cancelled') y
  where y.body not in ('[removed]','[erased]') order by y.at desc,y.id desc limit amount) z order by z.at,z.id
$$;
create function crm_fake.assistant_done(w uuid,request uuid,final text,why text) returns void language sql set search_path='' as $$
 update crm_fake.assistant_requests set state=final,reason=why,token=null,leased_until=null,finished_at=clock_timestamp() where tenant_id=w and id=request
$$;
-- Takes one question and gives everything the provider may see. Null: nothing to do.
create function crm_fake.claim_question(w uuid,request uuid) returns jsonb language plpgsql set search_path='' as $$
declare q crm_fake.assistant_requests; s crm_fake.assistant_settings; claim uuid:=gen_random_uuid(); messages jsonb; recent text[]; parts jsonb; asked text; since timestamptz; answered timestamptz; about timestamptz; why text; earlier jsonb:='[]'; m crm_fake.inbound;
begin
 -- Same order as everywhere: the phone line comes before the question.
 if exists(select from crm_fake.assistant_requests x where x.tenant_id=w and x.id=request and x.kind='reply') then perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update; end if;
 select * into q from crm_fake.assistant_requests x where x.tenant_id=w and x.id=request and (x.state='waiting' and x.next_at<=clock_timestamp() or x.state='working' and x.leased_until<clock_timestamp()) for update skip locked;
 if not found then return null; end if;
 s:=crm_fake.assistant_set(w);
 if exists(select from public.tenants t where t.id=w and t.closed_at is not null) or (q.kind<>'test' and s.mode='off') then perform crm_fake.assistant_done(w,q.id,'dropped','switched_off'); return null; end if;
 if q.kind='reply' then
   why:=crm_fake.reply_stop(w,q);
   if why is not null then perform crm_fake.assistant_done(w,q.id,'dropped',why); return null; end if;
   why:=case when q.created_at<clock_timestamp()-interval '1 hour' then 'late' when q.attempts>=3 then 'trouble' else crm_fake.reply_limit(w,s,q.thread_id) end;
   if why is not null then perform crm_fake.hand_over(w,q,why); return null; end if;
 elsif q.attempts>=3 or q.created_at<clock_timestamp()-interval '10 minutes' then perform crm_fake.assistant_done(w,q.id,'failed','trouble'); return null; end if;
 if q.thread_id is not null then
   select coalesce(jsonb_agg(jsonb_build_object('from',c.who,'text',c.body) order by c.at),'[]'),min(c.at) into messages,about from crm_fake.chat_words(w,q.thread_id,case when q.kind='summary' then 40 else 12 end,500) c;
   -- Since a person or an answer of the assistant last wrote, or since somebody switched it on again. The fixed message is no reply, and an automation has not read anything.
   select greatest(max(o.created_at) filter(where o.created_by is not null or o.assistant),(select x.listen_at from crm_fake.assistant_chats x where x.tenant_id=w and x.thread_id=q.thread_id)),max(o.created_at) into since,answered
    from crm_fake.outbound_intents o where o.tenant_id=w and o.thread_id=q.thread_id and o.state<>'cancelled' and not exists(select from crm_fake.assistant_requests x where x.tenant_id=w and x.thread_id=q.thread_id and x.told=o.id);
   answered:=greatest(since,answered);
   select coalesce(array_agg(c.body order by c.at desc),'{}') into recent from (select * from crm_fake.chat_words(w,q.thread_id,80,4096) x where x.who='customer' and (since is null or x.at>since) order by x.at desc limit 40) c;
   if q.kind<>'summary' then
     if q.message_id is null then select i.id into q.message_id from crm_fake.messages x join crm_fake.inbound i on i.tenant_id=x.tenant_id and i.id=x.inbound_id where x.tenant_id=w and x.thread_id=q.thread_id and i.kind='text' order by least(i.occurred_at,i.received_at) desc,i.id desc limit 1; end if;
     select * into m from crm_fake.inbound i where i.tenant_id=w and i.id=q.message_id;
     if not found or m.body in ('[removed]','[erased]') then perform crm_fake.assistant_done(w,q.id,'failed','no_message'); return null; end if;
     about:=least(m.occurred_at,m.received_at); asked:=left(m.body,1000);
     if not m.body=any(recent) then recent:=m.body||recent; end if;
     -- "Hello?" after a question still means the question.
     if cardinality(crm_fake.words_of(asked))=0 then select left(r,1000) into asked from unnest(recent) with ordinality x(r,n) where cardinality(crm_fake.words_of(r))>0 order by n limit 1; asked:=coalesce(asked,left(m.body,1000)); end if;
     if q.kind='reply' then
       select coalesce(jsonb_agg(case when z.n<=3 then jsonb_build_object('question',left(z.body,1000),'parts',crm_fake.find_parts(w,crm_fake.words_of(left(z.body,1000)),'{}')) else '{"question":"","parts":[]}' end order by z.n),'[]') into earlier
        from (select c.body,row_number() over(order by c.at desc) as n from crm_fake.chat_words(w,q.thread_id,80,4096) c where c.who='customer' and (answered is null or c.at>answered) and c.at>s.answers_at and c.body<>m.body and left(c.body,1000)<>asked and cardinality(crm_fake.words_of(c.body))>0) z where z.n<=4;
     end if;
   elsif messages='[]' then perform crm_fake.assistant_done(w,q.id,'failed','no_message'); return null; end if;
 else asked:=q.question; recent:=array[q.question]; messages:='[]'; about:=q.created_at; end if;
 parts:=case when q.kind='summary' then '[]' else crm_fake.find_parts(w,crm_fake.words_of(asked),q.skip) end;
 update crm_fake.assistant_requests x set state='working',token=claim,leased_until=clock_timestamp()+interval '60 seconds',attempts=x.attempts+1,message_id=q.message_id,question=asked,about_at=about,
   given=(select coalesce(array_agg((p->>'id')::uuid),'{}') from jsonb_array_elements(parts) p),digests=(select coalesce(jsonb_object_agg(p->>'id',p->>'digest'),'{}') from jsonb_array_elements(parts) p) where x.tenant_id=w and x.id=q.id;
 return jsonb_build_object('token',claim,'kind',q.kind,'lang',q.lang,'brand',s.brand,'question',coalesce(asked,''),'recent',to_jsonb(coalesce(recent,'{}')),'messages',messages,'parts',parts,
  'customer',case when q.kind='summary' then (select l.name from crm_fake.threads h join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id where h.tenant_id=w and h.id=q.thread_id) end,
  'file',q.message_id is not null and exists(select from crm_fake.chat_files f left join crm_fake.inbound i on i.tenant_id=f.tenant_id and i.id=f.id where f.tenant_id=w and f.thread_id=q.thread_id and (f.id=q.message_id or q.kind='reply' and i.received_at>s.answers_at and (since is null or i.received_at>since))),
  'earlier',earlier,
  'before',case when q.kind='reply' then crm_fake.last_sources(w,q.thread_id) else '[]' end);
end $$;
-- Something went wrong while working. It is tried again a little later, three times at most.
create function crm_fake.fail_question(w uuid,request uuid,claim uuid) returns void language sql set search_path='' as $$
 update crm_fake.assistant_requests x set state='waiting',token=null,leased_until=null,attempts=x.attempts+(claim is null)::integer,next_at=clock_timestamp()+make_interval(secs=>3*greatest(x.attempts,1))
 where x.tenant_id=w and x.id=request and (claim is null and x.state='waiting' or x.token=claim and x.state='working')
$$;
-- The database looks at the sources once more: they must be among those given, and still switched on in this workspace.
create function crm_fake.finish_question(w uuid,request uuid,claim uuid,result jsonb) returns text language plpgsql set search_path='' as $$
declare q crm_fake.assistant_requests; found_in jsonb; picked uuid[]; text_of text:=result->>'answer'; why text:=left(coalesce(result->>'reason','trouble'),40);
begin
 if exists(select from crm_fake.assistant_requests x where x.tenant_id=w and x.id=request and x.kind='reply') then perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update; end if;
 select * into q from crm_fake.assistant_requests x where x.tenant_id=w and x.id=request for update;
 if not found or claim is null or q.token is distinct from claim or q.state<>'working' then return 'stale'; end if;
 update crm_fake.assistant_requests x set provider=left(result->>'provider',40),tokens_in=(result->>'tokens_in')::integer,tokens_out=(result->>'tokens_out')::integer where x.tenant_id=w and x.id=q.id;
 if q.kind='reply' then why:=coalesce(crm_fake.reply_stop(w,q),why); if crm_fake.reply_stop(w,q) is not null then perform crm_fake.assistant_done(w,q.id,'dropped',why); return 'dropped'; end if; end if;
 if result->>'state' is distinct from 'answer' then
   if q.kind='reply' then perform crm_fake.hand_over(w,q,why); else perform crm_fake.assistant_done(w,q.id,'handed',why); end if;
   return 'handed';
 end if;
 select coalesce(array_agg((x#>>'{}')::uuid),'{}') into picked from jsonb_array_elements(result->'sources') x;
 if text_of is null or length(text_of) not between 1 and 1000 or not picked<@q.given or (q.kind<>'summary' and cardinality(picked)=0) then
   if q.kind='reply' then perform crm_fake.hand_over(w,q,'check_sources'); else perform crm_fake.assistant_done(w,q.id,'handed','check_sources'); end if;
   return 'handed';
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('kind',k.kind,'title',k.title)),'[]') into found_in from crm_fake.known_parts(w) k where k.id=any(picked) and k.digest=q.digests->>k.id::text;
 -- Somebody changed or switched off a source meanwhile, a price or the stock too, or added words that must not be said. The question is worked on again with what is there now.
 if jsonb_array_length(found_in)<>cardinality(picked) or q.kind<>'summary' and crm_fake.says_never(w,text_of) then perform crm_fake.fail_question(w,q.id,claim); return 'again'; end if;
 update crm_fake.assistant_requests x set answer=text_of,used=picked,sources=found_in,other=coalesce(result->'other'='true'::jsonb,false) where x.tenant_id=w and x.id=q.id returning * into q;
 if q.kind='reply' then return crm_fake.send_answer(w,q,coalesce(result->'repeated'='true'::jsonb,false)); end if;
 perform crm_fake.assistant_done(w,q.id,'done',null);
 return 'done';
end $$;

create function public.assistant_page(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s crm_fake.assistant_settings; t public.tenants; me uuid:=auth.uid();
begin
 perform public.require_marketer(workspace);
 s:=crm_fake.assistant_set(workspace); select * into t from public.tenants where id=workspace;
 return jsonb_build_object('mode',s.mode,'version',s.version,'brand',s.brand,'brand_version',s.brand_version,'name',t.name,'keep_days',t.keep_days,
  'setup',jsonb_build_object('person',s.person,'cap',s.cap,'hours',s.hours,'opens',s.opens,'closes',s.closes,'notice',s.notice),
  -- False while it is set to answer: the workspace is paused, or the person left.
  'answers',crm_fake.assistant_answers(workspace),'person_ok',s.person is null or crm_fake.can_take_over(workspace,s.person),
  'people',(select coalesce(jsonb_agg(jsonb_build_object('id',m.user_id,'name',u.email) order by u.email),'[]') from public.memberships m join auth.users u on u.id=m.user_id where m.tenant_id=workspace and crm_fake.can_take_over(workspace,m.user_id)),
  'size',(select coalesce(sum(octet_length(e.title)+octet_length(e.body)),0) from crm_fake.assistant_entries e where e.tenant_id=workspace),
  'entries',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'title',e.title,'preview',left(e.body,300),'on',e.shown,'version',e.version,'state',e.state,'problem',e.problem,'cut',e.cut,'pages',e.pages,'format',e.format,
    'held',(select count(*) from crm_fake.assistant_parts p where p.tenant_id=workspace and p.entry_id=e.id and p.held)) order by e.created_at desc,e.id),'[]') from crm_fake.assistant_entries e where e.tenant_id=workspace));
end $$;
-- Customers' words, so a manager sees only what belongs to chats they may open.
create function public.assistant_activity(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
 perform public.require_marketer(workspace);
 return (with mine as materialized(select h.id,l.name from crm_fake.threads h left join public.leads l on l.tenant_id=h.tenant_id and l.id=h.lead_id
   where h.tenant_id=workspace and h.id in (select x.thread_id from crm_fake.assistant_requests x where x.tenant_id=workspace) and crm_fake.sender_allowed(workspace,h.id,me)),
  asked as materialized(select q.*,m.name from crm_fake.assistant_requests q join mine m on m.id=q.thread_id where q.tenant_id=workspace and q.kind in ('suggest','reply')),
  week as (select * from asked a where a.created_at>clock_timestamp()-interval '7 days')
  select jsonb_build_object(
   'answered',(select count(*) from week where kind='reply' and state='done'),'handed',(select count(*) from week where kind='reply' and state='handed'),
   'suggested',(select count(*) from week where kind='suggest' and state='done'),'used',(select count(*) from week where kind='suggest' and used_at is not null),'edited',(select count(*) from week where edited),
   'tokens',(select coalesce(sum(coalesce(x.tokens_in,0)+coalesce(x.tokens_out,0)),0) from crm_fake.assistant_requests x where x.tenant_id=workspace and x.provider='practice' and x.created_at>clock_timestamp()-interval '7 days'),
   'questions',(select coalesce(jsonb_agg(to_jsonb(z)-'last' order by z.n desc,z.last desc,z.id),'[]') from (select (array_agg(a.id order by a.created_at desc,a.id))[1] as id,(array_agg(a.question order by a.created_at desc,a.id))[1] as question,count(distinct a.thread_id) as n,max(a.created_at) as last
     from asked a where a.state='handed' and a.reason in ('no_source','two_misses') and not a.settled and a.question<>'' group by crm_fake.words_of(a.question) order by 3 desc,4 desc limit 10) z),
   'recent',(select coalesce(jsonb_agg(to_jsonb(y) order by y.at desc,y.id),'[]') from (select a.id,a.kind,a.state,a.reason,a.question,a.answer,a.sources,a.created_at as at,a.name,a.used_at is not null as used,a.edited from asked a
     where a.state in ('done','handed','dropped','failed') order by a.created_at desc,a.id limit 20) y)));
end $$;
-- Taught, or not worth an answer: gone from the list, with every other time it was asked.
create function public.settle_question(workspace uuid,request uuid) returns void language plpgsql security definer set search_path='' as $$
declare q crm_fake.assistant_requests;
begin
 perform public.require_marketer(workspace);
 select * into q from crm_fake.assistant_requests x where x.tenant_id=workspace and x.id=request;
 if not found or q.thread_id is null or not crm_fake.sender_allowed(workspace,q.thread_id,auth.uid()) then raise insufficient_privilege; end if;
 perform 1 from crm_fake.assistant_requests x where x.tenant_id=workspace and x.state='handed' and not x.settled and crm_fake.words_of(x.question)=crm_fake.words_of(q.question) order by x.id for update;
 update crm_fake.assistant_requests x set settled=true where x.tenant_id=workspace and x.state='handed' and not x.settled and crm_fake.words_of(x.question)=crm_fake.words_of(q.question);
end $$;

-- Questions, answers and summaries are about a person. They follow the chat when leads are merged, and go when the person is erased.
create function crm_fake.forget_assistant() returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- In the order of their IDs, as everywhere else, so two of these never block each other.
 perform 1 from crm_fake.assistant_requests q where q.tenant_id=new.tenant_id and q.thread_id=new.id order by q.id for update;
 delete from crm_fake.assistant_requests where tenant_id=new.tenant_id and thread_id=new.id;
 return new;
end $$;
create trigger forget_assistant after update of lead_id on crm_fake.threads for each row when (old.lead_id is not null and new.lead_id is null) execute function crm_fake.forget_assistant();
create or replace function crm_fake.assistant_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('at',q.created_at,'kind',q.kind,'question',q.question,'answer',q.answer,'state',q.state,'reason',q.reason,'sources',q.sources) order by q.created_at,q.id),'[]')
 from crm_fake.threads h join crm_fake.assistant_requests q on q.tenant_id=h.tenant_id and q.thread_id=h.id where h.tenant_id=w and h.lead_id=lead
$$;
create or replace function crm_fake.tidy_assistant() returns integer language plpgsql set search_path='' as $$
declare n integer;
begin
 delete from crm_fake.assistant_requests q where (q.tenant_id,q.id) in (select x.tenant_id,x.id from public.tenants t join crm_fake.assistant_requests x on x.tenant_id=t.id
   where x.about_at<clock_timestamp()-make_interval(days=>t.keep_days) or x.kind='test' and x.created_at<clock_timestamp()-interval '1 day' order by x.id limit 500 for update of x skip locked);
 get diagnostics n=row_count;
 return n;
end $$;

do $$ declare f text; begin
 foreach f in array array['save_assistant_brand(uuid,integer,jsonb)','save_knowledge(uuid,uuid,integer,text,text,text)','add_knowledge_file(uuid,uuid,text,text)','switch_knowledge(uuid,uuid,integer,boolean)','remove_knowledge(uuid,uuid,integer)',
  'read_knowledge(uuid,uuid)','ask_assistant(uuid,uuid,uuid,text,text,text,uuid)','assistant_result(uuid,uuid)','use_suggestion(uuid,uuid)','assistant_page(uuid)','assistant_activity(uuid)','settle_question(uuid,uuid)'] loop
   execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
