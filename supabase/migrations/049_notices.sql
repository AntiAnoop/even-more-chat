-- Notifications inside the app. A notice stores no name or text; what it points to is looked up when it is read, within the reader's access.
create table crm_fake.notices(
 tenant_id uuid not null, user_id uuid not null, kind text not null check(kind in ('assigned','campaign','limit')), ref uuid not null,
 at timestamptz not null default clock_timestamp(), primary key(tenant_id,user_id,kind,ref),
 foreign key(tenant_id,user_id) references public.memberships(tenant_id,user_id) on delete cascade);
create index notices_ref on crm_fake.notices(tenant_id,ref);
create table crm_fake.notice_reads(
 tenant_id uuid not null, user_id uuid not null, seen_at timestamptz not null, primary key(tenant_id,user_id),
 foreign key(tenant_id,user_id) references public.memberships(tenant_id,user_id) on delete cascade);
alter table crm_fake.notices enable row level security;
alter table crm_fake.notice_reads enable row level security;
revoke all on crm_fake.notices,crm_fake.notice_reads from public,anon,authenticated;
-- The same thing happening again moves the notice up. Old ones of that person go.
create function crm_fake.notify(w uuid,person uuid,what text,target uuid) returns void language plpgsql set search_path='' as $$
begin
 if person is null or person is not distinct from auth.uid() or not exists(select from public.memberships m where m.tenant_id=w and m.user_id=person and m.active) then return; end if;
 delete from crm_fake.notices n where n.tenant_id=w and n.user_id=person and n.at<clock_timestamp()-interval '30 days';
 insert into crm_fake.notices(tenant_id,user_id,kind,ref) values(w,person,what,target) on conflict(tenant_id,user_id,kind,ref) do update set at=clock_timestamp();
end $$;
create function crm_fake.lead_notice() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then delete from crm_fake.notices n where n.tenant_id=old.tenant_id and n.ref=old.id; return old; end if;
 perform crm_fake.notify(new.tenant_id,new.assigned,'assigned',new.id);
 return new;
end $$;
create trigger lead_given after insert on public.leads for each row when(new.assigned is not null) execute function crm_fake.lead_notice();
create trigger lead_given_again after update of assigned on public.leads for each row when(new.assigned is not null and new.assigned is distinct from old.assigned) execute function crm_fake.lead_notice();
create trigger lead_gone after delete on public.leads for each row execute function crm_fake.lead_notice();
create function crm_fake.campaign_notice() returns trigger language plpgsql security definer set search_path='' as $$
begin perform crm_fake.notify(new.tenant_id,new.created_by,'campaign',new.id); return new; end $$;
create trigger campaign_finished after update of state on public.campaigns for each row when(new.state='completed' and old.state<>'completed') execute function crm_fake.campaign_notice();
create function crm_fake.limit_notice() returns trigger language plpgsql security definer set search_path='' as $$
begin perform crm_fake.notify(new.tenant_id,new.asked_by,'limit',new.id); return new; end $$;
create trigger limit_answered after update of state on crm_fake.limit_requests for each row when(new.state<>'open' and old.state='open') execute function crm_fake.limit_notice();

-- Follow-ups need no stored notice: they are due once their time has come. They belong to the lead's agent, or to their author when nobody has the lead.
create function public.my_notices(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); part text; since timestamptz;
begin
 if not public.verified_member() then raise insufficient_privilege; end if;
 select m.role into part from public.memberships m where m.tenant_id=workspace and m.user_id=me and m.active;
 if not found then raise insufficient_privilege; end if;
 since:=coalesce((select r.seen_at from crm_fake.notice_reads r where r.tenant_id=workspace and r.user_id=me),'-infinity');
 return (with every_one as (
   select 'due' as kind,k.id,l.id as lead,k.title||' · '||l.name as text,k.due_at as at from public.tasks k join public.leads l on l.tenant_id=k.tenant_id and l.id=k.lead_id
    where k.tenant_id=workspace and k.done_at is null and k.due_at between clock_timestamp()-interval '30 days' and clock_timestamp() and coalesce(l.assigned,k.created_by)=me and public.visible_lead(workspace,l.assigned) and part<>'analyst'
   union all select 'assigned',l.id,l.id,l.name,n.at from crm_fake.notices n join public.leads l on l.tenant_id=n.tenant_id and l.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='assigned' and l.assigned=me and public.visible_lead(workspace,l.assigned)
   union all select 'campaign',c.id,null,c.name,n.at from crm_fake.notices n join public.campaigns c on c.tenant_id=n.tenant_id and c.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='campaign' and part in ('owner','manager')
   union all select 'limit',q.id,null,q.state,n.at from crm_fake.notices n join crm_fake.limit_requests q on q.tenant_id=n.tenant_id and q.id=n.ref where n.tenant_id=workspace and n.user_id=me and n.kind='limit' and part='owner'
 ) select jsonb_build_object('unread',(select count(*) from every_one e where e.at>since),'now',clock_timestamp(),
   'items',(select coalesce(jsonb_agg(jsonb_build_object('kind',s.kind,'id',s.id,'lead',s.lead,'text',s.text,'at',s.at,'new',s.at>since) order by s.at desc,s.id),'[]') from (select * from every_one order by at desc,id limit 50) s)));
end $$;
-- `upto` is the time the list was made, so a notice that arrives meanwhile stays new.
create function public.see_notices(workspace uuid,upto timestamptz) returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.memberships m where m.tenant_id=workspace and m.user_id=auth.uid() and m.active) then raise insufficient_privilege; end if;
 if upto is null then raise invalid_parameter_value; end if;
 insert into crm_fake.notice_reads as r(tenant_id,user_id,seen_at) values(workspace,auth.uid(),least(upto,clock_timestamp()))
 on conflict(tenant_id,user_id) do update set seen_at=greatest(r.seen_at,excluded.seen_at);
end $$;
revoke all on function public.my_notices(uuid),public.see_notices(uuid,timestamptz) from public,anon;
grant execute on function public.my_notices(uuid),public.see_notices(uuid,timestamptz) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
