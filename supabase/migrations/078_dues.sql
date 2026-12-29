-- What customers owe and what was received (ADR 015). First use: flats. Orders and fees come later on the same tables.
-- The app never holds money and never learns by itself that UPI money arrived. Somebody checks the bank and records it.
create or replace function crm_fake.section_list() returns table(key text,extra boolean,place integer) language sql immutable set search_path='' as $$
 values('properties',true,0),('visits',true,1),('payments',true,2),('products',true,3),('orders',true,4),('ads',false,5),('assistant',false,6)
$$;
alter table crm_fake.workspace_sections drop constraint workspace_sections_key_check, add constraint workspace_sections_key_check check(key in ('properties','visits','payments','products','orders','ads','assistant'));
insert into crm_fake.workspace_sections(tenant_id,key,shown,position) select t.id,'payments',true,2 from public.tenants t where t.closed_at is null and t.category='realestate' on conflict do nothing;
-- Owners and managers always may. An agent only when the owner says so.
alter table public.memberships add column may_collect boolean not null default false;
drop trigger membership_signal on public.memberships;
create trigger membership_signal after insert or update of active,role,team,sees_all,may_export,may_campaign,may_collect on public.memberships for each row execute function public.signal_access_change();
-- A new role, or leaving, takes the right away again. As 059, with the new right.
create or replace function public.reset_rights() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.role=old.role and exists(select from public.tenants t where t.id=new.tenant_id and t.closed_at is not null) then return new; end if;
 new.sees_all:=false; new.may_export:=true; new.may_campaign:=true; new.may_collect:=false; return new;
end $$;

-- Practice only: an ID that ends in @practice cannot be paid by any UPI app. A real ID needs a new migration and the owner's yes.
create table crm_fake.payment_accounts(
 tenant_id uuid primary key references public.tenants(id), provider text not null default 'practice_upi' check(provider='practice_upi'),
 payee text not null check(length(payee) between 1 and 50 and payee=btrim(payee) and payee !~ '[[:cntrl:]]'), vpa text not null check(vpa ~ '^[a-z0-9][a-z0-9.-]{1,38}@practice$'),
 enabled boolean not null, version integer not null default 0);
create table crm_fake.dues(
 tenant_id uuid not null references public.tenants(id), id uuid not null, lead_id uuid not null, deal_id uuid,
 -- refund: money the company owes back, out of what was received for of_due.
 kind text not null default 'collect' check(kind in ('collect','refund')), of_due uuid, title text not null check(length(title) between 1 and 80 and title=btrim(title) and title !~ '[[:cntrl:]]'),
 -- Whole paise, up to 1,000 crore rupees.
 amount bigint not null check(amount between 100 and 1000000000000), due_on date not null check(due_on between date '2020-01-01' and date '2100-01-01'),
 cancelled_at timestamptz, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,deal_id) references public.deals(tenant_id,id) on delete set null (deal_id),
 foreign key(tenant_id,of_due) references crm_fake.dues(tenant_id,id) on delete cascade, check((kind='refund')=(of_due is not null)));
create index dues_lead on crm_fake.dues(tenant_id,lead_id); create index dues_when on crm_fake.dues(tenant_id,due_on) where cancelled_at is null; create index dues_of on crm_fake.dues(tenant_id,of_due) where of_due is not null; create index dues_deal on crm_fake.dues(tenant_id,deal_id) where deal_id is not null;
-- Money that moved. Never changed: a mistake is taken back by a second entry with the same amount below zero.
create table crm_fake.payment_entries(
 tenant_id uuid not null, id uuid not null, due_id uuid not null, amount bigint not null check(amount<>0), method text not null check(method in ('upi','cash','bank','cheque','card')),
 reference text check(reference ~ '^[A-Z0-9/-]{4,40}$'), received_on date not null, undoes uuid, actor uuid not null, at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,due_id) references crm_fake.dues(tenant_id,id) on delete cascade, foreign key(tenant_id,undoes) references crm_fake.payment_entries(tenant_id,id) on delete cascade, check((amount<0)=(undoes is not null)));
