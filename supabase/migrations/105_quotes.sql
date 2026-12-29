-- Quotes for travel, vehicles, services, events and wholesale (ADR 014): lines with a price, versions, and what the customer decided.
-- What was sent never changes: a change after sending is a new version. Totals are counted here, not on the screen.
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','courses','applications','people','services','visits','memberships','quotes','payments','offers','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,k.key,true,k.place from public.tenants t cross join (values('quotes',0),('payments',1)) k(key,place) where t.closed_at is null and t.category in ('travel','auto','services','events','wholesale') on conflict do nothing;
create table crm_fake.quotes(
 tenant_id uuid not null references public.tenants(id), id uuid not null, number bigint not null, lead_id uuid not null, title text not null check(length(title) between 1 and 60 and title=btrim(title) and title !~ '[[:cntrl:]]'),
 state text not null default 'draft' check(state in ('draft','sent','accepted','refused')), n integer not null default 1 check(n between 1 and 50), reason text check(length(reason) between 1 and 200), decided_at timestamptz,
 version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), unique(tenant_id,number), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index quotes_lead on crm_fake.quotes(tenant_id,lead_id); create index quotes_recent on crm_fake.quotes(tenant_id,state,created_at desc,id);
create table crm_fake.quote_versions(
 tenant_id uuid not null, quote_id uuid not null, n integer not null, lines jsonb not null check(jsonb_typeof(lines)='array'), discount bigint not null check(discount>=0), total bigint not null check(total between 0 and 1000000000000),
 note text check(length(note) between 1 and 300), day_plan jsonb not null default '[]' check(jsonb_typeof(day_plan)='array'), valid_until date, sent_at timestamptz, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,quote_id,n), foreign key(tenant_id,quote_id) references crm_fake.quotes(tenant_id,id) on delete cascade);
