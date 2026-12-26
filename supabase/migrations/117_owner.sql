-- For the owner: a warning when nobody answered, a summary of yesterday, and links that open a chat.
create table crm_fake.owner_settings(
 tenant_id uuid primary key references public.tenants(id), wait_minutes integer check(wait_minutes in (15,30,60,180,1440)), summary boolean not null default false,
 chat_number text check(chat_number ~ '^[1-9][0-9]{7,14}$'), version integer not null default 0);
create table crm_fake.chat_links(
 tenant_id uuid not null references public.tenants(id), id uuid not null, name text not null check(length(name) between 1 and 40 and name=btrim(name) and name !~ '[[:cntrl:]]'),
 words text not null check(length(words) between 1 and 100 and words=btrim(words) and words !~ '[[:cntrl:]]'), created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id));
-- Two links with the same words could not be told apart in the count.
create unique index chat_links_words on crm_fake.chat_links(tenant_id,lower(words));
do $$ declare t text; begin
 foreach t in array array['owner_settings','chat_links'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create function crm_fake.leads_team(w uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.verified_member() and exists(select from public.memberships m where m.tenant_id=w and m.user_id=auth.uid() and m.active and m.role in ('owner','manager')) $$;

create function public.alert_settings(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 -- Reading takes no lock, so not require_workspace_owner.
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active and m.role='owner') then raise insufficient_privilege; end if;
 return coalesce((select jsonb_build_object('wait',s.wait_minutes,'summary',s.summary,'version',s.version) from crm_fake.owner_settings s where s.tenant_id=workspace),jsonb_build_object('wait',null,'summary',false,'version',0));
end $$;
create function public.save_alerts(workspace uuid,expected integer,wait_minutes integer,summary boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if expected is null or summary is null or wait_minutes is not null and wait_minutes not in (15,30,60,180,1440) then raise invalid_parameter_value; end if;
 insert into crm_fake.owner_settings(tenant_id) values(workspace) on conflict do nothing;
 update crm_fake.owner_settings s set wait_minutes=save_alerts.wait_minutes,summary=save_alerts.summary,version=s.version+1 where s.tenant_id=workspace and s.version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
create function public.save_chat_number(workspace uuid,expected integer,chat_number text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 if expected is null or chat_number is null or chat_number !~ '^[1-9][0-9]{7,14}$' then raise invalid_parameter_value; end if;
 insert into crm_fake.owner_settings(tenant_id) values(workspace) on conflict do nothing;
 update crm_fake.owner_settings s set chat_number=save_chat_number.chat_number,version=s.version+1 where s.tenant_id=workspace and s.version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
-- people: how many different customers wrote the words of this link. The longest words win when two links begin the same way.
create function public.chat_links(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.leads_team(workspace) then raise insufficient_privilege; end if;
 return (with wrote as materialized(select x.id,count(distinct i.contact) as people from crm_fake.inbound i cross join lateral (select l.id from crm_fake.chat_links l where l.tenant_id=workspace and starts_with(lower(btrim(i.body)),lower(l.words)) order by length(l.words) desc limit 1) x
   where i.tenant_id=workspace and i.kind='text' group by 1)
  select jsonb_build_object('number',(select s.chat_number from crm_fake.owner_settings s where s.tenant_id=workspace),'version',coalesce((select s.version from crm_fake.owner_settings s where s.tenant_id=workspace),0),
   'links',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'words',l.words,'people',coalesce(w.people,0)) order by l.created_at,l.id),'[]') from crm_fake.chat_links l left join wrote w on w.id=l.id where l.tenant_id=workspace)));
end $$;
create function public.add_chat_link(workspace uuid,chat_link uuid,link_name text,link_words text) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.chat_links;
begin
 if not crm_fake.leads_team(workspace) then raise insufficient_privilege; end if;
 if chat_link is null or coalesce(btrim(link_name),'')='' or coalesce(btrim(link_words),'')='' then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended('chat_links'||workspace,0));
 select * into old from crm_fake.chat_links l where l.tenant_id=workspace and l.id=chat_link;
 if found then if old.name=btrim(link_name) and old.words=btrim(link_words) then return; end if; raise exception 'refresh_required'; end if;
 if (select count(*) from crm_fake.chat_links l where l.tenant_id=workspace)>=30 then raise program_limit_exceeded; end if;
 insert into crm_fake.chat_links(tenant_id,id,name,words) values(workspace,chat_link,btrim(link_name),btrim(link_words));
