-- Insurance and loans (ADR 014): plans by partner company, policies and their renewals on the memberships of 104, and applications sent to several companies.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','vehicles','packages','rooms','visits','drives','tables','filings','memberships','quotes','bookings','jobs','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,k.key,true,k.at from public.tenants t cross join (values('filings',0),('memberships',1),('payments',2)) k(key,at) where t.closed_at is null and t.category='finance' on conflict do nothing;
alter table crm_fake.plans add column company text check(length(company) between 1 and 60 and company !~ '[[:cntrl:]]'), add column papers jsonb not null default '[]' check(jsonb_typeof(papers)='array' and jsonb_array_length(papers)<=20);
drop index crm_fake.plans_named; create unique index plans_named on crm_fake.plans(tenant_id,lower(coalesce(company,'')),lower(name));
alter table crm_fake.passes add column company text, add column number text check(length(number) between 1 and 40 and number !~ '[[:cntrl:]]');
alter table crm_fake.pass_events drop constraint pass_events_kind_check, add constraint pass_events_kind_check check(kind in ('started','month','half','soon','last','ended'));
-- papers: [{name,got}]. tries: one entry for each company, [{id,company,plan,state,reference,day}]. Only ticks and states are kept, never a document.
create table crm_fake.filings(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, purpose text not null check(length(purpose) between 1 and 80 and purpose !~ '[[:cntrl:]]'), amount bigint check(amount between 1 and 100000000000000),
 papers jsonb not null default '[]', tries jsonb not null default '[]', note text check(length(note) between 1 and 300), state text not null default 'open' check(state in ('open','done','closed')),
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), changed_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index filings_lead on crm_fake.filings(tenant_id,lead_id); create index filings_when on crm_fake.filings(tenant_id,state,changed_at desc,id);
alter table crm_fake.filings enable row level security; revoke all on crm_fake.filings from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.filings for each row execute function public.refuse_closed();
create trigger section_open before insert on crm_fake.filings for each row execute function crm_fake.refuse_hidden('filings');
create function crm_fake.release_filings() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.filings set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.filings where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_filings before delete on public.leads for each row execute function crm_fake.release_filings();
-- A clean list of paper names, or an error: up to 20, each once.
create function crm_fake.paper_names(list jsonb) returns text[] language plpgsql immutable set search_path='' as $$
declare names text[];
begin
 if list is null or jsonb_typeof(list)<>'array' or jsonb_array_length(list)>20 or exists(select from jsonb_array_elements(list) v where jsonb_typeof(v)<>'string') then raise invalid_parameter_value; end if;
 select coalesce(array_agg(btrim(v.t) order by v.n),'{}') into names from jsonb_array_elements_text(list) with ordinality v(t,n);
 if exists(select from unnest(names) x where x='' or not crm_fake.plain(x,60)) or (select count(distinct lower(x)) from unnest(names) x)<>cardinality(names) then raise invalid_parameter_value; end if;
 return names;
end $$;
create function crm_fake.filing_row(f crm_fake.filings) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',f.id,'version',f.version,'number',f.number,'lead',f.lead_id,'lead_name',l.name,'phone',l.phone,'purpose',f.purpose,'amount',f.amount,'papers',f.papers,'tries',f.tries,'note',f.note,'state',f.state) from public.leads l where l.tenant_id=f.tenant_id and l.id=f.lead_id
$$;
create function crm_fake.filings_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',f.number,'purpose',f.purpose,'amount_paise',f.amount,'currency','INR','papers',f.papers,'companies',f.tries,'note',f.note,'state',f.state,'created_at',f.created_at) order by f.number),'[]') from crm_fake.filings f where f.tenant_id=w and f.lead_id=lead
$$;
create function public.list_filings(workspace uuid,filing_tab text,search text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare words text:=lower(btrim(coalesce(search,'')));
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if filing_tab is null or filing_tab not in ('papers','sent','approved','closed') or skip is null or skip not between 0 and 100000 or length(words)>60 then raise invalid_parameter_value; end if;
 return (with mine as materialized(select f as filing,f.id,f.changed_at,case when f.state<>'open' then 'closed' when exists(select from jsonb_array_elements(f.tries) t where t->>'state'='approved') then 'approved' when exists(select from jsonb_array_elements(f.tries) t where t->>'state' in ('sent','question')) then 'sent' else 'papers' end as part
   from crm_fake.filings f join public.leads l on l.tenant_id=f.tenant_id and l.id=f.lead_id and public.visible_lead(workspace,l.assigned) where f.tenant_id=workspace and (words='' or strpos(lower(concat_ws(' ',l.name,l.phone,f.purpose,'#'||f.number,f.tries::text)),words)>0))
  select jsonb_build_object('counts',jsonb_build_object('papers',count(*) filter(where m.part='papers'),'sent',count(*) filter(where m.part='sent'),'approved',count(*) filter(where m.part='approved'),'closed',count(*) filter(where m.part='closed')),
   'filings',(select coalesce(jsonb_agg(crm_fake.filing_row(t.filing) order by t.changed_at desc,t.id),'[]') from (select z.* from mine z where z.part=filing_tab order by z.changed_at desc,z.id offset skip limit 21) t)) from mine m);
end $$;
create function public.lead_filings(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.filing_row(f) order by f.changed_at desc,f.id),'[]') from (select x.* from crm_fake.filings x where x.tenant_id=workspace and x.lead_id=lead order by x.changed_at desc,x.id limit 100) f);
end $$;
-- Locks the lead, then the application, and answers with it. Everything that changes one starts here.
create function crm_fake.own_filing(workspace uuid,filing uuid,expected integer) returns crm_fake.filings language plpgsql security definer set search_path='' as $$
declare person uuid; f crm_fake.filings;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.filings x where x.tenant_id=workspace and x.id=filing;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,person);
 select * into f from crm_fake.filings x where x.tenant_id=workspace and x.id=filing for update;
 if f.id is null or f.lead_id<>person or expected is null or f.version<>expected or not crm_fake.section_on(workspace,'filings') then raise exception 'refresh_required'; end if;
 return f;