do $$ declare t text; begin
 foreach t in array array['quotes','quote_versions'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.quotes for each row execute function crm_fake.refuse_hidden('quotes');
create function crm_fake.keep_sent() returns trigger language plpgsql set search_path='' as $$
begin
 if old.sent_at is not null then raise exception 'refresh_required'; end if;
 return new;
end $$;
create trigger keep_sent before update on crm_fake.quote_versions for each row execute function crm_fake.keep_sent();
alter table crm_fake.dues add column quote_id uuid, add foreign key(tenant_id,quote_id) references crm_fake.quotes(tenant_id,id) on delete set null (quote_id);
create index dues_quotes on crm_fake.dues(tenant_id,quote_id) where quote_id is not null;
create function crm_fake.release_quotes() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.quotes set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.quotes where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_quotes before delete on public.leads for each row execute function crm_fake.release_quotes();
-- At most 15 lines and 14 days with these lengths always fit in one WhatsApp message.
create function crm_fake.clean_lines(given jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare x jsonb; all_of jsonb:='[]'; words text;
begin
 if given is null or jsonb_typeof(given)<>'array' or jsonb_array_length(given) not between 1 and 15 then raise invalid_parameter_value; end if;
 for x in select v from jsonb_array_elements(given) v loop
  if jsonb_typeof(x)<>'object' or jsonb_typeof(x->'name') is distinct from 'string' or jsonb_typeof(x->'quantity') is distinct from 'number' or jsonb_typeof(x->'price') is distinct from 'number' or x->>'quantity' !~ '^[1-9][0-9]{0,4}$' or x->>'price' !~ '^[0-9]{1,12}$' then raise invalid_parameter_value; end if;
  words:=btrim(x->>'name'); if words='' or not crm_fake.plain(words,60) then raise invalid_parameter_value; end if;
  all_of:=all_of||jsonb_build_object('name',words,'quantity',(x->>'quantity')::integer,'price',(x->>'price')::bigint);
 end loop;
 return all_of;
end $$;
create function crm_fake.clean_days(given jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare x jsonb; all_of jsonb:='[]';
begin
 if given is null or jsonb_typeof(given)<>'array' or jsonb_array_length(given)>14 then raise invalid_parameter_value; end if;
 for x in select v from jsonb_array_elements(given) v loop
  if jsonb_typeof(x)<>'string' or btrim(x#>>'{}')='' or not crm_fake.plain(btrim(x#>>'{}'),120) then raise invalid_parameter_value; end if;
  all_of:=all_of||to_jsonb(btrim(x#>>'{}'));
 end loop;
 return all_of;
end $$;
create function crm_fake.own_quote(w uuid,quote uuid,expected integer) returns crm_fake.quotes language plpgsql security definer set search_path='' as $$
declare q crm_fake.quotes; person uuid;
begin
 if not crm_fake.shop_member(w) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.quotes x where x.tenant_id=w and x.id=quote;
 if person is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(w,person);
 select * into q from crm_fake.quotes x where x.tenant_id=w and x.id=quote for update;
 if q.id is null or q.lead_id<>person or expected is null or q.version<>expected then raise exception 'refresh_required'; end if;
 return q;
end $$;
create function crm_fake.quote_text(w uuid,quote uuid) returns text language sql stable set search_path='' as $$
 select concat_ws(E'\n','Quote #'||q.number||case when v.n>1 then ' (version '||v.n||')' else '' end,q.title,'',
  (select string_agg(l->>'name'||case when (l->>'quantity')::integer>1 then ' x '||(l->>'quantity') else '' end||': '||crm_fake.rupees((l->>'price')::bigint*(l->>'quantity')::integer),E'\n' order by i) from jsonb_array_elements(v.lines) with ordinality y(l,i)),
  case when v.discount>0 then 'Discount: -'||crm_fake.rupees(v.discount) end,'Total: '||crm_fake.rupees(v.total),
  (select E'\n'||string_agg('Day '||i||': '||d,E'\n' order by i) from jsonb_array_elements_text(v.day_plan) with ordinality y(d,i)),
  case when v.note is not null then E'\n'||v.note end,case when v.valid_until is not null then 'Valid until '||crm_fake.day_words(v.valid_until,'en') end,'Reply here to accept it or to ask for a change.')
 from crm_fake.quotes q join crm_fake.quote_versions v on v.tenant_id=q.tenant_id and v.quote_id=q.id and v.n=q.n where q.tenant_id=w and q.id=quote
$$;
create function crm_fake.quote_row(q crm_fake.quotes) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',q.id,'version',q.version,'number',q.number,'lead',q.lead_id,'lead_name',l.name,'title',q.title,'state',q.state,'reason',q.reason,'n',q.n,'lines',v.lines,'discount',v.discount,'total',v.total,'note',v.note,'day_plan',v.day_plan,'valid_until',v.valid_until,
  'late',q.state in ('draft','sent') and coalesce(v.valid_until<crm_fake.today(q.tenant_id),false),'today',crm_fake.today(q.tenant_id),
  'older',(select coalesce(jsonb_agg(jsonb_build_object('n',o.n,'total',o.total,'sent_at',o.sent_at) order by o.n desc),'[]') from crm_fake.quote_versions o where o.tenant_id=q.tenant_id and o.quote_id=q.id and o.n<q.n),
  'dues',d.dues,'can_ask',q.state='accepted' and v.total>=100 and d.dues='[]' and crm_fake.section_on(q.tenant_id,'payments') and exists(select from crm_fake.payment_accounts x where x.tenant_id=q.tenant_id and x.enabled))
 from crm_fake.quote_versions v join public.leads l on l.tenant_id=q.tenant_id and l.id=q.lead_id
 cross join lateral (select coalesce(jsonb_agg(crm_fake.due_row(z) order by z.due_on,z.id),'[]') as dues from crm_fake.dues z where z.tenant_id=q.tenant_id and z.quote_id=q.id and z.kind='collect' and z.cancelled_at is null) d
 where v.tenant_id=q.tenant_id and v.quote_id=q.id and v.n=q.n
$$;
create function crm_fake.quotes_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('number',q.number,'title',q.title,'state',q.state,'reason',q.reason,'version',v.n,'lines',v.lines,'discount_paise',v.discount,'total_paise',v.total,'currency','INR','note',v.note,'day_plan',v.day_plan,'valid_until',v.valid_until,'sent_at',v.sent_at) order by q.number,v.n),'[]') from crm_fake.quotes q join crm_fake.quote_versions v on v.tenant_id=q.tenant_id and v.quote_id=q.id where q.tenant_id=w and q.lead_id=lead
$$;
create function public.list_quotes(workspace uuid,quote_tab text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if quote_tab is null or quote_tab not in ('open','accepted','refused') or skip is null or skip not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (with mine as materialized(select q as quote,q.id,q.created_at,case when q.state in ('draft','sent') then 'open' else q.state end as part from crm_fake.quotes q join public.leads l on l.tenant_id=q.tenant_id and l.id=q.lead_id and public.visible_lead(workspace,l.assigned) where q.tenant_id=workspace)
  select jsonb_build_object('counts',jsonb_build_object('open',count(*) filter(where m.part='open'),'accepted',count(*) filter(where m.part='accepted'),'refused',count(*) filter(where m.part='refused')),
   'quotes',(select coalesce(jsonb_agg(crm_fake.quote_row(t.quote) order by t.created_at desc,t.id),'[]') from (select z.* from mine z where z.part=quote_tab order by z.created_at desc,z.id offset skip limit 21) t)) from mine m);
end $$;
create function public.lead_quotes(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.quote_row(q) order by q.created_at desc,q.id),'[]') from (select x.* from crm_fake.quotes x where x.tenant_id=workspace and x.lead_id=lead order by x.created_at desc,x.id limit 100) q);
end $$;
-- agreed: the total the person saw. When it differs from what is counted here, nothing is saved.
create function public.save_quote(workspace uuid,quote uuid,expected integer,lead uuid,title text,quote_lines jsonb,discount bigint,note text,day_plan jsonb,valid_until date,agreed bigint) returns void language plpgsql security definer set search_path='' as $$
declare q crm_fake.quotes; v crm_fake.quote_versions; clean text:=btrim(title); words text:=nullif(btrim(note,E' \t\r\n'),''); rows jsonb; plan jsonb; goods numeric; next_number bigint;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 rows:=crm_fake.clean_lines(quote_lines); plan:=crm_fake.clean_days(day_plan);
 select sum((x->>'price')::numeric*(x->>'quantity')::integer) into goods from jsonb_array_elements(rows) x;
 if quote is null or clean is null or clean='' or not crm_fake.plain(clean,60) or length(words)>300 or words ~ '[\u0001-\u0009\u000B-\u001F\u007F]' or discount is null or discount<0 or discount>goods or goods-discount>1000000000000 or agreed is distinct from goods-discount
   or valid_until is not null and valid_until not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 if expected is null then
  perform public.require_lead_editor(workspace,lead);
  select * into q from crm_fake.quotes x where x.tenant_id=workspace and x.id=quote;
  -- The same new quote sent again after a lost answer.
  if q.id is not null then
   select * into v from crm_fake.quote_versions x where x.tenant_id=workspace and x.quote_id=quote and x.n=1;
   if q.version=0 and q.lead_id=lead and q.title=clean and q.created_by=auth.uid() and v.lines=rows and v.discount=save_quote.discount and v.note is not distinct from words and v.day_plan=plan and v.valid_until is not distinct from save_quote.valid_until then return; end if;
   raise exception 'refresh_required';
  end if;
  if (select count(*) from crm_fake.quotes x where x.tenant_id=workspace and x.lead_id=lead)>=100 then raise exception 'too_many' using errcode='54000'; end if;
  perform pg_advisory_xact_lock(7105,hashtext(workspace::text));
  select coalesce(max(x.number),0)+1 into next_number from crm_fake.quotes x where x.tenant_id=workspace;
  insert into crm_fake.quotes(tenant_id,id,number,lead_id,title,created_by) values(workspace,quote,next_number,lead,clean,auth.uid());
  insert into crm_fake.quote_versions(tenant_id,quote_id,n,lines,discount,total,note,day_plan,valid_until) values(workspace,quote,1,rows,save_quote.discount,agreed,words,plan,save_quote.valid_until);
  insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal','Quote made: '||clean||' · '||crm_fake.rupees(agreed));
  return;
 end if;
 q:=crm_fake.own_quote(workspace,quote,expected);
 if q.lead_id is distinct from lead or q.state='accepted' or not crm_fake.section_on(workspace,'quotes') then raise exception 'refresh_required'; end if;
 select * into v from crm_fake.quote_versions x where x.tenant_id=workspace and x.quote_id=quote and x.n=q.n;
 if v.sent_at is null then
  update crm_fake.quote_versions x set lines=rows,discount=save_quote.discount,total=agreed,note=words,day_plan=plan,valid_until=save_quote.valid_until where x.tenant_id=workspace and x.quote_id=quote and x.n=q.n;
 else
  if q.n>=50 then raise exception 'too_many' using errcode='54000'; end if;
  insert into crm_fake.quote_versions(tenant_id,quote_id,n,lines,discount,total,note,day_plan,valid_until) values(workspace,quote,q.n+1,rows,save_quote.discount,agreed,words,plan,save_quote.valid_until);
  insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal','Quote changed: '||clean||' · '||crm_fake.rupees(agreed));
 end if;
 update crm_fake.quotes x set title=clean,n=case when v.sent_at is null then x.n else x.n+1 end,state='draft',reason=null,decided_at=null,version=x.version+1 where x.tenant_id=workspace and x.id=quote;
end $$;
-- decision: sent (given in another way, or a decision taken back), accepted or refused.
create function public.decide_quote(workspace uuid,quote uuid,expected integer,decision text,reason text) returns void language plpgsql security definer set search_path='' as $$
declare q crm_fake.quotes:=crm_fake.own_quote(workspace,quote,expected); why text:=nullif(btrim(reason),'');
begin
 if decision is null or decision not in ('sent','accepted','refused') or decision=q.state or q.state='draft' and decision<>'sent' or why is not null and (decision<>'refused' or not crm_fake.plain(why,200)) then raise invalid_parameter_value; end if;
 -- A payment is already asked: that is settled first.
 if q.state='accepted' and exists(select from crm_fake.dues d where d.tenant_id=workspace and d.quote_id=quote and d.cancelled_at is null) then raise exception 'has_money' using errcode='PY003'; end if;
 if q.state='refused' and decision='accepted' or q.state='accepted' and decision='refused' then raise invalid_parameter_value; end if;
 update crm_fake.quote_versions v set sent_at=clock_timestamp() where v.tenant_id=workspace and v.quote_id=quote and v.n=q.n and v.sent_at is null;
 update crm_fake.quotes x set state=decision,reason=why,decided_at=case when decision<>'sent' then clock_timestamp() end,version=x.version+1 where x.tenant_id=workspace and x.id=quote;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,q.lead_id,auth.uid(),'deal',case decision when 'accepted' then 'Quote accepted: ' when 'refused' then 'Quote refused: ' else 'Quote sent: ' end||q.title);
end $$;
-- A draft nobody has seen can go. One that was sent stays.
create function public.remove_quote(workspace uuid,quote uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform crm_fake.own_quote(workspace,quote,expected);
 if exists(select from crm_fake.quote_versions v where v.tenant_id=workspace and v.quote_id=quote and v.sent_at is not null) then raise invalid_parameter_value; end if;
 delete from crm_fake.quotes q where q.tenant_id=workspace and q.id=quote;
end $$;
create function public.send_quote(workspace uuid,thread uuid,request uuid,quote uuid,expected integer) returns text language plpgsql security definer set search_path='' as $$
declare q crm_fake.quotes; sent text; answer text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or quote is null then raise invalid_parameter_value; end if;
 select x.* into q from crm_fake.quotes x join crm_fake.threads h on h.tenant_id=workspace and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=quote;
 if q.id is null then raise exception 'refresh_required'; end if;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when sent ~ ('^Quote #'||q.number||'[ \n]') then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if expected is null or q.version<>expected or q.state not in ('draft','sent') or not crm_fake.section_on(workspace,'quotes') then raise exception 'refresh_required'; end if;
 -- The message takes its locks before the quote does.
 answer:=public.demo_reply(workspace,thread,request,crm_fake.quote_text(workspace,quote));
 if answer not in ('queued','sent','sending','unknown') then return answer; end if;
 perform 1 from crm_fake.quotes x where x.tenant_id=workspace and x.id=quote and x.version=expected for update;
 if not found then raise exception 'refresh_required'; end if;
 if q.state='draft' then
  update crm_fake.quote_versions v set sent_at=clock_timestamp() where v.tenant_id=workspace and v.quote_id=quote and v.n=q.n;
  update crm_fake.quotes x set state='sent',version=x.version+1 where x.tenant_id=workspace and x.id=quote;
 end if;
 return answer;
end $$;
-- Advance and balance of an accepted quote. The parts always add up to its total.
create function public.quote_dues(workspace uuid,quote uuid,expected integer,due_parts jsonb) returns void language plpgsql security definer set search_path='' as $$
declare q crm_fake.quotes:=crm_fake.own_quote(workspace,quote,expected); due bigint;
begin
 if due_parts is null or jsonb_typeof(due_parts)<>'array' or jsonb_array_length(due_parts) not between 1 and 12 then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(due_parts) x join crm_fake.dues d on d.tenant_id=workspace and d.id::text=x->>'id' and d.quote_id=quote) then perform public.add_dues(workspace,q.lead_id,null,due_parts); return; end if;
 if q.state<>'accepted' or not exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled) or exists(select from crm_fake.dues d where d.tenant_id=workspace and d.quote_id=quote and d.cancelled_at is null) then raise exception 'refresh_required'; end if;
 perform public.add_dues(workspace,q.lead_id,null,due_parts);
 select sum(d.amount) into due from crm_fake.dues d where d.tenant_id=workspace and d.id in (select (x->>'id')::uuid from jsonb_array_elements(due_parts) x);
 if due is distinct from (select v.total from crm_fake.quote_versions v where v.tenant_id=workspace and v.quote_id=quote and v.n=q.n) then raise invalid_parameter_value; end if;
 update crm_fake.dues d set quote_id=quote where d.tenant_id=workspace and d.id in (select (x->>'id')::uuid from jsonb_array_elements(due_parts) x);