create unique index payment_entries_undone on crm_fake.payment_entries(tenant_id,undoes) where undoes is not null; create index payment_entries_of on crm_fake.payment_entries(tenant_id,due_id);
-- Bank references in use. The key is what makes counting one payment twice impossible.
create table crm_fake.payment_references(
 tenant_id uuid not null, reference text not null, entry_id uuid not null, primary key(tenant_id,reference), foreign key(tenant_id,entry_id) references crm_fake.payment_entries(tenant_id,id) on delete cascade);
create index payment_references_of on crm_fake.payment_references(tenant_id,entry_id);
create table crm_fake.payment_requests(
 tenant_id uuid not null, id uuid not null default gen_random_uuid(), due_id uuid not null, code text not null, amount bigint not null, payee text not null, vpa text not null,
 sent_at timestamptz, claimed_at timestamptz, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,code), foreign key(tenant_id,due_id) references crm_fake.dues(tenant_id,id) on delete cascade);
create index payment_requests_of on crm_fake.payment_requests(tenant_id,due_id,created_at desc);
do $$ declare t text; begin
 foreach t in array array['payment_accounts','dues','payment_entries','payment_references','payment_requests'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.dues for each row when (new.kind='collect') execute function crm_fake.refuse_hidden('payments');
create function crm_fake.keep_entries() returns trigger language plpgsql set search_path='' as $$begin raise exception 'append_only'; end $$;
create trigger keep_entries before update on crm_fake.payment_entries for each row execute function crm_fake.keep_entries();
-- Merging moves what is owed to the lead that stays. Erasing removes it. How long payment records must be kept needs legal advice before launch.
create function crm_fake.release_dues() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.dues set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else delete from crm_fake.dues where tenant_id=old.tenant_id and lead_id=old.id; end if;
 return old;
end $$;
create trigger release_dues before delete on public.leads for each row execute function crm_fake.release_dues();

create function crm_fake.today(w uuid) returns date language sql stable set search_path='' as $$select (clock_timestamp() at time zone t.time_zone)::date from public.tenants t where t.id=w$$;
create function crm_fake.due_paid(w uuid,due uuid) returns bigint language sql stable set search_path='' as $$select coalesce(sum(e.amount),0)::bigint from crm_fake.payment_entries e where e.tenant_id=w and e.due_id=due$$;
create function crm_fake.may_record(w uuid) returns boolean language sql stable set search_path='' as $$
 select public.verified_member() and exists(select from public.memberships m where m.tenant_id=w and m.user_id=auth.uid() and m.active and (m.role in ('owner','manager') or m.role='agent' and m.may_collect))
$$;
-- The state is always worked out from the entries.
create function crm_fake.due_row(d crm_fake.dues) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',d.id,'version',d.version,'lead_id',d.lead_id,'lead_name',l.name,'kind',d.kind,'of_due',d.of_due,'deal',d.deal_id,'for',b.title,'title',d.title,'amount',d.amount,'paid',p.paid,'due_on',d.due_on,
  'refunds',(select coalesce(sum(r.amount),0) from crm_fake.dues r where r.tenant_id=d.tenant_id and r.of_due=d.id and r.cancelled_at is null),
  'state',case when d.cancelled_at is not null then 'cancelled' when p.paid>=d.amount then 'paid' when d.due_on<crm_fake.today(d.tenant_id) then 'overdue' when p.paid>0 then 'part' else 'pending' end,
  'code',q.code,'sent_at',q.sent_at,'claimed',p.paid<d.amount and q.claimed_at is not null,'old_id',p.paid<d.amount and q.sent_at is not null and q.vpa is distinct from a.vpa)
 from public.leads l cross join lateral (select crm_fake.due_paid(d.tenant_id,d.id) as paid) p left join public.deals b on b.tenant_id=d.tenant_id and b.id=d.deal_id left join crm_fake.payment_accounts a on a.tenant_id=d.tenant_id
 left join lateral (select x.* from crm_fake.payment_requests x where x.tenant_id=d.tenant_id and x.due_id=d.id order by x.created_at desc,x.id limit 1) q on true
 where l.tenant_id=d.tenant_id and l.id=d.lead_id
