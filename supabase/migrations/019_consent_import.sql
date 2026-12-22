-- Marketing consent is evidence about one phone number. Absence means unknown, never yes.
create table public.consent_events(
 tenant_id uuid not null, seq bigint generated always as identity, id uuid not null, lead_id uuid not null,
 phone text, action text not null check(action in ('granted','withdrawn')),
 evidence text not null check(length(evidence) between 3 and 300),
 actor uuid not null, at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id),
 check(action='withdrawn' or phone is not null));
create index consent_phone on public.consent_events(tenant_id,phone,seq desc);
create index consent_lead on public.consent_events(tenant_id,lead_id,seq desc);
create index threads_lead on crm_fake.threads(tenant_id,lead_id);
alter table public.consent_events enable row level security;
revoke all on public.consent_events from public,anon,authenticated;
create function public.keep_history() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'history_is_immutable' using errcode='42501'; end $$;
create trigger consent_immutable before update or delete on public.consent_events for each row execute function public.keep_history();
alter table public.lead_activity drop constraint lead_activity_kind_check,
 add constraint lead_activity_kind_check check(kind in ('created','note','stage','assignment','details','task','consent'));

-- stopped: the customer opted out in chat, on this lead or any lead with the same number. Staff cannot undo it.
create function public.consent_state(workspace uuid,lead uuid) returns text
language sql stable security definer set search_path='' as $$
 select case when exists(
   select from crm_fake.threads h join public.leads o on o.tenant_id=h.tenant_id and o.id=h.lead_id
   where h.tenant_id=l.tenant_id and (o.id=l.id or o.phone=l.phone) and (h.opted_out or exists(
     select from crm_fake.inbound i where i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out'))
 ) then 'stopped' else coalesce((
   select e.action from public.consent_events e where e.tenant_id=l.tenant_id
   and (e.phone=l.phone or (e.phone is null and e.lead_id=l.id)) order by e.seq desc limit 1),'unknown') end
 from public.leads l where l.tenant_id=workspace and l.id=lead
$$;
create function public.lead_consent(workspace uuid,lead uuid) returns text
language sql stable security definer set search_path='' as $$
 select public.consent_state(l.tenant_id,l.id) from public.leads l
 where l.tenant_id=workspace and l.id=lead and public.visible_lead(l.tenant_id,l.assigned)
$$;
create function public.record_consent(workspace uuid,lead uuid,request uuid,given boolean,proof text) returns void
language plpgsql security definer set search_path='' as $$
declare number text;
begin
 perform public.require_lead_editor(workspace,lead);
 select phone into number from public.leads where tenant_id=workspace and id=lead;
 if request is null or given is null or proof is null or length(btrim(proof)) not between 3 and 300 or (given and number is null)
 then raise invalid_parameter_value; end if;
 if given and public.consent_state(workspace,lead)='stopped' then raise exception 'customer_opted_out' using errcode='22023'; end if;
 insert into public.consent_events(tenant_id,id,lead_id,phone,action,evidence,actor)
 values(workspace,request,lead,number,case when given then 'granted' else 'withdrawn' end,btrim(proof),auth.uid()) on conflict do nothing;
 if found then
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'consent',
     case when given then 'Marketing consent recorded: ' else 'Marketing consent withdrawn: ' end||btrim(proof));
 elsif not exists(select from public.consent_events e where e.tenant_id=workspace and e.id=request and e.lead_id=lead
   and e.actor=auth.uid() and e.evidence=btrim(proof) and (e.action='granted')=given) then raise invalid_parameter_value; end if;
end $$;

-- One batch per request. The stored result is returned if the response was lost.
create table public.import_batches(
 tenant_id uuid not null references public.tenants(id), id uuid not null, actor uuid not null,
 at timestamptz not null default clock_timestamp(), digest bytea not null, result jsonb not null, primary key(tenant_id,id));
alter table public.import_batches enable row level security;
revoke all on public.import_batches from public,anon,authenticated;

create function public.import_leads(workspace uuid,request uuid,items jsonb,assignee uuid,apply boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r jsonb; n integer:=0; verdict text; results jsonb:='[]'; seen text[]:='{}'; number text; label text; origin text; extra jsonb; tag_list text[];
 made integer:=0; prior public.import_batches; hash bytea:=sha256(convert_to(coalesce(items::text,'')||coalesce(assignee::text,''),'UTF8')); outcome jsonb;
begin
 perform public.require_workspace_owner(workspace);
 if request is null or apply is null or items is null or jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 500
   or length(items::text)>2000000 then raise invalid_parameter_value; end if;
 if assignee is not null then
   perform 1 from public.memberships where tenant_id=workspace and user_id=assignee and role='agent' and active for share;
   if not found then raise insufficient_privilege; end if;
 end if;
 if apply then
   perform pg_advisory_xact_lock(hashtextextended(workspace::text,914));
   select * into prior from public.import_batches where tenant_id=workspace and id=request;
   if found then
     if prior.digest<>hash then raise invalid_parameter_value; end if;
     return prior.result;
   end if;
 end if;
 for r in select value from jsonb_array_elements(items) loop
   n:=n+1; verdict:='ready';
   if jsonb_typeof(r)<>'object' then raise invalid_parameter_value; end if;
   label:=btrim(r->>'name'); number:=nullif(btrim(r->>'phone'),''); origin:=coalesce(nullif(btrim(r->>'source'),''),'CSV import'); extra:=coalesce(r->'details','{}');
   select coalesce(array_agg(distinct lower(btrim(t))),'{}') into tag_list
     from jsonb_array_elements_text(case when jsonb_typeof(r->'tags')='array' then r->'tags' else '[]' end) t where btrim(t)<>'';
   if label is null or length(label) not between 1 and 100 or label ~ '[[:cntrl:]]' then verdict:='bad_name';
   elsif number !~ '^[+][1-9][0-9]{7,14}$' then verdict:='bad_phone';
   elsif length(origin)>60 or cardinality(tag_list)>20 or exists(select from unnest(tag_list) t where length(t)>30 or t ~ '[[:cntrl:]]')
     or not public.valid_details(workspace,extra) then verdict:='bad_details';
   elsif number=any(seen) then verdict:='repeated';
   elsif exists(select from public.leads l where l.tenant_id=workspace and l.phone=number) then verdict:='duplicate';
   end if;
   if number is not null then seen:=seen||number; end if;
   if verdict='ready' then
     made:=made+1;
     if apply then
       insert into public.leads(tenant_id,id,name,phone,source,tags,details,assigned)
       values(workspace,gen_random_uuid(),label,number,origin,tag_list,extra,assignee);
     end if;
   end if;
   results:=results||to_jsonb(verdict);
 end loop;
 outcome:=jsonb_build_object('ready',made,'rows',results);
 if apply then
   insert into public.import_batches(tenant_id,id,actor,digest,result) values(workspace,request,auth.uid(),hash,outcome);
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'leads imported: '||made);
 end if;
 return outcome;
end $$;

-- Pages of 500, limited to leads the member can already open. Each export is recorded for the owner.
create function public.export_leads(workspace uuid,after uuid)
returns table(id uuid,name text,phone text,stage text,source text,tags text[],details jsonb,consent text,created_at timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace
   and m.user_id=auth.uid() and m.active and m.role<>'analyst') then raise insufficient_privilege; end if;
 if after is null then
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),auth.uid(),'leads exported');
 end if;
 return query select l.id,l.name,l.phone,l.stage,l.source,l.tags,l.details,public.consent_state(l.tenant_id,l.id),l.created_at
 from public.leads l where l.tenant_id=workspace and (after is null or l.id>after) and public.visible_lead(l.tenant_id,l.assigned)
 order by l.id limit 500;
end $$;

revoke all on function public.keep_history(),public.consent_state(uuid,uuid) from public,anon,authenticated;
revoke all on function public.lead_consent(uuid,uuid),public.record_consent(uuid,uuid,uuid,boolean,text),
 public.import_leads(uuid,uuid,jsonb,uuid,boolean),public.export_leads(uuid,uuid) from public,anon;
grant execute on function public.lead_consent(uuid,uuid),public.record_consent(uuid,uuid,uuid,boolean,text),
 public.import_leads(uuid,uuid,jsonb,uuid,boolean),public.export_leads(uuid,uuid) to authenticated;