end $$;
-- Quotes first sent in this period, and what became of them. Numbers for each teammate are for owners and managers.
create function public.quote_report(workspace uuid,days integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare since timestamptz; boss boolean;
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select ((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 boss:=exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.role in ('owner','manager'));
 return (with mine as materialized(select q.state,q.reason,v.total,coalesce(u.email::text,'Former teammate') as maker from crm_fake.quotes q join crm_fake.quote_versions v on v.tenant_id=q.tenant_id and v.quote_id=q.id and v.n=q.n join public.leads l on l.tenant_id=q.tenant_id and l.id=q.lead_id and public.visible_lead(workspace,l.assigned)
   left join public.memberships m on m.tenant_id=q.tenant_id and m.user_id=q.created_by and m.active left join auth.users u on u.id=m.user_id
   where q.tenant_id=workspace and (select min(f.sent_at) from crm_fake.quote_versions f where f.tenant_id=q.tenant_id and f.quote_id=q.id)>=since)
  select jsonb_build_object('sent',count(*),'accepted',count(*) filter(where m.state='accepted'),'refused',count(*) filter(where m.state='refused'),'won',coalesce(sum(m.total) filter(where m.state='accepted'),0),'waiting',coalesce(sum(m.total) filter(where m.state in ('draft','sent')),0),
   'makers',case when boss then (select coalesce(jsonb_agg(jsonb_build_object('name',x.maker,'sent',x.n,'accepted',x.yes) order by x.n desc,x.maker),'[]') from (select z.maker,count(*) as n,count(*) filter(where z.state='accepted') as yes from mine z group by z.maker order by 2 desc,1 limit 20) x) else '[]' end,
   'reasons',(select coalesce(jsonb_agg(jsonb_build_object('name',x.reason,'n',x.n) order by x.n desc,x.reason),'[]') from (select z.reason,count(*) as n from mine z where z.state='refused' and z.reason is not null group by z.reason order by 2 desc,1 limit 10) x)) from mine m);
end $$;
-- Functions of 104, with quotes added.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('courses',true,1),('applications',true,2),('people',true,3),('services',true,4),('visits',true,5),('memberships',true,6),('quotes',true,7),('payments',true,8),('offers',true,9),('products',true,10),('orders',true,11),('ads',false,12),('assistant',false,13)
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_quotes(uuid,text,integer)','lead_quotes(uuid,uuid)','save_quote(uuid,uuid,integer,uuid,text,jsonb,bigint,text,jsonb,date,bigint)','decide_quote(uuid,uuid,integer,text,text)','remove_quote(uuid,uuid,integer)','send_quote(uuid,uuid,uuid,uuid,integer)','quote_dues(uuid,uuid,integer,jsonb)','quote_report(uuid,integer)'] loop execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated'; end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