end $$;
create function crm_fake.filing_note(f crm_fake.filings,words text) returns void language sql set search_path='' as $$
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(f.tenant_id,f.lead_id,auth.uid(),'details',words||': #'||f.number||' '||f.purpose)
$$;
-- needs: the papers it waits for. A paper that stays on the list keeps its tick.
create function public.save_filing(workspace uuid,filing uuid,expected integer,lead uuid,purpose text,filing_amount bigint,needs jsonb,note text) returns void language plpgsql security definer set search_path='' as $$
declare f crm_fake.filings; clean text:=btrim(purpose); words text:=nullif(btrim(note,E' \t\r\n'),''); names text[]; list jsonb;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if expected is null then perform public.require_lead_editor(workspace,lead); else f:=crm_fake.own_filing(workspace,filing,expected); if f.lead_id<>lead or f.state<>'open' then raise exception 'refresh_required'; end if; end if;
 if filing is null or clean is null or clean='' or not crm_fake.plain(clean,80) or filing_amount not between 1 and 100000000000000 or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]' then raise invalid_parameter_value; end if;
 names:=crm_fake.paper_names(needs);
 select coalesce(jsonb_agg(jsonb_build_object('name',n.name,'got',coalesce((select (p->>'got')::boolean from jsonb_array_elements(f.papers) p where lower(p->>'name')=lower(n.name)),false)) order by n.at),'[]') into list from unnest(names) with ordinality n(name,at);
 if expected is null then
  perform pg_advisory_xact_lock(7114,hashtext(workspace::text));
  select * into f from crm_fake.filings x where x.tenant_id=workspace and x.id=filing;
  if f.id is not null then
   if f.version=0 and f.created_by=auth.uid() and (f.lead_id,f.purpose,f.amount,f.papers,f.note) is not distinct from (lead,clean,filing_amount,list,words) then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.filings x where x.tenant_id=workspace and x.lead_id=lead)>=100 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.filings(tenant_id,id,number,lead_id,purpose,amount,papers,note,created_by) values(workspace,filing,(select coalesce(max(x.number),0)+1 from crm_fake.filings x where x.tenant_id=workspace),lead,clean,filing_amount,list,words,auth.uid()) returning * into f;
  perform crm_fake.filing_note(f,'Company application started');
 else
  update crm_fake.filings x set purpose=clean,amount=filing_amount,papers=list,note=words,version=x.version+1,changed_at=clock_timestamp() where x.tenant_id=workspace and x.id=filing;
 end if;
end $$;
create function public.tick_filing(workspace uuid,filing uuid,expected integer,paper text,got boolean) returns void language plpgsql security definer set search_path='' as $$
declare f crm_fake.filings:=crm_fake.own_filing(workspace,filing,expected);
begin
 if got is null or f.state<>'open' or not exists(select from jsonb_array_elements(f.papers) p where p->>'name'=paper) then raise exception 'refresh_required'; end if;
 update crm_fake.filings x set papers=(select jsonb_agg(case when p.v->>'name'=paper then jsonb_build_object('name',paper,'got',got) else p.v end order by p.n) from jsonb_array_elements(f.papers) with ordinality p(v,n)),version=x.version+1,changed_at=clock_timestamp() where x.tenant_id=workspace and x.id=filing;
end $$;
-- One company of this application: added when it is new, changed when it is there, taken out with the state 'remove'.
create function public.save_try(workspace uuid,filing uuid,expected integer,company_try uuid,filing_company text,plan_name text,try_state text,reference text) returns void language plpgsql security definer set search_path='' as $$
declare f crm_fake.filings:=crm_fake.own_filing(workspace,filing,expected); firm text:=btrim(filing_company); scheme text:=nullif(btrim(plan_name),''); ref text:=nullif(btrim(reference),''); old jsonb; entry jsonb; list jsonb;
begin
 if f.state<>'open' then raise exception 'refresh_required'; end if;
 select t into old from jsonb_array_elements(f.tries) t where t->>'id'=company_try::text;
 if company_try is null or try_state is null or try_state not in ('ready','sent','question','approved','refused','remove') or try_state='remove' and old is null then raise invalid_parameter_value; end if;
 if try_state='remove' then select coalesce(jsonb_agg(t.v order by t.n),'[]') into list from jsonb_array_elements(f.tries) with ordinality t(v,n) where t.v->>'id'<>company_try::text; firm:=old->>'company';
 else
  if firm is null or firm='' or not crm_fake.plain(firm,60) or scheme is not null and not crm_fake.plain(scheme,60) or ref is not null and not crm_fake.plain(ref,40) or old is null and jsonb_array_length(f.tries)>=10 then raise invalid_parameter_value; end if;
  entry:=jsonb_build_object('id',company_try,'company',firm,'plan',scheme,'state',try_state,'reference',ref,'day',case when old->>'state'=try_state then old->>'day' else crm_fake.today(workspace)::text end);
  if old is null then list:=f.tries||jsonb_build_array(entry); else select jsonb_agg(case when t.v->>'id'=company_try::text then entry else t.v end order by t.n) into list from jsonb_array_elements(f.tries) with ordinality t(v,n); end if;
 end if;
 update crm_fake.filings x set tries=list,version=x.version+1,changed_at=clock_timestamp() where x.tenant_id=workspace and x.id=filing;
 if old->>'state' is distinct from try_state then
  insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,f.lead_id,auth.uid(),'details',case try_state when 'ready' then 'Company added: ' when 'sent' then 'Sent to the company: ' when 'question' then 'The company asks for more: ' when 'approved' then 'Approved by the company: ' when 'refused' then 'Refused by the company: ' else 'Company taken out: ' end||firm||' · #'||f.number);
 end if;
