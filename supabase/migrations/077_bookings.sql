-- A booking tracks a buyer's progress. Only mark_unit reserves the property.
alter table public.deals
 add column kind text not null default 'deal',
 add column item_id uuid,
 add column step text,
 add constraint booking_item foreign key(tenant_id,item_id) references crm_fake.items(tenant_id,id) on delete set null (item_id),
 add constraint booking_state check(
   (kind='deal' and step is null and item_id is null) or
   (kind='booking' and step is not null and
    ((step in ('enquiry','visited','negotiating') and state='open' and item_id is not null)
      or (step='booked' and state='won') or (step='withdrawn' and state='lost'))));
create unique index booking_active on public.deals(tenant_id,item_id) where kind='booking' and state='open';

create function public.advance_booking(workspace uuid,lead uuid,deal uuid,unit uuid,expected integer,next_step text,unit_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare d public.deals; label text; rev integer;
begin
 perform public.require_lead_editor(workspace,lead);
 if deal is null or unit is null or next_step is null or next_step not in ('enquiry','visited','negotiating','booked','withdrawn') then raise invalid_parameter_value; end if;
 select * into d from public.deals b where b.tenant_id=workspace and b.id=deal;
 if found then
   if d.kind<>'booking' or d.lead_id<>lead or d.item_id is distinct from unit then raise insufficient_privilege; end if;
   if d.step=next_step and ((expected is null and d.version=0 and d.created_by=auth.uid()) or (expected>=0 and expected=d.version-1)) then return; end if;
 end if;
 if expected is null then
   if d.id is not null or next_step<>'enquiry' then raise invalid_parameter_value; end if;
   if not crm_fake.section_on(workspace,'properties') then raise exception 'section_hidden' using errcode='SC001'; end if;
   select i.version into rev from crm_fake.items i where i.tenant_id=workspace and i.id=unit and i.kind='unit' for update;
   if not found or rev is distinct from unit_version then raise exception 'refresh_required'; end if;
   if exists(select from crm_fake.live_claim(workspace,unit) c where c.id is not null and (c.state<>'hold' or c.lead_id is distinct from lead)) then raise exception 'taken' using errcode='IT001'; end if;
   if (select count(*) from public.deals b where b.tenant_id=workspace and b.lead_id=lead)>=50 then raise exception 'too_many' using errcode='54000'; end if;
   label:=btrim(left(crm_fake.unit_name(workspace,unit),100));
   insert into public.deals(tenant_id,id,lead_id,title,created_by,kind,item_id,step)
    values(workspace,deal,lead,label,auth.uid(),'booking',unit,next_step);
 else
   if d.id is null or d.version<>expected or d.state<>'open' then raise exception 'refresh_required'; end if;
   if next_step<>'withdrawn' and (d.step,next_step) not in (('enquiry','visited'),('visited','negotiating'),('negotiating','booked')) then raise invalid_parameter_value; end if;
   -- Both booking paths finalize through the property claim trigger.
   if next_step='booked' then
     perform public.mark_unit(workspace,unit,unit_version,'booked',lead,null);
     if not exists(select from public.deals b where b.tenant_id=workspace and b.id=deal and b.step='booked') then raise exception 'refresh_required'; end if;
     return;
   end if;
   label:=d.title;
   update public.deals b set step=next_step,version=b.version+1,
     state=case next_step when 'withdrawn' then 'lost' else 'open' end,
     closed_at=case when next_step='withdrawn' then clock_timestamp() end
     where b.tenant_id=workspace and b.id=deal and b.version=advance_booking.expected;
   if not found then raise exception 'refresh_required'; end if;
 end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal',case next_step when 'visited' then 'Booking visited' when 'negotiating' then 'Booking negotiating' when 'withdrawn' then 'Booking withdrawn' else 'Booking enquiry' end||': '||label);
end $$;
revoke all on function public.advance_booking(uuid,uuid,uuid,uuid,integer,text,integer) from public,anon;
grant execute on function public.advance_booking(uuid,uuid,uuid,uuid,integer,text,integer) to authenticated;

create or replace function public.lead_deals(workspace uuid,lead uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'title',d.title,'amount',d.amount,'state',d.state,'expected',d.expected,'version',d.version,'kind',d.kind,'step',d.step,'unit',d.item_id,'unit_version',i.version) order by d.state<>'open',d.expected nulls last,d.created_at,d.id),'[]')
 from public.deals d
 join public.leads l on l.tenant_id=d.tenant_id and l.id=d.lead_id
 left join crm_fake.items i on i.tenant_id=d.tenant_id and i.id=d.item_id
 where d.tenant_id=workspace and d.lead_id=lead and public.visible_lead(workspace,l.assigned)
