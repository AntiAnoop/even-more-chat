-- One person can have several deals. The lead keeps its own stage. Amounts are whole rupees and are only a record, nothing is paid here.
create table public.deals(
 tenant_id uuid not null, id uuid not null, lead_id uuid not null,
 title text not null check(length(title) between 1 and 100 and title=btrim(title) and title !~ '[[:cntrl:]]'),
 amount bigint check(amount between 0 and 1000000000), state text not null default 'open' check(state in ('open','won','lost')),
 expected date, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), closed_at timestamptz, version integer not null default 0,
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), check((state='open')=(closed_at is null)));
create index deals_lead on public.deals(tenant_id,lead_id);
create index deals_closed on public.deals(tenant_id,closed_at) where closed_at is not null;
alter table public.deals enable row level security;
revoke all on public.deals from public,anon,authenticated;
grant select on public.deals to authenticated;
create policy lead_scope on public.deals for select to authenticated using(
 exists(select from public.leads l where l.tenant_id=deals.tenant_id and l.id=deals.lead_id));
create trigger open_only before insert on public.deals for each row execute function public.refuse_closed();

create function public.lead_deals(workspace uuid,lead uuid) returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'amount',d.amount,'state',d.state,'expected',d.expected,'version',d.version) order by d.state<>'open',d.expected nulls last,d.created_at,d.id),'[]')
 from public.deals d where d.tenant_id=workspace and d.lead_id=lead
$$;
-- `expected` is the version. Without one it is a new deal, and sending the same one again changes nothing. At most 50 for a person.
create function public.save_deal(workspace uuid,lead uuid,deal uuid,expected integer,label text,rupees bigint,due date) returns void
language plpgsql security definer set search_path='' as $$
declare old public.deals; clean text:=btrim(label);
begin
 perform public.require_lead_editor(workspace,lead);
 if deal is null or clean is null or length(clean) not between 1 and 100 or clean ~ '[[:cntrl:]]' or rupees not between 0 and 1000000000
   or due not between date '2000-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 select * into old from public.deals d where d.tenant_id=workspace and d.id=deal for update;
 if expected is null then
   if found then
     if old.lead_id=lead and old.created_by=auth.uid() and old.version=0 and old.title=clean and old.amount is not distinct from rupees and old.expected is not distinct from due then return; end if;
     raise invalid_parameter_value;
   end if;
   if (select count(*) from public.deals d where d.tenant_id=workspace and d.lead_id=lead)>=50 then raise exception 'too_many' using errcode='54000'; end if;
   insert into public.deals(tenant_id,id,lead_id,title,amount,expected,created_by) values(workspace,deal,lead,clean,rupees,due,auth.uid());
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal','Deal added: '||clean);
   return;
 end if;
 if old.id is null or old.lead_id<>lead then raise insufficient_privilege; end if;
 if old.version<>expected then raise exception 'refresh_required'; end if;
 update public.deals d set title=clean,amount=rupees,expected=due,version=version+1 where d.tenant_id=workspace and d.id=deal;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal','Deal changed: '||clean);
end $$;
create function public.close_deal(workspace uuid,lead uuid,deal uuid,expected integer,result text) returns void
language plpgsql security definer set search_path='' as $$
declare label text;
begin
 perform public.require_lead_editor(workspace,lead);
 if result is null or result not in ('open','won','lost') then raise invalid_parameter_value; end if;
 if not exists(select from public.deals d where d.tenant_id=workspace and d.id=deal and d.lead_id=lead) then raise insufficient_privilege; end if;
 update public.deals d set state=result,closed_at=case when result<>'open' then clock_timestamp() end,version=version+1
 where d.tenant_id=workspace and d.id=deal and d.version=close_deal.expected and d.state<>result returning d.title into label;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal',case result when 'won' then 'Deal won: ' when 'lost' then 'Deal lost: ' else 'Deal reopened: ' end||label);