end $$;
create function public.move_filing(workspace uuid,filing uuid,expected integer,filing_state text) returns void language plpgsql security definer set search_path='' as $$
declare f crm_fake.filings:=crm_fake.own_filing(workspace,filing,expected);
begin
 if filing_state is null or filing_state not in ('open','done','closed') or filing_state=f.state or f.state<>'open' and filing_state<>'open' or filing_state='done' and not exists(select from jsonb_array_elements(f.tries) t where t->>'state'='approved') then raise invalid_parameter_value; end if;
 update crm_fake.filings x set state=filing_state,version=x.version+1,changed_at=clock_timestamp() where x.tenant_id=workspace and x.id=filing;
 perform crm_fake.filing_note(f,case filing_state when 'done' then 'Company application completed' when 'closed' then 'Company application closed' else 'Company application opened again' end);
end $$;
-- about_papers: asks for what is missing. Otherwise the state at each company.
create function public.send_filing(workspace uuid,thread uuid,request uuid,filing uuid,expected integer,about_papers boolean) returns text language plpgsql security definer set search_path='' as $$
declare f crm_fake.filings; sent text; title text; list text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or filing is null or about_papers is null then raise invalid_parameter_value; end if;
 select x.* into f from crm_fake.filings x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=filing;
 if f.id is null then raise exception 'refresh_required'; end if;
 title:=case when about_papers then 'Papers for application #' else 'Status of application #' end||f.number||': ';
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when starts_with(sent,title) then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if expected is null or f.version<>expected or f.state<>'open' or not crm_fake.section_on(workspace,'filings') then raise exception 'refresh_required'; end if;
 if about_papers then select string_agg('• '||(p.v->>'name'),E'\n' order by p.n) into list from jsonb_array_elements(f.papers) with ordinality p(v,n) where not (p.v->>'got')::boolean;
 else select string_agg('• '||concat_ws(', ',t.v->>'company',t.v->>'plan')||': '||case t.v->>'state' when 'ready' then 'getting ready' when 'sent' then 'sent, waiting for an answer' when 'question' then 'the company asked for more' when 'approved' then 'approved' else 'not approved' end,E'\n' order by t.n) into list from jsonb_array_elements(f.tries) with ordinality t(v,n); end if;
 if list is null then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,title||f.purpose||E'\n'||case when about_papers then E'We still need:\n' else '' end||list||E'\n'||case when about_papers then 'Please ask us how to hand them over. Do not send ID numbers in this chat.' else 'Reply here if you have a question.' end);
end $$;
-- How each company answers, from applications changed in this period.
create function public.filing_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since date;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 since:=crm_fake.today(workspace)-(days-1);
 return (with mine as materialized(select f.id,f.state,f.papers,t.v from crm_fake.filings f join public.leads l on l.tenant_id=f.tenant_id and l.id=f.lead_id and public.visible_lead(workspace,l.assigned) left join lateral jsonb_array_elements(f.tries) t(v) on true where f.tenant_id=workspace)
  select jsonb_build_object('waiting',(select count(distinct m.id) from mine m where m.state='open' and exists(select from jsonb_array_elements(m.papers) p where not (p->>'got')::boolean)),
   'companies',(select coalesce(jsonb_agg(jsonb_build_object('name',x.name,'sent',x.sent,'approved',x.approved,'refused',x.refused) order by x.approved desc,x.sent desc,x.name),'[]') from (select m.v->>'company' as name,count(*) as sent,count(*) filter(where m.v->>'state'='approved') as approved,count(*) filter(where m.v->>'state'='refused') as refused from mine m where m.v->>'state'<>'ready' and (m.v->>'day')::date>=since group by 1 order by 3 desc,2 desc,1 limit 20) x)));