$$;
create function crm_fake.dues_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('title',d.title,'kind',d.kind,'amount_paise',d.amount,'currency','INR','due_on',d.due_on,'cancelled_at',d.cancelled_at,
  'money',(select coalesce(jsonb_agg(jsonb_build_object('amount_paise',e.amount,'method',e.method,'reference',e.reference,'date',e.received_on) order by e.at,e.id),'[]') from crm_fake.payment_entries e where e.tenant_id=w and e.due_id=d.id)) order by d.due_on,d.id),'[]') from crm_fake.dues d where d.tenant_id=w and d.lead_id=lead
$$;
-- The due, locked after its lead, for somebody who may change that lead.
create function crm_fake.own_due(w uuid,due uuid) returns crm_fake.dues language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; person uuid;
begin
 if not crm_fake.shop_member(w) then raise insufficient_privilege; end if;
 select x.lead_id into person from crm_fake.dues x where x.tenant_id=w and x.id=due;
 perform public.require_lead_editor(w,person);
 select * into d from crm_fake.dues x where x.tenant_id=w and x.id=due for update;
 if d.id is null or d.lead_id<>person then raise exception 'refresh_required'; end if;
 return d;
end $$;
create function crm_fake.due_note(d crm_fake.dues,words text) returns void language sql set search_path='' as $$
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(d.tenant_id,d.lead_id,auth.uid(),'deal',words||': '||d.title)
$$;

create function public.pay_setup(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 return jsonb_build_object('payee',(select a.payee from crm_fake.payment_accounts a where a.tenant_id=workspace),'vpa',(select a.vpa from crm_fake.payment_accounts a where a.tenant_id=workspace),
  'enabled',coalesce((select a.enabled from crm_fake.payment_accounts a where a.tenant_id=workspace),false),'version',(select a.version from crm_fake.payment_accounts a where a.tenant_id=workspace),
  'today',crm_fake.today(workspace),'may_record',crm_fake.may_record(workspace));
end $$;
-- expected: null the first time.
create function public.save_pay_setup(workspace uuid,expected integer,payee text,vpa text,enabled boolean) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.payment_accounts; clean text:=lower(btrim(vpa));
begin
 perform public.require_workspace_owner(workspace);
 if payee is null or clean is null or enabled is null or not crm_fake.plain(btrim(payee),50) or btrim(payee)='' or clean !~ '^[a-z0-9][a-z0-9.-]{1,38}@practice$' then raise invalid_parameter_value; end if;
 select * into old from crm_fake.payment_accounts a where a.tenant_id=workspace for update;
 if old.version is distinct from expected then raise exception 'refresh_required'; end if;
 if expected is null then
   insert into crm_fake.payment_accounts(tenant_id,payee,vpa,enabled) values(workspace,btrim(payee),clean,enabled) on conflict do nothing;
   if not found then raise exception 'refresh_required'; end if;
 else update crm_fake.payment_accounts a set payee=btrim(save_pay_setup.payee),vpa=clean,enabled=save_pay_setup.enabled,version=a.version+1 where a.tenant_id=workspace; end if;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),case when old.vpa is distinct from clean then 'UPI ID changed' else 'payment settings changed' end);