$$;
-- `expected` is the version. Without one it is a new deal, and sending the same one again changes nothing. At most 50 for a person.
create or replace function public.save_deal(workspace uuid,lead uuid,deal uuid,expected integer,label text,rupees bigint,due date) returns void
language plpgsql security definer set search_path='' as $$
declare old public.deals; clean text:=btrim(label);
begin
 perform public.require_lead_editor(workspace,lead);
 if deal is null or clean is null or length(clean) not between 1 and 100 or clean ~ '[[:cntrl:]]' or rupees not between 0 and 1000000000
   or due not between date '2000-01-01' and date '2100-01-01' then raise invalid_parameter_value; end if;
 select * into old from public.deals d where d.tenant_id=workspace and d.id=deal for update;
 if old.kind='booking' then raise insufficient_privilege; end if;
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
create or replace function public.close_deal(workspace uuid,lead uuid,deal uuid,expected integer,result text) returns void
language plpgsql security definer set search_path='' as $$
declare label text;
begin
 perform public.require_lead_editor(workspace,lead);
 if result is null or result not in ('open','won','lost') then raise invalid_parameter_value; end if;
 if not exists(select from public.deals d where d.tenant_id=workspace and d.id=deal and d.lead_id=lead and d.kind='deal') then raise insufficient_privilege; end if;
 update public.deals d set state=result,closed_at=case when result<>'open' then clock_timestamp() end,version=version+1
 where d.tenant_id=workspace and d.id=deal and d.version=close_deal.expected and d.state<>result returning d.title into label;
 if not found then raise exception 'refresh_required'; end if;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,lead,auth.uid(),'deal',case result when 'won' then 'Deal won: ' when 'lost' then 'Deal lost: ' else 'Deal reopened: ' end||label);
end $$;

-- The property grid can also confirm or sell a unit without opening the lead.
create function crm_fake.finish_booking() returns trigger language plpgsql set search_path='' as $$
begin
 update public.deals d set
   state=case when d.lead_id=new.lead_id then 'won' else 'lost' end,
   step=case when d.lead_id=new.lead_id then 'booked' else 'withdrawn' end,
   closed_at=clock_timestamp(),version=version+1
 where d.tenant_id=new.tenant_id and d.item_id=new.item_id and d.kind='booking' and d.state='open';
 return new;
end $$;
create trigger finish_booking after insert on crm_fake.item_claims for each row when (new.state in ('booked','sold')) execute function crm_fake.finish_booking();
create function crm_fake.protect_booking() returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select from public.tenants t where t.id=old.tenant_id and t.closed_at is null) and exists(select from public.deals d where d.tenant_id=old.tenant_id and d.item_id=old.id and d.state='open') then raise exception 'taken' using errcode='IT001'; end if;
 return old;
end $$;
create trigger protect_booking before delete on crm_fake.items for each row when (old.kind='unit') execute function crm_fake.protect_booking();
revoke all on function crm_fake.finish_booking(),crm_fake.protect_booking() from public,anon,authenticated;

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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead));
end $function$;

-- During final workspace deletion the cleanup loop removes dependants and retries blocked parents.
create or replace function crm_fake.release_claims() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.item_claims set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
 else
   delete from crm_fake.item_claims where tenant_id=old.tenant_id and lead_id=old.id and (ended_at is not null or state='hold');
   update crm_fake.item_claims set lead_id=null where tenant_id=old.tenant_id and lead_id=old.id;
 end if;
 return old;
end $$;

-- During final workspace deletion the cleanup loop removes dependants and retries blocked parents.
create or replace function crm_fake.release_places() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if exists(select from crm_fake.visits a where a.tenant_id=old.tenant_id and a.item_id=old.id and a.state='planned' and a.ends>clock_timestamp()) then raise exception 'visits_planned' using errcode='VS002'; end if;
 update crm_fake.visits set item_id=null where tenant_id=old.tenant_id and item_id=old.id;
 return old;
end $$;