end $$;
-- Policies that end from the last 30 days to a year ahead, with the whole last month, not renewed yet, by month and by company.
create function public.renewals_ahead(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 today:=crm_fake.today(workspace);
 return (with mine as materialized(select p.ends_on,p.price,p.company from crm_fake.passes p join public.leads l on l.tenant_id=p.tenant_id and l.id=p.lead_id and public.visible_lead(workspace,l.assigned) where p.tenant_id=workspace and p.cancelled_at is null and not crm_fake.renewed(p) and p.ends_on between today-30 and (date_trunc('month',today)+interval '13 months')::date-1)
  select jsonb_build_object('months',(select coalesce(jsonb_agg(jsonb_build_object('month',x.month,'n',x.n,'worth',x.worth) order by x.month),'[]') from (select to_char(m.ends_on,'YYYY-MM') as month,count(*) as n,sum(m.price) as worth from mine m where m.ends_on>=today group by 1) x),
   'late',(select jsonb_build_object('n',count(*),'worth',coalesce(sum(m.price),0)) from mine m where m.ends_on<today),
   'companies',(select coalesce(jsonb_agg(jsonb_build_object('name',x.company,'n',x.n,'worth',x.worth) order by x.worth desc,x.company),'[]') from (select m.company,count(*) as n,sum(m.price) as worth from mine m where m.ends_on>=today and m.company is not null group by 1 order by 3 desc,1 limit 20) x)));
end $$;
create function crm_fake.is_finance(w uuid) returns boolean language sql stable set search_path='' as $$ select exists(select from public.tenants t where t.id=w and t.category='finance') $$;
-- Functions of 104, 106 and 112, with companies, policy numbers and earlier reminders added.
drop function public.save_plan(uuid,uuid,integer,text,bigint,integer,text); drop function public.start_pass(uuid,uuid,uuid,uuid,uuid,date);
create or replace function public.list_plans(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',p.name,'price',p.price,'months',p.months,'about',p.about,'company',p.company,'papers',p.papers) order by lower(coalesce(p.company,'')),p.months,lower(p.name),p.id),'[]') from crm_fake.plans p where p.tenant_id=workspace);
end $$;
create or replace function public.save_plan(workspace uuid,plan_id uuid,expected integer,called text,price bigint,months integer,about text,extras jsonb default null) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.plans; clean text:=btrim(called); words text:=nullif(btrim(about),''); firm text; needs jsonb;
begin
 perform public.require_lead_manager(workspace);
 if plan_id is null or clean is null or clean='' or not crm_fake.plain(clean,60) or price is null or price not between 0 and 1000000000000 or months is null or months not between 1 and 60 or length(words)>400 or words ~ '[\x01-\x09\x0b-\x1f\x7f]' then raise invalid_parameter_value; end if;
 -- Older apps do not know about companies and papers: what is there stays.
 if extras is not null then
  if jsonb_typeof(extras)<>'object' then raise invalid_parameter_value; end if;
  firm:=nullif(btrim(extras->>'company'),''); needs:=to_jsonb(crm_fake.paper_names(coalesce(nullif(extras->'papers','null'),'[]')));
  if firm is not null and not crm_fake.plain(firm,60) then raise invalid_parameter_value; end if;
 end if;
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.plans p where p.tenant_id=workspace and p.id=plan_id for update;
 if expected is null then
  -- The same new plan sent again after a lost answer.
  if old.id is not null then if old.version=0 and old.name=clean and old.price=save_plan.price and old.months=save_plan.months and old.about is not distinct from words and old.company is not distinct from firm and old.papers=coalesce(needs,'[]') then return; end if; raise exception 'refresh_required'; end if;
  if (select count(*) from crm_fake.plans p where p.tenant_id=workspace)>=100 then raise program_limit_exceeded; end if;
  insert into crm_fake.plans(tenant_id,id,name,price,months,about,company,papers,created_by) values(workspace,plan_id,clean,save_plan.price,save_plan.months,words,firm,coalesce(needs,'[]'),auth.uid());
 else
  if old.id is null or old.version<>expected then raise exception 'refresh_required'; end if;
  update crm_fake.plans p set name=clean,price=save_plan.price,months=save_plan.months,about=words,company=case when extras is null then p.company else firm end,papers=coalesce(needs,p.papers),version=p.version+1 where p.tenant_id=workspace and p.id=plan_id;
 end if;
end $$;
create or replace function public.start_pass(workspace uuid,pass uuid,lead uuid,plan_id uuid,after_pass uuid,begins date,sold_price bigint default null,policy_number text default null) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.passes; before crm_fake.passes; n crm_fake.plans; day date; made crm_fake.passes; ref text:=nullif(btrim(policy_number),'');
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if after_pass is not null and exists(select from crm_fake.passes x where x.tenant_id=workspace and x.id=after_pass and x.lead_id=lead) then perform crm_fake.stop_pass(workspace,after_pass); end if;
 perform public.require_lead_editor(workspace,lead);
 if pass is null or begins is null or begins not between crm_fake.today(workspace)-1830 and crm_fake.today(workspace)+366 or sold_price not between 0 and 1000000000000 or ref is not null and not crm_fake.plain(ref,40) then raise invalid_parameter_value; end if;
 select * into old from crm_fake.passes x where x.tenant_id=workspace and x.id=pass;
 if old.id is not null then if old.lead_id=lead and old.plan_id is not distinct from start_pass.plan_id and old.renews is not distinct from after_pass and old.created_by=auth.uid() then return; end if; raise exception 'refresh_required'; end if;
 select * into n from crm_fake.plans x where x.tenant_id=workspace and x.id=start_pass.plan_id for share;
 if n.id is null then raise exception 'refresh_required'; end if;
 day:=begins;
 if after_pass is not null then
  select * into before from crm_fake.passes x where x.tenant_id=workspace and x.id=after_pass and x.lead_id=lead for update;
  if before.id is null or before.cancelled_at is not null or crm_fake.renewed(before) then raise exception 'refresh_required'; end if;
  day:=greatest(begins,before.ends_on+1);
 end if;
 if (select count(*) from crm_fake.passes x where x.tenant_id=workspace and x.lead_id=lead)>=100 then raise program_limit_exceeded; end if;
 insert into crm_fake.passes(tenant_id,id,lead_id,plan_id,plan,price,starts_on,ends_on,renews,company,number,created_by) values(workspace,pass,lead,n.id,n.name,coalesce(sold_price,n.price),day,(day+make_interval(months=>n.months))::date-1,after_pass,n.company,ref,auth.uid()) returning * into made;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'details',case when crm_fake.is_finance(workspace) then case when after_pass is null then 'Policy started: ' else 'Policy renewed: ' end when after_pass is null then 'Membership started: ' else 'Membership renewed: ' end||n.name);
 -- One from the past is only written down. It starts no message.
 if made.ends_on>=crm_fake.today(workspace) then perform crm_fake.pass_happened(made,'started'); end if;
end $$;
create or replace function public.cancel_pass(workspace uuid,pass uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare p crm_fake.passes; person uuid; d crm_fake.dues;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.passes x where x.tenant_id=workspace and x.id=pass;
 if person is null then raise exception 'refresh_required'; end if;
 perform crm_fake.stop_pass(workspace,pass);
 perform public.require_lead_editor(workspace,person);
 select * into p from crm_fake.passes x where x.tenant_id=workspace and x.id=pass for update;
 if p.id is null or p.lead_id<>person or expected is null or p.version<>expected or p.cancelled_at is not null then raise exception 'refresh_required'; end if;
 update crm_fake.passes x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=pass;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,person,auth.uid(),'details',case when crm_fake.is_finance(workspace) then 'Policy cancelled: ' else 'Membership cancelled: ' end||p.plan);
 -- Nothing is asked any more. Recorded money stays, for the team to send back.
 select * into d from crm_fake.dues x where x.tenant_id=workspace and x.pass_id=pass and x.kind='collect' and x.cancelled_at is null for update;
 if d.id is not null and crm_fake.due_paid(workspace,d.id)=0 then
  update crm_fake.dues x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=d.id;
  perform crm_fake.due_note(d,'Payment cancelled');
 end if;
end $$;
create or replace function crm_fake.pass_row(p crm_fake.passes) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',p.id,'version',p.version,'lead',p.lead_id,'lead_name',l.name,'plan_id',p.plan_id,'plan',p.plan,'company',p.company,'number',p.number,'price',p.price,'starts_on',p.starts_on,'ends_on',p.ends_on,'days_left',p.ends_on-d.today,'renewed',crm_fake.renewed(p),
  'state',case when p.cancelled_at is not null then 'cancelled' when p.starts_on>d.today then 'ahead' when p.ends_on<d.today then 'ended' when p.ends_on<=d.today+7 then 'ending' else 'running' end,
  'due',f.due,'can_ask',p.cancelled_at is null and p.price>=100 and f.due is null and crm_fake.section_on(p.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=p.tenant_id and x.enabled))
 from public.leads l cross join lateral (select crm_fake.today(p.tenant_id) as today) d
 left join lateral (select crm_fake.due_row(z) as due from crm_fake.dues z where z.tenant_id=p.tenant_id and z.pass_id=p.id and z.kind='collect' and z.cancelled_at is null) f on true
 where l.tenant_id=p.tenant_id and l.id=p.lead_id