end $$;
-- One amount or a whole plan. All of it or nothing, and sending the same rows again changes nothing.
create function public.add_dues(workspace uuid,lead uuid,deal uuid,plan jsonb) returns void language plpgsql security definer set search_path='' as $$
declare n integer; there integer; total bigint;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 perform public.require_lead_editor(workspace,lead);
 if plan is null or jsonb_typeof(plan)<>'array' or jsonb_array_length(plan) not between 1 and 24 then raise invalid_parameter_value; end if;
 if exists(select from jsonb_array_elements(plan) x where jsonb_typeof(x)<>'object' or jsonb_typeof(x->'id') is distinct from 'string' or jsonb_typeof(x->'title') is distinct from 'string' or jsonb_typeof(x->'amount') is distinct from 'number' or jsonb_typeof(x->'due_on') is distinct from 'string'
   or x->>'id' !~ '^[0-9a-fA-F-]{36}$' or x->>'amount' !~ '^[0-9]{3,13}$' or x->>'due_on' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' or btrim(x->>'title')='' or not crm_fake.plain(btrim(x->>'title'),80)) then raise invalid_parameter_value; end if;
 if deal is not null and not exists(select from public.deals b where b.tenant_id=workspace and b.id=deal and b.lead_id=lead) then raise exception 'refresh_required'; end if;
 select count(*),count(d.id) into n,there from jsonb_to_recordset(plan) x(id uuid,title text,amount bigint,due_on date) left join crm_fake.dues d on d.tenant_id=workspace and d.id=x.id;
 if there>0 then
   if there=n and not exists(select from jsonb_to_recordset(plan) x(id uuid,title text,amount bigint,due_on date) join crm_fake.dues d on d.tenant_id=workspace and d.id=x.id
     where d.lead_id<>lead or d.kind<>'collect' or d.created_by<>auth.uid() or d.version<>0 or d.deal_id is distinct from deal or d.title<>btrim(x.title) or d.amount<>x.amount or d.due_on<>x.due_on) then return; end if;
   raise exception 'refresh_required';
 end if;
 if (select count(*) from crm_fake.dues d where d.tenant_id=workspace and d.lead_id=lead)+n>100 then raise exception 'too_many' using errcode='54000'; end if;
 insert into crm_fake.dues(tenant_id,id,lead_id,deal_id,title,amount,due_on,created_by) select workspace,x.id,lead,deal,btrim(x.title),x.amount,x.due_on,auth.uid() from jsonb_to_recordset(plan) x(id uuid,title text,amount bigint,due_on date);
 select sum(x.amount) into total from jsonb_to_recordset(plan) x(amount bigint);
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal','Payment due added: '||crm_fake.rupees(total));
exception when check_violation or invalid_text_representation or datetime_field_overflow or invalid_datetime_format or unique_violation or numeric_value_out_of_range then raise invalid_parameter_value;
end $$;
create function public.change_due(workspace uuid,due uuid,expected integer,title text,amount bigint,due_on date) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.own_due(workspace,due); clean text:=btrim(title);
begin
 if expected is null or d.version<>expected or d.cancelled_at is not null then raise exception 'refresh_required'; end if;
 if d.kind='refund' then raise invalid_parameter_value; end if;
 if clean is null or clean='' or not crm_fake.plain(clean,80) or amount is null or amount not between 100 and 1000000000000 or due_on is null or due_on not between date '2020-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 if amount<d.amount and amount<crm_fake.due_paid(workspace,due) then raise exception 'has_money' using errcode='PY003'; end if;
 update crm_fake.dues x set title=clean,amount=change_due.amount,due_on=change_due.due_on,version=x.version+1 where x.tenant_id=workspace and x.id=due returning * into d;
 perform crm_fake.due_note(d,'Payment changed');
end $$;
create function public.cancel_due(workspace uuid,due uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.own_due(workspace,due);
begin
 if d.kind='refund' then perform public.require_lead_manager(workspace); end if;
 if expected is null or d.version<>expected or d.cancelled_at is not null then raise exception 'refresh_required'; end if;
 -- Money that was received is taken back or refunded first, so it can never disappear.
 if crm_fake.due_paid(workspace,due)<>0 then raise exception 'has_money' using errcode='PY003'; end if;
 update crm_fake.dues x set cancelled_at=clock_timestamp(),version=x.version+1 where x.tenant_id=workspace and x.id=due returning * into d;
 perform crm_fake.due_note(d,case d.kind when 'refund' then 'Refund cancelled' else 'Payment cancelled' end);
end $$;
-- PY001: this bank reference is already used. PY002: more than what is left, so ask before counting it as extra. A refund never goes above its amount.
create function public.record_payment(workspace uuid,entry uuid,due uuid,amount bigint,method text,reference text,received_on date,extra boolean) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; e crm_fake.payment_entries; paid bigint; ref text:=nullif(upper(regexp_replace(coalesce(reference,''),'\s','','g')),'');
begin
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 d:=crm_fake.own_due(workspace,due);
 -- Once more, now that the membership is locked: the right may just have been taken away.
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 if d.kind='refund' then perform public.require_lead_manager(workspace); end if;
 if entry is null or extra is null or amount is null or amount not between 100 and 1000000000000 or method is null or method not in ('upi','cash','bank','cheque','card') or received_on is null or received_on not between date '2020-01-01' and crm_fake.today(workspace)
  or ref !~ '^[A-Z0-9/-]{4,40}$' or ref is null and method<>'cash' then raise invalid_parameter_value; end if;
 select * into e from crm_fake.payment_entries x where x.tenant_id=workspace and x.id=entry;
 if found then
   if e.due_id=due and e.actor=auth.uid() and e.amount=record_payment.amount and e.method=record_payment.method and e.reference is not distinct from ref and e.received_on=record_payment.received_on then return; end if;
   raise exception 'refresh_required';
 end if;
 if d.cancelled_at is not null then raise exception 'refresh_required'; end if;
 paid:=crm_fake.due_paid(workspace,due);
 if paid+amount>d.amount and (d.kind='refund' or not extra) then raise exception 'more_than_due' using errcode='PY002'; end if;
 insert into crm_fake.payment_entries(tenant_id,id,due_id,amount,method,reference,received_on,actor) values(workspace,entry,due,amount,method,ref,received_on,auth.uid());
 if ref is not null then
   insert into crm_fake.payment_references values(workspace,ref,entry) on conflict do nothing;
   if not found then raise exception 'reference_used' using errcode='PY001'; end if;
 end if;
 update crm_fake.payment_requests q set claimed_at=null where q.tenant_id=workspace and q.due_id=due and q.claimed_at is not null;
 perform crm_fake.due_note(d,case d.kind when 'refund' then 'Refund sent, ' else 'Payment received, ' end||crm_fake.rupees(amount));
end $$;
create function public.undo_payment(workspace uuid,entry uuid) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; e crm_fake.payment_entries;
begin
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 select * into e from crm_fake.payment_entries x where x.tenant_id=workspace and x.id=entry;
 d:=crm_fake.own_due(workspace,e.due_id);
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 if d.kind='refund' then perform public.require_lead_manager(workspace); end if;
 if e.undoes is not null then raise invalid_parameter_value; end if;
 if exists(select from crm_fake.payment_entries x where x.tenant_id=workspace and x.undoes=entry) then return; end if;
 -- What was promised or sent back must stay covered by what was received.
 if d.kind='collect' and crm_fake.due_paid(workspace,d.id)-e.amount<(select coalesce(sum(r.amount),0) from crm_fake.dues r where r.tenant_id=workspace and r.of_due=d.id and r.cancelled_at is null) then raise exception 'has_money' using errcode='PY003'; end if;
 insert into crm_fake.payment_entries(tenant_id,id,due_id,amount,method,reference,received_on,undoes,actor) values(workspace,gen_random_uuid(),d.id,-e.amount,e.method,e.reference,crm_fake.today(workspace),entry,auth.uid());
 delete from crm_fake.payment_references r where r.tenant_id=workspace and r.entry_id=entry;
 perform crm_fake.due_note(d,'Payment entry taken back, '||crm_fake.rupees(e.amount));
end $$;
-- A promise to send money back by a date. The company sends it from its own bank and then records it.
create function public.add_refund(workspace uuid,refund uuid,due uuid,amount bigint,due_on date) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; r crm_fake.dues;
begin
 perform public.require_lead_manager(workspace);
 d:=crm_fake.own_due(workspace,due);
 if refund is null or amount is null or amount not between 100 and 1000000000000 or due_on is null or due_on not between date '2020-01-01' and date '2100-01-01' or d.kind<>'collect' then raise invalid_parameter_value; end if;
 select * into r from crm_fake.dues x where x.tenant_id=workspace and x.id=refund;
 if found then
   if r.of_due=due and r.amount=add_refund.amount and r.due_on=add_refund.due_on and r.version=0 then return; end if;
   raise exception 'refresh_required';
 end if;
 if (select coalesce(sum(x.amount),0) from crm_fake.dues x where x.tenant_id=workspace and x.of_due=due and x.cancelled_at is null)+amount>crm_fake.due_paid(workspace,due) then raise exception 'more_than_due' using errcode='PY002'; end if;
 insert into crm_fake.dues(tenant_id,id,lead_id,deal_id,kind,of_due,title,amount,due_on,created_by) values(workspace,refund,d.lead_id,d.deal_id,'refund',due,d.title,amount,due_on,auth.uid()) returning * into r;
 perform crm_fake.due_note(r,'Refund due, '||crm_fake.rupees(amount));
end $$;
-- What to put in the QR code: the same request as long as the amount left and the company's ID stay the same.
create function public.ask_payment(workspace uuid,due uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.own_due(workspace,due); a crm_fake.payment_accounts; q crm_fake.payment_requests; remaining bigint; claim timestamptz;
begin
 select * into a from crm_fake.payment_accounts x where x.tenant_id=workspace and x.enabled;
 remaining:=d.amount-crm_fake.due_paid(workspace,due);
 if a.tenant_id is null or d.cancelled_at is not null or d.kind<>'collect' or remaining<=0 or not crm_fake.section_on(workspace,'payments') then raise exception 'refresh_required'; end if;
 select * into q from crm_fake.payment_requests x where x.tenant_id=workspace and x.due_id=due order by x.created_at desc,x.id limit 1;
 claim:=q.claimed_at;
 if q.id is null or q.amount<>remaining or q.vpa<>a.vpa or q.payee<>a.payee then
   for i in 1..5 loop
     insert into crm_fake.payment_requests(tenant_id,due_id,code,amount,payee,vpa,claimed_at,created_by) values(workspace,due,'P'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),remaining,a.payee,a.vpa,claim,auth.uid()) on conflict do nothing returning * into q;
     exit when found;
   end loop;
 end if;
 return jsonb_build_object('id',q.id,'code',q.code,'amount',q.amount,'payee',q.payee,'vpa',q.vpa,'title',d.title,'due_on',d.due_on);
end $$;
-- The request with its QR picture, as an ordinary reply in the chat of that lead.
create function public.send_due(workspace uuid,thread uuid,request uuid,ask uuid,picture text) returns text language plpgsql security definer set search_path='' as $$
declare q crm_fake.payment_requests; d crm_fake.dues; words text; sent text; result text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or ask is null or picture is null or picture not like 'iVBORw0KGgo%' then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 select * into q from crm_fake.payment_requests x where x.tenant_id=workspace and x.id=ask;
 d:=crm_fake.own_due(workspace,q.due_id);
 if not exists(select from crm_fake.threads h where h.tenant_id=workspace and h.id=thread and h.lead_id=d.lead_id) then raise exception 'refresh_required'; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when strpos(sent,q.code)>0 then public.send_file(workspace,thread,request,picture,'payment.png',sent) else 'conflict' end; end if;
 if d.cancelled_at is not null or q.amount<>d.amount-crm_fake.due_paid(workspace,d.id) or not exists(select from crm_fake.payment_accounts a where a.tenant_id=workspace and a.enabled and a.vpa=q.vpa and a.payee=q.payee) or not crm_fake.section_on(workspace,'payments') then raise exception 'refresh_required'; end if;
 words:=concat_ws(E'\n','Payment request: '||d.title,'Amount: '||crm_fake.rupees(q.amount),'Due: '||extract(day from d.due_on)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from d.due_on)::integer]||' '||extract(year from d.due_on),
  'To: '||q.payee||' ('||q.vpa||')','Reference: '||q.code,'Practice only. This cannot be paid.');
 update crm_fake.payment_requests x set sent_at=clock_timestamp() where x.tenant_id=workspace and x.id=ask;
 result:=public.send_file(workspace,thread,request,picture,'payment.png',words);
 if result<>'queued' then update crm_fake.payment_requests x set sent_at=q.sent_at where x.tenant_id=workspace and x.id=ask; end if;
 return result;