end $$;
create function public.remove_chat_link(workspace uuid,chat_link uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 if not crm_fake.leads_team(workspace) then raise insufficient_privilege; end if;
 delete from crm_fake.chat_links l where l.tenant_id=workspace and l.id=chat_link;
end $$;
-- Yesterday, by the clock of the workspace. A manager of one team gets the numbers of that team.
create function public.day_summary(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare zone text; today date; since timestamptz; upto timestamptz;
begin
 if not crm_fake.leads_team(workspace) then raise insufficient_privilege; end if;
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 today:=crm_fake.today(workspace); since:=(today-1)::timestamp at time zone zone; upto:=today::timestamp at time zone zone;
 return (with seen as materialized(select l.id,l.created_at from public.leads l where l.tenant_id=workspace and public.visible_lead(workspace,l.assigned)),
  chats as materialized(select c.id from crm_fake.threads c where c.tenant_id=workspace and (c.lead_id in (select s.id from seen s) or c.lead_id is null and workspace=any((select public.full_workspaces())::uuid[])))
  select jsonb_build_object('day',today-1,'leads',(select count(*) from seen s where s.created_at>=since and s.created_at<upto),
   'wrote',(select count(distinct m.thread_id) from crm_fake.inbound i join crm_fake.messages m on m.tenant_id=i.tenant_id and m.inbound_id=i.id where i.tenant_id=workspace and i.kind='text' and least(i.occurred_at,i.received_at)>=since and least(i.occurred_at,i.received_at)<upto and m.thread_id in (select c.id from chats c)),
   'replies',(select count(*) from crm_fake.outbound_intents o where o.tenant_id=workspace and o.created_by is not null and o.state<>'cancelled' and o.created_at>=since and o.created_at<upto and o.thread_id in (select c.id from chats c)),
   'money',case when crm_fake.section_on(workspace,'payments') then (select coalesce(sum(e.amount),0) from crm_fake.payment_entries e join crm_fake.dues d on d.tenant_id=e.tenant_id and d.id=e.due_id where e.tenant_id=workspace and d.kind='collect' and e.amount>0 and e.received_on=today-1 and d.lead_id in (select s.id from seen s)
     and not exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=e.id)) end,
   'visits',case when crm_fake.section_on(workspace,'visits') then (select count(*) from crm_fake.visits v where v.tenant_id=workspace and v.state='planned' and v.starts>=upto and v.starts<(today+1)::timestamp at time zone zone and v.lead_id in (select s.id from seen s)) end));
end $$;
-- As in 059, with chats nobody answered in time and the morning summary. Both are worked out when asked, so an answer takes the warning away.
create or replace function public.my_notices(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); part text; since timestamptz; patience interval; daily boolean; morning timestamptz;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select m.role into part from public.memberships m where m.tenant_id=workspace and m.user_id=me and m.active;
 if not found then raise insufficient_privilege; end if;
 since:=coalesce((select r.seen_at from crm_fake.notice_reads r where r.tenant_id=workspace and r.user_id=me),'-infinity');
 select make_interval(mins=>s.wait_minutes),s.summary into patience,daily from crm_fake.owner_settings s where s.tenant_id=workspace;
 select (crm_fake.today(workspace)+time '09:00') at time zone t.time_zone into morning from public.tenants t where t.id=workspace;
 return (with every_one as (
   select 'due' as kind,k.id,l.id as lead,k.title||' · '||l.name as text,k.due_at as at from public.tasks k join public.leads l on l.tenant_id=k.tenant_id and l.id=k.lead_id
    where k.tenant_id=workspace and k.done_at is null and k.due_at between clock_timestamp()-interval '30 days' and clock_timestamp() and coalesce(l.assigned,k.created_by)=me and public.visible_lead(workspace,l.assigned) and part<>'analyst'
   union all select 'assigned',l.id,l.id,l.name,n.at from crm_fake.notices n join public.leads l on l.tenant_id=n.tenant_id and l.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='assigned' and l.assigned=me and public.visible_lead(workspace,l.assigned)
   union all select 'campaign',c.id,null,c.name,n.at from crm_fake.notices n join public.campaigns c on c.tenant_id=n.tenant_id and c.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='campaign' and part in ('owner','manager') and exists(select from public.memberships x where x.tenant_id=workspace and x.user_id=me and x.active and x.may_campaign)
   union all select 'limit',q.id,null,q.state,n.at from crm_fake.notices n join crm_fake.limit_requests q on q.tenant_id=n.tenant_id and q.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='limit' and part='owner'
   -- "Waiting" means the same as on Home: a person has not answered. A reply of the bot does not count.
   union all select 'waiting',c.id,null,coalesce(l.name,''),w.first+patience from crm_fake.threads c left join public.leads l on l.tenant_id=c.tenant_id and l.id=c.lead_id
    cross join lateral (select min(least(i.occurred_at,i.received_at)) as first from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id where m.tenant_id=workspace and m.thread_id=c.id and i.kind='text' and i.body<>'[erased]'
      and least(i.occurred_at,i.received_at)>coalesce((select max(o.created_at) from crm_fake.outbound_intents o where o.tenant_id=workspace and o.thread_id=c.id and o.created_by is not null and o.state<>'cancelled'),'-infinity')) w
    where patience is not null and part<>'analyst' and c.tenant_id=workspace and not c.opted_out and c.done_at is null and w.first+patience between clock_timestamp()-interval '30 days' and clock_timestamp()
     and case when c.lead_id is null then workspace=any((select public.full_workspaces())::uuid[]) else public.visible_lead(workspace,l.assigned) end
   union all select 'summary',workspace,null,(crm_fake.today(workspace)-1)::text,morning where daily and part in ('owner','manager') and morning<=clock_timestamp()
 ) select jsonb_build_object('unread',(select count(*) from every_one e where e.at>since),'now',clock_timestamp(),
   'items',(select coalesce(jsonb_agg(jsonb_build_object('kind',s.kind,'id',s.id,'lead',s.lead,'text',s.text,'at',s.at,'new',s.at>since) order by s.at desc,s.id),'[]') from (select * from every_one order by at desc,id limit 50) s)));
end $$;
do $$ declare f text; begin
 foreach f in array array['alert_settings(uuid)','save_alerts(uuid,integer,integer,boolean)','save_chat_number(uuid,integer,text)','chat_links(uuid)','add_chat_link(uuid,uuid,text,text)','remove_chat_link(uuid,uuid)','day_summary(uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