$$;
create or replace function crm_fake.passes_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('plan',p.plan,'company',p.company,'number',p.number,'price_paise',p.price,'currency','INR','starts_on',p.starts_on,'ends_on',p.ends_on,'cancelled_at',p.cancelled_at) order by p.starts_on,p.id),'[]') from crm_fake.passes p where p.tenant_id=w and p.lead_id=lead
$$;
create or replace function crm_fake.pass_part(v crm_fake.pass_events,part text,lang text) returns text language sql stable set search_path='' as $$
 select case part when 'plan' then p.plan when 'company' then p.company when 'number' then p.number when 'starts' then crm_fake.day_words(p.starts_on,lang) when 'ends' then crm_fake.day_words(p.ends_on,lang) when 'price' then crm_fake.rupees(coalesce(n.price,p.price)) end
 from crm_fake.passes p left join crm_fake.plans n on n.tenant_id=p.tenant_id and n.id=p.plan_id and v.kind<>'started' where p.tenant_id=v.tenant_id and p.id=v.pass_id
$$;
create or replace function crm_fake.pass_over(w uuid,event uuid) returns boolean language sql stable set search_path='' as $$
 select coalesce((select p.cancelled_at is not null or not crm_fake.section_on(w,'memberships') or v.kind<>'started' and crm_fake.renewed(p)
   or v.kind in ('month','half','soon') and p.ends_on<=crm_fake.today(w) or v.kind='last' and p.ends_on<>crm_fake.today(w)
  from crm_fake.pass_events v join crm_fake.passes p on p.tenant_id=v.tenant_id and p.id=v.pass_id where v.tenant_id=w and v.id=event),false)