end $$;
-- Totals over the deals this person may see. Days follow the workspace's time zone, as in workspace_report.
create function public.deal_report(workspace uuid,days integer) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare since timestamptz;
begin
 if not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if days is null or days not in (7,30,90) then raise invalid_parameter_value; end if;
 select ((clock_timestamp() at time zone t.time_zone)::date-(days-1))::timestamp at time zone t.time_zone into since from public.tenants t where t.id=workspace;
 return (select jsonb_build_object('open',count(*) filter(where d.state='open'),'open_amount',coalesce(sum(d.amount) filter(where d.state='open'),0),
  'won',count(*) filter(where d.state='won' and d.closed_at>=since),'won_amount',coalesce(sum(d.amount) filter(where d.state='won' and d.closed_at>=since),0),
  'lost',count(*) filter(where d.state='lost' and d.closed_at>=since)) from public.deals d where d.tenant_id=workspace);
end $$;
alter table public.lead_activity drop constraint lead_activity_kind_check, add constraint lead_activity_kind_check check(kind in ('created','note','stage','assignment','details','task','consent','campaign','deal'));
-- As before, and now also covering deals.
create or replace function public.erase_lead(workspace uuid,lead uuid,expected integer) returns void
language plpgsql security definer set search_path='' as $$
declare l public.leads;
begin
 perform public.require_workspace_owner(workspace);
 if exists(select from crm_fake.erased_leads e where e.tenant_id=workspace and e.lead_id=lead) then return; end if;
 select * into l from public.leads where tenant_id=workspace and id=lead for update;
 if not found then raise insufficient_privilege; end if;
 if expected is null or l.version<>expected then raise exception 'refresh_required'; end if;
 perform 1 from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead order by h.id for update;
 perform 1 from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead order by r.id for update;
 -- Wait for a message that may be leaving right now. Uncertain ones never go out again, so they do not block.
 if exists(select from crm_fake.outbound_intents o join crm_fake.threads h on h.tenant_id=o.tenant_id and h.id=o.thread_id
     where h.tenant_id=workspace and h.lead_id=lead and o.state in ('queued','sending'))
   or exists(select from crm_fake.outbound_intents o where o.tenant_id=workspace and o.lead_id=lead and o.state in ('queued','sending'))
   or exists(select from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead and r.state='sending')
 then raise exception 'still_sending' using errcode='55006'; end if;
 if l.phone is not null and public.consent_state(workspace,lead)='stopped' then
   insert into crm_fake.stopped_numbers(tenant_id,digest) values(workspace,crm_fake.number_digest(workspace,l.phone)) on conflict do nothing;
 end if;
 insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,lead,auth.uid());
 perform set_config('crm.erasing',lead::text,true);

 -- Message rows keep their IDs and states for limits and duplicate checks. Their text goes.
 update crm_fake.inbound i set body='[erased]' from crm_fake.threads h
 where h.tenant_id=workspace and h.lead_id=lead and i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact;
 update crm_fake.outbound_intents o set body='[erased]' from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and o.tenant_id=h.tenant_id and o.thread_id=h.id;
 update crm_fake.outbound_intents o set body='[erased]',lead_id=null,phone=null where o.tenant_id=workspace and o.lead_id=lead;
 update crm_fake.thread_notes x set body=null from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and x.tenant_id=h.tenant_id and x.thread_id=h.id;
 delete from crm_fake.chat_files x using crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead and x.tenant_id=h.tenant_id and x.thread_id=h.id;
 delete from crm_fake.run_log g using crm_fake.runs r where r.tenant_id=workspace and g.tenant_id=r.tenant_id and g.run_id=r.id
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.runs r where r.tenant_id=workspace
  and (r.lead_id=lead or r.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 delete from crm_fake.automation_events e where e.tenant_id=workspace
  and (e.lead_id=lead or e.thread_id in (select h.id from crm_fake.threads h where h.tenant_id=workspace and h.lead_id=lead));
 -- The conversation keeps its opt-out but no longer points to a person.
 update crm_fake.threads h set lead_id=null where h.tenant_id=workspace and h.lead_id=lead;
 delete from crm_fake.recipients r where r.tenant_id=workspace and r.lead_id=lead;
 delete from crm_fake.webhook_deliveries d where d.tenant_id=workspace and d.payload->'data'->>'lead_id'=lead::text;
 delete from public.consent_events e where e.tenant_id=workspace and e.lead_id=lead;
 delete from public.deals d where d.tenant_id=workspace and d.lead_id=lead;
 delete from public.tasks t where t.tenant_id=workspace and t.lead_id=lead;
 delete from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead;
 delete from public.leads x where x.tenant_id=workspace and x.id=lead;
 perform set_config('crm.erasing','',true);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead erased');
end $$;
create or replace function public.merge_leads(workspace uuid,keep uuid,versions jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare kept public.leads; other public.leads; ids uuid[]; differs text;
begin
 perform public.require_workspace_owner(workspace);
 if keep is null or versions is null or jsonb_typeof(versions)<>'object' or not versions?keep::text then raise invalid_parameter_value; end if;
 select array_agg(k::uuid order by k::uuid) into ids from jsonb_object_keys(versions) k;
 if cardinality(ids) not between 2 and 20 then raise invalid_parameter_value; end if;
 perform 1 from public.leads where tenant_id=workspace and id=any(ids) order by id for update;
 if (select count(*) from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.version::text=versions->>l.id::text)<>cardinality(ids)
 then raise exception 'refresh_required'; end if;
 select * into kept from public.leads where tenant_id=workspace and id=keep;
 if kept.phone is null or exists(select from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.phone is distinct from kept.phone)
 then raise invalid_parameter_value; end if;
 perform set_config('crm.merging',keep::text,true);
 for other in select * from public.leads where tenant_id=workspace and id=any(ids) and id<>keep order by created_at,id loop
   update public.lead_activity set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.deals set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.tasks set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.consent_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.threads set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.recipients set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.runs set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.outbound_intents set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.automation_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   -- The kept lead's own values win and empty ones are filled in. Values that differ are written to its activity.
   select concat_ws('; ',case when other.stage<>l.stage then 'Stage: '||other.stage end,case when other.source<>l.source then 'Source: '||other.source end,
     (select string_agg(f.label||': '||case other.details->>f.id::text when 'true' then 'Yes' when 'false' then 'No' else other.details->>f.id::text end,'; ' order by f.position,f.id)
      from public.lead_fields f where f.tenant_id=workspace and other.details->>f.id::text<>'' and l.details->>f.id::text<>'' and other.details->f.id::text<>l.details->f.id::text))
   into differs from public.leads l where l.tenant_id=workspace and l.id=keep;
   update public.leads l set source=coalesce(l.source,other.source),details=other.details||(select coalesce(jsonb_object_agg(d.key,d.value),'{}') from jsonb_each(l.details) d where d.value not in ('null','""')),
     tags=(select coalesce(array_agg(t order by t),'{}') from (select distinct t from unnest(l.tags||other.tags) t limit 20) x)
   where l.tenant_id=workspace and l.id=keep;
   delete from public.leads where tenant_id=workspace and id=other.id;
   -- Stops an old request from bringing the merged record back.
   insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,other.id,auth.uid());
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,keep,auth.uid(),'details',left('Merged with duplicate: '||other.name||case when differs<>'' then E'\nIt also had: '||differs else '' end,2000));
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),keep,'duplicate lead merged');
 end loop;
 update public.leads set version=version+1 where tenant_id=workspace and id=keep;
 perform set_config('crm.merging','',true);
end $$;
create or replace function crm_fake.lead_file(workspace uuid,lead uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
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
  'deals',(select coalesce(jsonb_agg(jsonb_build_object('title',d.title,'amount',d.amount,'currency','INR','state',d.state,'expected',d.expected,'created_at',d.created_at,'closed_at',d.closed_at) order by d.created_at,d.id),'[]') from public.deals d where d.tenant_id=workspace and d.lead_id=lead),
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
  'ads',crm_fake.ads_of(workspace,lead));
end $$;
revoke all on function public.lead_deals(uuid,uuid),public.save_deal(uuid,uuid,uuid,integer,text,bigint,date),public.close_deal(uuid,uuid,uuid,integer,text),public.deal_report(uuid,integer) from public,anon;
grant execute on function public.lead_deals(uuid,uuid),public.save_deal(uuid,uuid,uuid,integer,text,bigint,date),public.close_deal(uuid,uuid,uuid,integer,text),public.deal_report(uuid,integer) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
