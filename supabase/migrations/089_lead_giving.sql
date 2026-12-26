-- New leads find their person by a detail: a course, a city, a language (ADR 014, education). Useful to every business.
-- Only a lead that never had anybody is given, once. After that people decide.
create table crm_fake.lead_giving(
 tenant_id uuid primary key references public.tenants(id), active boolean not null,
 -- Leads added before it was turned on stay as they are.
 since timestamptz not null default clock_timestamp(),
 -- What happens after an hour when no rule fits: the owner decides, or whoever has the fewest open leads.
 rest text not null check(rest in ('nobody','least')),
 -- [{"field": a lead field, "words": [...], "people": [...]}], the first that fits counts.
 rules jsonb not null default '[]' check(jsonb_typeof(rules)='array' and pg_column_size(rules)<=60000),
 version integer not null default 0, saved_by uuid not null);
alter table crm_fake.lead_giving enable row level security; revoke all on crm_fake.lead_giving from public,anon,authenticated;
create trigger open_only before insert or update on crm_fake.lead_giving for each row execute function public.refuse_closed();
create index history_of_lead on public.access_history(tenant_id,subject) where event in ('lead assigned','lead unassigned');
create index leads_nobody on public.leads(tenant_id,created_at) where assigned is null;
-- Small letters, and one space between words, so "BA" is not found in "BBA".
create function crm_fake.loose_words(words text) returns text language sql immutable set search_path='' as $$
 select ' '||btrim(regexp_replace(lower(coalesce(words,'')),'[[:space:][:punct:]]+',' ','g'))||' '