end $$;
-- The customer says it is paid, or sent a screenshot. That is a reason to look in the bank, never proof.
create function public.claim_payment(workspace uuid,due uuid,claimed boolean) returns void language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues:=crm_fake.own_due(workspace,due); q uuid;
begin
 if claimed is null then raise invalid_parameter_value; end if;
 select x.id into q from crm_fake.payment_requests x where x.tenant_id=workspace and x.due_id=due order by x.created_at desc,x.id limit 1;
 if q is null or d.cancelled_at is not null or crm_fake.due_paid(workspace,due)>=d.amount then raise exception 'refresh_required'; end if;
 update crm_fake.payment_requests x set claimed_at=case when claimed then coalesce(x.claimed_at,clock_timestamp()) end where x.tenant_id=workspace and x.id=q;
end $$;
create function public.lead_dues(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.due_row(d)||jsonb_build_object('entries',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'amount',e.amount,'method',e.method,'reference',e.reference,'received_on',e.received_on,
   'undone',exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=e.id)) order by e.at,e.id),'[]') from crm_fake.payment_entries e where e.tenant_id=workspace and e.due_id=d.id and e.undoes is null)) order by d.cancelled_at is not null,d.due_on,d.created_at,d.id),'[]')
  from crm_fake.dues d where d.tenant_id=workspace and d.lead_id=lead);