$$;
create or replace function crm_fake.pass_reminders(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare c record; p crm_fake.passes; n integer:=0;
begin
 for c in select x.tenant_id,x.id,x.lead_id,s.stage from crm_fake.passes x join public.tenants t on t.id=x.tenant_id and t.closed_at is null
   cross join lateral (select (moment at time zone t.time_zone)::date as today,extract(hour from moment at time zone t.time_zone) as hour) z
   cross join lateral (select case when x.ends_on=z.today then 'last' when x.ends_on>z.today+15 then 'month' when x.ends_on>z.today+7 then 'half' when x.ends_on>z.today then 'soon' else 'ended' end as stage,case when x.ends_on=z.today then x.ends_on when x.ends_on>z.today+15 then x.ends_on-30 when x.ends_on>z.today+7 then x.ends_on-15 when x.ends_on>z.today then x.ends_on-7 else x.ends_on+1 end as begins) s
   where x.cancelled_at is null and x.ends_on between (moment at time zone 'UTC')::date-8 and (moment at time zone 'UTC')::date+31 and z.hour between 9 and 19 and z.today between s.begins and s.begins+6
   and (x.created_at at time zone t.time_zone)::date<=s.begins and x.told is distinct from s.stage and not crm_fake.renewed(x) and crm_fake.section_on(x.tenant_id,'memberships') order by x.ends_on,x.id limit 100 loop
   continue when not crm_fake.take_line(c.tenant_id);
   perform 1 from public.leads l where l.tenant_id=c.tenant_id and l.id=c.lead_id for no key update skip locked;
   continue when not found;
   update crm_fake.passes x set told=c.stage where x.tenant_id=c.tenant_id and x.id=c.id and x.lead_id=c.lead_id and x.cancelled_at is null and x.told is distinct from c.stage and not crm_fake.renewed(x) returning * into p;
   continue when not found;
   perform crm_fake.pass_happened(p,c.stage); n:=n+1;
 end loop;
 return n;
end $$;
create or replace function crm_fake.valid_graph(w uuid, graph jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created','tag','due','schedule','form','cart','order','visit','payment','own','application','membership'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 if t->>'type'='tag' and not coalesce(length(btrim(t->>'tag')) between 1 and 30 and t->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
 if t->>'type'='form' and nullif(t->>'form','') is not null and not exists(select from crm_fake.ad_forms f where f.tenant_id=w and f.id::text=t->>'form') then return false; end if;
 if t->>'type'='order' and nullif(t->>'status','') is not null and t->>'status' not in ('new','confirmed','packed','shipped','delivered','cancelled','returned','return_asked','return_approved','return_picked','return_received','return_refunded','return_exchanged','return_refused') then return false; end if;
 if t->>'type'='visit' and nullif(t->>'status','') is not null and t->>'status' not in ('booked','moved','soon','done','missed','cancelled','back') then return false; end if;
 if t->>'type'='visit' and t->>'status'='back' and t->>'meeting' is distinct from 'appointment' then return false; end if;
 if t->>'type'='payment' and nullif(t->>'status','') is not null and t->>'status' not in ('soon','today','overdue','received','refunded') then return false; end if;
 -- meeting: calls have their own automations. Without it, visits only, as before.
 if t->>'type'='visit' and nullif(t->>'meeting','') is not null and t->>'meeting' not in ('visit','call','appointment') then return false; end if;
 -- Always one moment: a paper reminder and news about a step never share a message.
 if t->>'type'='membership' and not coalesce(t->>'status' in ('started','month','half','soon','last','ended'),false) then return false; end if;
 if t->>'type'='application' and not coalesce(t->>'status' in ('papers','applied','documents','offered','enrolled','refused','withdrawn'),false) then return false; end if;
 -- section: one the company built. status: the step an entry reaches, or empty for any.
 if t->>'type'='own' and not exists(select from crm_fake.custom_sections c where c.tenant_id=w and c.id::text=t->>'section' and (nullif(t->>'status','') is null or exists(select from jsonb_array_elements(c.steps) p where p->>'id'=t->>'status'))) then return false; end if;
 if t->>'type'='schedule' then
   if jsonb_typeof(t->'days') is distinct from 'array' or not coalesce(jsonb_typeof(t->'hour')='number' and t->>'hour' ~ '^([0-9]|1[0-9]|2[0-3])$',false) then return false; end if;
   if jsonb_array_length(t->'days') not between 1 and 7 or exists(select from jsonb_array_elements(t->'days') d where jsonb_typeof(d)<>'number' or d#>>'{}' !~ '^[1-7]$')
     or (select count(distinct d) from jsonb_array_elements(t->'days') d)<>jsonb_array_length(t->'days') then return false; end if;
   if t->>'stage' is not null and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
   if t->>'tag' is not null and (length(t->>'tag')>30 or t->>'tag' ~ '[[:cntrl:]]') then return false; end if;
 end if;
 for s in select value from jsonb_array_elements(graph->'steps') loop
   n:=n+1;
   if jsonb_typeof(s)<>'object' or not coalesce(s->>'id' ~ '^[a-z0-9]{1,20}$',false) or s->>'id' in ('next','end') or s->>'id'=any(ids) then return false; end if;
   ids:=ids||(s->>'id');
   -- Where a step goes next, and where it sits on the drag-and-drop page. Both are optional.
   if s ? 'go' and (jsonb_typeof(s->'go')<>'string' or crm_fake.jump(graph,n,s->>'go')=0) then return false; end if;
   if (s ? 'x' or s ? 'y') and not coalesce(jsonb_typeof(s->'x')='number' and jsonb_typeof(s->'y')='number'
     and (s->>'x')::numeric between 0 and 20000 and (s->>'y')::numeric between 0 and 20000,false) then return false; end if;
   case s->>'type'
   when 'message','ask' then
     if not coalesce(length(btrim(s->>'text')) between 1 and 1000,false) or regexp_replace(s->>'text','\{\{name\}\}','','g') ~ '\{\{|\}\}' then return false; end if;
     if s->>'type'='ask' then
       if jsonb_typeof(s->'options') is distinct from 'array' or jsonb_array_length(s->'options') not between 1 and 10 then return false; end if;
       labels:='{}';
       for o in select value from jsonb_array_elements(s->'options') loop
         if not coalesce(length(btrim(o->>'label')) between 1 and 24,false) or lower(btrim(o->>'label'))=any(labels) or crm_fake.jump(graph,n,o->>'go')=0 then return false; end if;
         labels:=labels||lower(btrim(o->>'label'));
       end loop;
     end if;
   when 'condition' then
     if crm_fake.jump(graph,n,s->>'yes')=0 or crm_fake.jump(graph,n,s->>'no')=0 or not coalesce(case s->>'test'
       when 'stage' then exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'value')
       when 'field' then length(s->>'value')<=200 and exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=s->>'field' and not f.archived)
       when 'tag' then length(btrim(s->>'value')) between 1 and 30
       when 'hours' then s->>'value' ~ '^([01]?[0-9]|2[0-3])-([01]?[0-9]|2[0-4])$' end,false) then return false; end if;
   when 'wait' then if not coalesce(s->>'minutes' ~ '^[0-9]{1,5}$' and (s->>'minutes')::integer between 1 and 43200,false) then return false; end if;
   when 'tag' then if not coalesce(length(btrim(s->>'tag')) between 1 and 30 and s->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
   when 'stage' then if not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'stage') then return false; end if;
   when 'task' then if not coalesce(length(btrim(s->>'title')) between 1 and 200 and s->>'title' !~ '[[:cntrl:]]' and s->>'days' ~ '^[0-9]{1,2}$' and (s->>'days')::integer<=30,false) then return false; end if;
   when 'template' then if not crm_fake.valid_template_step(w,s) then return false; end if;
     -- A field used in the message must be in that section.
     if t->>'type'='own' and exists(select from jsonb_each(s->'mapping') m where m.value->>'from'='order' and m.value->>'part' not in ('entry','step','section') and not exists(select from crm_fake.custom_sections c cross join jsonb_array_elements(c.fields) f where c.tenant_id=w and c.id::text=t->>'section' and f->>'id'=m.value->>'part')) then return false; end if;
   when 'assign' then if not coalesce(jsonb_typeof(s->'free')='boolean' and (s->>'agent'='least' or exists(select from public.memberships m where m.tenant_id=w and m.user_id::text=s->>'agent' and m.active and m.role='agent')),false) then return false; end if;
   when 'booking' then if not coalesce(s->>'lang' in ('en','hi'),false) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.valid_template_step(w uuid, s jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare t public.templates; rule jsonb;
begin
 select * into t from public.templates p where p.tenant_id=w and p.id::text=s->>'template' and p.state='approved';
 if not found or jsonb_typeof(s->'mapping') is distinct from 'object' or length((s->'mapping')::text)>8000
   or exists(select from unnest(crm_fake.template_variables(t)) n where not s->'mapping'?n) then return false; end if;
 for rule in select value from jsonb_each(s->'mapping') loop
   if jsonb_typeof(rule)<>'object' or not coalesce(case rule->>'from' when 'name' then true
     when 'text' then jsonb_typeof(rule->'text')='string' and length(btrim(rule->>'text')) between 1 and 200
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','courier','pickup','refund','refund_by','link','day','time','place','address','map','with','service','fee','bring','back','payment','amount','left','date','upi','entry','step','section','student','course','batch','papers','plan','starts','ends','price','company') or coalesce(rule->>'part','') ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or exists(select from crm_fake.offers o where o.tenant_id=w and o.code is not null and 'coupon:'||o.id=rule->>'part')
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
create or replace function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking','courier','pickup','refund','refund_by') when 'cart' then m.value->>'part' in ('items','total','link') or m.value->>'part' ~ '^coupon:' when 'visit' then m.value->>'part' in ('day','time','place','address','map','with','service','fee','bring','back') when 'payment' then m.value->>'part' in ('payment','amount','left','date','upi') when 'application' then m.value->>'part' in ('student','course','batch','papers') when 'membership' then m.value->>'part' in ('plan','starts','ends','price','company','number') when 'own' then m.value->>'part' in ('entry','step','section') or m.value->>'part' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' else false end) then raise invalid_parameter_value; end if;
end $$;
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('vehicles',true,5),('packages',true,6),('rooms',true,7),('visits',true,8),('drives',true,9),('tables',true,10),('filings',true,11),('memberships',true,12),('quotes',true,13),('bookings',true,14),('jobs',true,15),('payments',true,16),('offers',true,17),('products',true,18),('orders',true,19),('ads',false,20),('assistant',false,21)
$$;
create or replace function public.section_use(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object('products',(select count(*) from public.products p where p.tenant_id=workspace and p.parent_id is null),
  'orders',(select count(*) from public.orders o where o.tenant_id=workspace and o.state not in ('delivered','cancelled','returned')),
  'carts',(select count(*) from crm_fake.carts c where c.tenant_id=workspace and c.state='open'),
  'automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type' in ('cart','order')),
  'forms',(select count(*) from crm_fake.ad_forms a where a.tenant_id=workspace and a.enabled),
  'answers',exists(select from crm_fake.assistant_settings a where a.tenant_id=workspace and a.mode<>'off'),
  'units',(select count(*) from crm_fake.items u where u.tenant_id=workspace and u.kind='unit'),
  'dues',(select count(*) from crm_fake.dues d where d.tenant_id=workspace and d.cancelled_at is null and crm_fake.due_paid(workspace,d.id)<d.amount),
  'visits',(select count(*) from crm_fake.visits a where a.tenant_id=workspace and a.state='planned' and a.ends>clock_timestamp()),
  'visit_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='visit'),
  'due_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='payment'),
  'application_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='application'),
  'offers',(select count(*) from crm_fake.offers o where o.tenant_id=workspace and o.stopped_at is null and o.ends_on>=crm_fake.today(workspace)),
  'applications',(select count(*) from crm_fake.applications a where a.tenant_id=workspace and a.state in ('applied','documents','offered')),
  'courses',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='course'),
  'services',(select count(*) from crm_fake.items c where c.tenant_id=workspace and c.kind='service'),
  'tables',(select count(*) from crm_fake.table_bookings b where b.tenant_id=workspace and b.state in ('planned','seated') and b.day>=crm_fake.today(workspace)),
  'filings',(select count(*) from crm_fake.filings f where f.tenant_id=workspace and f.state='open'),
  'vehicles',(select count(*) from crm_fake.vehicles v where v.tenant_id=workspace),
  'drives',(select count(*) from crm_fake.drives d where d.tenant_id=workspace and d.state='planned' and d.day>=crm_fake.today(workspace)),
  'bookings',(select count(*) from crm_fake.bookings b where b.tenant_id=workspace and (b.state in ('booked','running') or b.state='hold' and b.held_until>clock_timestamp())),
  'stays',(select count(*) from crm_fake.stays s where s.tenant_id=workspace and (s.state in ('booked','arrived') or s.state='hold' and s.held_until>clock_timestamp())),
  'packages',(select count(*) from crm_fake.packages p where p.tenant_id=workspace),
  'jobs',(select count(*) from crm_fake.site_jobs j where j.tenant_id=workspace and j.state in ('planned','on_way','working')),
  'quotes',(select count(*) from crm_fake.quotes q where q.tenant_id=workspace and q.state in ('draft','sent')),
  'memberships',(select count(*) from crm_fake.passes a where a.tenant_id=workspace and a.cancelled_at is null and a.ends_on>=crm_fake.today(workspace)),
  'membership_automations',(select count(*) from public.workflows f join public.workflow_versions v on v.tenant_id=f.tenant_id and v.workflow_id=f.id and v.number=f.published
    where f.tenant_id=workspace and f.enabled and v.graph->'trigger'->>'type'='membership'),
  'people',(select count(*) from crm_fake.people p where p.tenant_id=workspace),
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
create or replace function crm_fake.lead_file(workspace uuid, lead uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare l public.leads;
begin
 select * into l from public.leads where tenant_id=workspace and id=lead;
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object('exported_at',clock_timestamp(),
  'lead',jsonb_build_object('id',l.id,'name',l.name,'phone',l.phone,'source',l.source,'stage',l.stage,'tags',l.tags,'created_at',l.created_at,
    'details',(select coalesce(jsonb_object_agg(coalesce(f.label,d.key),d.value),'{}') from jsonb_each(l.details) d
      left join public.lead_fields f on f.tenant_id=workspace and f.id::text=d.key)),
  'consent',jsonb_build_object('now',public.consent_state(workspace,lead),'history',(select coalesce(jsonb_agg(jsonb_build_object('at',e.at,'action',e.action,'phone',e.phone,'evidence',e.evidence) order by e.seq),'[]')
    from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead)),
  'activity',(select coalesce(jsonb_agg(jsonb_build_object('at',a.at,'kind',a.kind,'text',a.body) order by a.at,a.id),'[]') from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead),
  'deals',(select coalesce(jsonb_agg(jsonb_build_object('title',d.title,'kind',d.kind,'step',d.step,'unit',d.item_id,'amount',d.amount,'currency','INR','state',d.state,'expected',d.expected,'created_at',d.created_at,'closed_at',d.closed_at) order by d.created_at,d.id),'[]') from public.deals d where d.tenant_id=workspace and d.lead_id=lead),
  'follow_ups',(select coalesce(jsonb_agg(jsonb_build_object('title',t.title,'due_at',t.due_at,'done_at',t.done_at) order by t.due_at,t.id),'[]') from public.tasks t where t.tenant_id=workspace and t.lead_id=lead),
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'delivery',m.progress,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,null as progress,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.progress,o.body from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.thread_id is null) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'files',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'at',f.created_at,'name',f.name,'type',f.type,'size',octet_length(f.bytes)) order by f.created_at,f.id),'[]') from crm_fake.threads h join crm_fake.chat_files f on f.tenant_id=h.tenant_id and f.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'delivery',r.progress,'phone',r.phone,'header',crm_fake.template_header(t),'text',r.body,'footer',t.footer) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
    join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id where r.tenant_id=workspace and r.lead_id=lead),
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_filings(uuid,text,text,integer)','lead_filings(uuid,uuid)','save_filing(uuid,uuid,integer,uuid,text,bigint,jsonb,text)','tick_filing(uuid,uuid,integer,text,boolean)','save_try(uuid,uuid,integer,uuid,text,text,text,text)','move_filing(uuid,uuid,integer,text)','send_filing(uuid,uuid,uuid,uuid,integer,boolean)','filing_report(uuid,integer)','renewals_ahead(uuid)','save_plan(uuid,uuid,integer,text,bigint,integer,text,jsonb)','start_pass(uuid,uuid,uuid,uuid,uuid,date,bigint,text)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