$$;
create function public.lead_giving(workspace uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return coalesce((select jsonb_build_object('active',g.active,'rest',g.rest,'rules',g.rules,'version',g.version) from crm_fake.lead_giving g where g.tenant_id=workspace),jsonb_build_object('active',false,'rest','nobody','rules','[]'::jsonb,'version',null));
end $$;
create function public.save_lead_giving(workspace uuid,expected integer,active boolean,rest text,rules jsonb) returns void language plpgsql security definer set search_path='' as $$
declare g crm_fake.lead_giving; r jsonb;
begin
 perform public.require_workspace_owner(workspace);
 if active is null or rest is null or rest not in ('nobody','least') or rules is null or jsonb_typeof(rules)<>'array' or length(rules::text)>50000 then raise invalid_parameter_value; end if;
 if jsonb_array_length(rules)>30 then raise invalid_parameter_value; end if;
 for r in select value from jsonb_array_elements(rules) loop
   if jsonb_typeof(r)<>'object' or jsonb_typeof(r->'field') is distinct from 'string' or jsonb_typeof(r->'words') is distinct from 'array' or jsonb_typeof(r->'people') is distinct from 'array' or r-'field'-'words'-'people'<>'{}' then raise invalid_parameter_value; end if;
   if jsonb_array_length(r->'words') not between 1 and 30 or jsonb_array_length(r->'people') not between 1 and 50
     or exists(select from jsonb_array_elements(r->'words') x where jsonb_typeof(x)<>'string' or length(x#>>'{}') not between 1 and 60 or x#>>'{}' ~ '[[:cntrl:]]' or btrim(crm_fake.loose_words(x#>>'{}'))='')
     or not exists(select from public.lead_fields f where f.tenant_id=workspace and f.id::text=r->>'field' and f.kind in ('text','select')) then raise invalid_parameter_value; end if;
   -- Only agents have leads of their own. Somebody who left meanwhile: choose again.
   if exists(select from jsonb_array_elements(r->'people') x where jsonb_typeof(x)<>'string' or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id::text=x#>>'{}' and m.role='agent' and m.active)) then raise exception 'refresh_required'; end if;
 end loop;
 select * into g from crm_fake.lead_giving x where x.tenant_id=workspace for update;
 if g.version is distinct from expected then raise exception 'refresh_required'; end if;
 if g.tenant_id is null then
   insert into crm_fake.lead_giving(tenant_id,active,rest,rules,saved_by) values(workspace,save_lead_giving.active,save_lead_giving.rest,save_lead_giving.rules,auth.uid()) on conflict do nothing;
   if not found then raise exception 'refresh_required'; end if;
 else update crm_fake.lead_giving x set active=save_lead_giving.active,rest=save_lead_giving.rest,rules=save_lead_giving.rules,version=x.version+1,saved_by=auth.uid(),
   since=case when save_lead_giving.active and not x.active then clock_timestamp() else x.since end where x.tenant_id=workspace; end if;
end $$;
-- The worker gives leads, so every way a lead comes in works the same: a chat, a form, a file, the API. It never waits for a lead or a person somebody is working on.
create function crm_fake.give_leads(moment timestamptz default clock_timestamp()) returns integer language plpgsql set search_path='' as $$
declare g record; c record; l public.leads; chosen uuid; why text; fits jsonb; n integer:=0; tried integer:=0;
begin
 for g in select x.*,(select m.user_id from public.memberships m where m.tenant_id=x.tenant_id and m.active and m.role='owner' order by m.user_id=x.saved_by desc,m.user_id limit 1) as boss
   from crm_fake.lead_giving x join public.tenants t on t.id=x.tenant_id and t.closed_at is null where x.active order by x.tenant_id loop
   continue when g.boss is null;
   -- One at a time per workspace, as in assign_by_rule, so leads arriving together are shared out evenly. Busy: the next round.
   continue when not pg_try_advisory_xact_lock(7044,hashtext(g.tenant_id::text));
   tried:=0;
   for c in select x.id from public.leads x join public.pipeline_stages p on p.tenant_id=x.tenant_id and p.name=x.stage and p.outcome='open' where x.tenant_id=g.tenant_id and x.assigned is null and x.created_at>=g.since
     and not exists(select from public.access_history h where h.tenant_id=x.tenant_id and h.subject=x.id and h.event in ('lead assigned','lead unassigned'))
     and (g.rest='least' and x.created_at<=moment-interval '1 hour' or exists(select from jsonb_array_elements(g.rules) r cross join jsonb_array_elements_text(r->'words') w where strpos(crm_fake.loose_words(x.details->>(r->>'field')),crm_fake.loose_words(w))>0)) order by x.created_at,x.id loop
     exit when tried>=100; tried:=tried+1;
     select * into l from public.leads x where x.tenant_id=g.tenant_id and x.id=c.id and x.assigned is null for update skip locked;
     continue when not found;
     chosen:=null; why:=null;
     -- The first rule that fits and still has somebody.
     for fits in select r.value from jsonb_array_elements(g.rules) with ordinality r(value,nr) where exists(select from jsonb_array_elements_text(r.value->'words') w where strpos(crm_fake.loose_words(l.details->>(r.value->>'field')),crm_fake.loose_words(w))>0) order by r.nr loop
       chosen:=crm_fake.least_busy(g.tenant_id,l.id,fits->'people');
       if chosen is not null then select f.label into why from public.lead_fields f where f.tenant_id=g.tenant_id and f.id::text=fits->>'field'; exit; end if;
     end loop;
     if chosen is null and g.rest='least' and l.created_at<=moment-interval '1 hour' then chosen:=crm_fake.least_busy(g.tenant_id,l.id,null); end if;
     continue when chosen is null;
     perform set_config('crm.automation_owner',g.boss::text,true);
     update public.leads x set assigned=chosen where x.tenant_id=g.tenant_id and x.id=l.id;
     perform set_config('crm.automation_owner','',true);
     insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(g.tenant_id,l.id,g.boss,'details',case when why is null then 'Given to whoever has the fewest leads' else 'Given by a rule: '||why end);
     n:=n+1;
   end loop;
 end loop;
 return n;
end $$;
create function crm_fake.least_busy(w uuid,lead uuid,people jsonb) returns uuid language sql set search_path='' as $$
 select m.user_id from public.memberships m where m.tenant_id=w and m.active and m.role='agent' and (people is null or people?m.user_id::text)
  order by (select count(*) from public.leads l join public.pipeline_stages p on p.tenant_id=l.tenant_id and p.name=l.stage and p.outcome='open' where l.tenant_id=w and l.assigned=m.user_id and l.id<>lead),m.user_id limit 1 for share of m skip locked
$$;
do $$ declare f text; begin
 foreach f in array array['lead_giving(uuid)','save_lead_giving(uuid,integer,boolean,text,jsonb)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