end $$;
-- which: open, overdue, claimed, paid, refunds. Only for leads this person may see, 50 at a time.
create function public.list_dues(workspace uuid,which text,search text,skip integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare rows jsonb; sums jsonb; words text:=lower(btrim(coalesce(search,'')));
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if which is null or which not in ('open','overdue','claimed','paid','refunds') or skip is null or skip not between 0 and 100000 or length(words)>80 then raise invalid_parameter_value; end if;
 with seen as materialized (
  select d as due,d.id,d.kind,d.title,d.amount,d.due_on,l.name,coalesce(p.paid,0) as paid,d.due_on<crm_fake.today(workspace) as late,
   coalesce((select q.claimed_at is not null from crm_fake.payment_requests q where q.tenant_id=workspace and q.due_id=d.id order by q.created_at desc,q.id limit 1),false) as claimed
  from crm_fake.dues d join public.leads l on l.tenant_id=workspace and l.id=d.lead_id left join (select e.due_id,sum(e.amount) as paid from crm_fake.payment_entries e where e.tenant_id=workspace group by 1) p on p.due_id=d.id
  where d.tenant_id=workspace and d.cancelled_at is null and public.visible_lead(workspace,l.assigned)),
 picked as (select * from seen s where (words='' or strpos(lower(s.name||' '||s.title),words)>0) and case which when 'open' then s.kind='collect' and s.paid<s.amount when 'overdue' then s.kind='collect' and s.paid<s.amount and s.late
   when 'claimed' then s.kind='collect' and s.paid<s.amount and s.claimed when 'paid' then s.kind='collect' and s.paid>=s.amount else s.kind='refund' and s.paid<s.amount end
  order by case when which='paid' then null else s.due_on end,s.due_on desc,s.id limit 51 offset skip)
 select (select coalesce(jsonb_agg(crm_fake.due_row(x.due) order by case when which='paid' then null else x.due_on end,x.due_on desc,x.id),'[]') from picked x),
  (select jsonb_build_object('open',coalesce(sum(s.amount-s.paid) filter(where s.kind='collect' and s.paid<s.amount),0),'overdue',coalesce(sum(s.amount-s.paid) filter(where s.kind='collect' and s.paid<s.amount and s.late),0),
   'received',coalesce(sum(s.paid) filter(where s.kind='collect'),0),'refunds',coalesce(sum(s.amount-s.paid) filter(where s.kind='refund' and s.paid<s.amount),0),'claimed',count(*) filter(where s.kind='collect' and s.paid<s.amount and s.claimed)) from seen s) into rows,sums;
 return jsonb_build_object('dues',rows,'sums',sums);
end $$;

-- From here: functions from before, each with payments added.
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'payments',crm_fake.dues_of(workspace,lead));
end $function$;
create or replace function public.section_use(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return jsonb_build_object('products',(select count(*) from public.products p where p.tenant_id=workspace),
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
  'holds',(select count(*) from crm_fake.item_claims c where c.tenant_id=workspace and c.ended_at is null and c.until>clock_timestamp()));
end $$;
create or replace function public.set_right(workspace uuid,target uuid,ability text,allowed boolean) returns void language plpgsql security definer set search_path='' as $$
declare m public.memberships; was boolean;
begin
 perform public.require_workspace_owner(workspace);
 select * into m from public.memberships x where x.tenant_id=workspace and x.user_id=target and x.active and x.role<>'owner' for update;
 if not found then raise insufficient_privilege; end if;
 if allowed is null or ability is null or not (ability='see_all' or (ability='export' and m.role in ('agent','manager')) or (ability='campaigns' and m.role='manager') or (ability='payments' and m.role='agent')) then raise invalid_parameter_value; end if;
 was:=case ability when 'see_all' then m.sees_all when 'export' then m.may_export when 'payments' then m.may_collect else m.may_campaign end;
 if was=allowed then return; end if;
 update public.memberships x set sees_all=case when ability='see_all' then allowed else x.sees_all end,may_export=case when ability='export' then allowed else x.may_export end,
   may_collect=case when ability='payments' then allowed else x.may_collect end,may_campaign=case when ability='campaigns' then allowed else x.may_campaign end where x.tenant_id=workspace and x.user_id=target;
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),target,case ability
   when 'see_all' then case when allowed then 'can see every lead' else 'can no longer see every lead' end
   when 'export' then case when allowed then 'can export leads' else 'can no longer export leads' end
   when 'payments' then case when allowed then 'can record payments' else 'can no longer record payments' end
   else case when allowed then 'can use campaigns and automations' else 'can no longer use campaigns and automations' end end);
end $$;
create or replace function public.member_rights(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return (select coalesce(jsonb_object_agg(m.user_id,jsonb_build_object('see_all',m.sees_all,'export',m.may_export,'campaigns',m.may_campaign,'payments',m.may_collect)),'{}')
   from public.memberships m where m.tenant_id=workspace and m.active and m.role<>'owner');
end $$;

do $$ declare f text; begin
 foreach f in array array['pay_setup(uuid)','save_pay_setup(uuid,integer,text,text,boolean)','add_dues(uuid,uuid,uuid,jsonb)','change_due(uuid,uuid,integer,text,bigint,date)','cancel_due(uuid,uuid,integer)','record_payment(uuid,uuid,uuid,bigint,text,text,date,boolean)',
  'undo_payment(uuid,uuid)','add_refund(uuid,uuid,uuid,bigint,date)','ask_payment(uuid,uuid)','send_due(uuid,uuid,uuid,uuid,text)','claim_payment(uuid,uuid,boolean)','lead_dues(uuid,uuid)','list_dues(uuid,text,text,integer)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
