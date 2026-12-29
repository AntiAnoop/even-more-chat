-- Loyalty points and refer a friend, inside Offers. Points come from money a person recorded, and go when it is taken back or refunded.
create table crm_fake.reward_settings(
 tenant_id uuid primary key references public.tenants(id), enabled boolean not null, spend bigint not null check(spend between 100 and 100000000), worth bigint not null check(worth between 1 and spend),
 minimum integer not null check(minimum between 0 and 1000000), friend integer not null check(friend between 0 and 1000000), version integer not null default 0);
-- payment: the payment entry that gave or took these points. It has no reference, so the points outlive a removed payment.
create table crm_fake.reward_entries(
 tenant_id uuid not null references public.tenants(id), id uuid not null default gen_random_uuid(), lead_id uuid not null, kind text not null check(kind in ('earned','friend','returned','added','used')), points bigint not null check(points<>0 and abs(points)<=100000000),
 note text not null default '' check(length(note)<=80 and note !~ '[[:cntrl:]]'), payment uuid, due_id uuid, actor uuid, at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id));
create index reward_entries_of on crm_fake.reward_entries(tenant_id,lead_id,at desc); create index reward_entries_payment on crm_fake.reward_entries(tenant_id,payment) where payment is not null; create index reward_entries_due on crm_fake.reward_entries(tenant_id,due_id) where due_id is not null;
-- Who brought whom. payment: the first payment of the friend, once both got their points.
create table crm_fake.friends(
 tenant_id uuid not null references public.tenants(id), lead_id uuid not null, by_lead uuid not null, payment uuid, at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,lead_id), foreign key(tenant_id,lead_id) references public.leads(tenant_id,id), foreign key(tenant_id,by_lead) references public.leads(tenant_id,id), check(lead_id<>by_lead));
create index friends_by on crm_fake.friends(tenant_id,by_lead);
do $$ declare t text; begin
 foreach t in array array['reward_settings','reward_entries','friends'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create function crm_fake.release_rewards() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then
  update crm_fake.reward_entries set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
  -- Joining a person with the friend they brought leaves nobody who brought anybody.
  delete from crm_fake.friends f where f.tenant_id=old.tenant_id and (f.lead_id=old.id and (f.by_lead=keep or exists(select from crm_fake.friends k where k.tenant_id=old.tenant_id and k.lead_id=keep)) or f.lead_id=keep and f.by_lead=old.id);
  update crm_fake.friends set lead_id=keep where tenant_id=old.tenant_id and lead_id=old.id;
  update crm_fake.friends set by_lead=keep where tenant_id=old.tenant_id and by_lead=old.id;
 else
  delete from crm_fake.friends f where f.tenant_id=old.tenant_id and old.id in (f.lead_id,f.by_lead);
  delete from crm_fake.reward_entries where tenant_id=old.tenant_id and lead_id=old.id;
 end if;
 return old;
end $$;
create trigger release_rewards before delete on public.leads for each row execute function crm_fake.release_rewards();

create function crm_fake.points_of(w uuid,person uuid) returns bigint language sql stable set search_path='' as $$select coalesce(sum(e.points),0)::bigint from crm_fake.reward_entries e where e.tenant_id=w and e.lead_id=person$$;
-- The code of a customer is worked out, not stored: seven signs, the same every time.
create function crm_fake.friend_code(w uuid,person uuid) returns text language sql immutable set search_path='' as $$select upper(substr(md5(w::text||person::text),1,7))$$;
create function crm_fake.reward_money() returns trigger language plpgsql security definer set search_path='' as $$
declare d crm_fake.dues; s crm_fake.reward_settings; f crm_fake.friends; got bigint; back bigint;
begin
 select * into d from crm_fake.dues x where x.tenant_id=new.tenant_id and x.id=new.due_id;
 -- An entry that is taken back takes back whatever it did, also after points were switched off.
 if new.undoes is not null then
  insert into crm_fake.reward_entries(tenant_id,lead_id,kind,points,payment,due_id,actor) select e.tenant_id,e.lead_id,'returned',-e.points,new.id,e.due_id,new.actor from crm_fake.reward_entries e where e.tenant_id=new.tenant_id and e.payment=new.undoes;
  update crm_fake.friends x set payment=null where x.tenant_id=new.tenant_id and x.payment=new.undoes; return new;
 end if;
 if d.kind='refund' then
  -- The same share of the points goes back as of the money, and never more than that payment gave.
  select coalesce(sum(e.points),0) into got from crm_fake.reward_entries e where e.tenant_id=new.tenant_id and e.due_id=d.of_due and e.lead_id=d.lead_id and e.kind in ('earned','returned');
  back:=least(got,ceil(got::numeric*new.amount/nullif(crm_fake.due_paid(new.tenant_id,d.of_due)-(select coalesce(sum(p.amount),0) from crm_fake.payment_entries p join crm_fake.dues r on r.tenant_id=p.tenant_id and r.id=p.due_id where r.tenant_id=new.tenant_id and r.of_due=d.of_due and p.id<>new.id),0))::bigint);
  if back>0 then insert into crm_fake.reward_entries(tenant_id,lead_id,kind,points,payment,due_id,actor) values(new.tenant_id,d.lead_id,'returned',-back,new.id,d.of_due,new.actor); end if;
  return new;
 end if;
 select * into s from crm_fake.reward_settings x where x.tenant_id=new.tenant_id and x.enabled;
 if s.tenant_id is null or not crm_fake.section_on(new.tenant_id,'offers') then return new; end if;
 got:=least(new.amount/s.spend,100000000);
 if got>0 then insert into crm_fake.reward_entries(tenant_id,lead_id,kind,points,payment,due_id,actor) values(new.tenant_id,d.lead_id,'earned',got,new.id,d.id,new.actor); end if;
 if s.friend>0 then
  update crm_fake.friends x set payment=new.id where x.tenant_id=new.tenant_id and x.lead_id=d.lead_id and x.payment is null returning * into f;
  if found then insert into crm_fake.reward_entries(tenant_id,lead_id,kind,points,payment,actor) values(new.tenant_id,f.lead_id,'friend',s.friend,new.id,new.actor),(new.tenant_id,f.by_lead,'friend',s.friend,new.id,new.actor); end if;
 end if;
 return new;
end $$;
create trigger reward_money after insert on crm_fake.payment_entries for each row execute function crm_fake.reward_money();

create function public.reward_setup(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('on',coalesce(s.enabled,false),'spend',coalesce(s.spend,10000),'worth',coalesce(s.worth,100),'minimum',coalesce(s.minimum,0),'friend',coalesce(s.friend,0),'version',coalesce(s.version,0),
  'totals',case when crm_fake.leads_team(workspace) then (select jsonb_build_object('given',coalesce(sum(e.points) filter(where e.kind<>'used'),0),'used',coalesce(-sum(e.points) filter(where e.kind='used'),0)) from crm_fake.reward_entries e where e.tenant_id=workspace) end)
  from (select 1) one left join crm_fake.reward_settings s on s.tenant_id=workspace);
end $$;
create function public.save_reward_setup(workspace uuid,expected integer,turned_on boolean,spend bigint,worth bigint,minimum integer,friend_points integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if expected is null or turned_on is null or coalesce(spend not between 100 and 100000000,true) or coalesce(worth not between 1 and spend,true) or coalesce(minimum not between 0 and 1000000,true) or coalesce(friend_points not between 0 and 1000000,true) then raise invalid_parameter_value; end if;
 if turned_on and not crm_fake.section_on(workspace,'offers') then raise exception 'refresh_required'; end if;
 if expected=0 then insert into crm_fake.reward_settings(tenant_id,enabled,spend,worth,minimum,friend,version) values(workspace,turned_on,spend,worth,minimum,friend_points,1) on conflict do nothing;
 else update crm_fake.reward_settings s set enabled=turned_on,spend=save_reward_setup.spend,worth=save_reward_setup.worth,minimum=save_reward_setup.minimum,friend=friend_points,version=s.version+1 where s.tenant_id=workspace and s.version=expected; end if;
 if not found then raise exception 'refresh_required'; end if;
end $$;
create function public.lead_rewards(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('on',coalesce(s.enabled,false) and crm_fake.section_on(workspace,'offers'),'points',crm_fake.points_of(workspace,lead),'worth',coalesce(s.worth,0),'minimum',coalesce(s.minimum,0),'friend',coalesce(s.friend,0),'code',crm_fake.friend_code(workspace,lead),
  -- A name is shown only to people who may see that customer.
  'by',(select jsonb_build_object('name',case when public.visible_lead(workspace,l.assigned) then l.name end,'done',f.payment is not null) from crm_fake.friends f join public.leads l on l.tenant_id=f.tenant_id and l.id=f.by_lead where f.tenant_id=workspace and f.lead_id=lead),
  'brought',(select count(*) from crm_fake.friends f where f.tenant_id=workspace and f.by_lead=lead),
  'fresh',not exists(select from crm_fake.payment_entries e join crm_fake.dues d on d.tenant_id=e.tenant_id and d.id=e.due_id where d.tenant_id=workspace and d.lead_id=lead and d.kind='collect' and e.amount>0 and not exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=e.id)),
  'entries',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'kind',x.kind,'points',x.points,'note',x.note,'at',x.at) order by x.at desc,x.id),'[]') from (select * from crm_fake.reward_entries e where e.tenant_id=workspace and e.lead_id=lead order by e.at desc,e.id limit 20) x))
  from (select 1) one left join crm_fake.reward_settings s on s.tenant_id=workspace);
end $$;
-- Giving points by hand is for owners and managers. Using them is for everybody who works with this customer.
create function public.change_points(workspace uuid,lead uuid,reward uuid,points integer,reason text) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.reward_entries; s crm_fake.reward_settings;
begin
 -- Locks the lead, so the same points cannot be used twice at once.
 perform public.require_lead_editor(workspace,lead);
 if points>0 then perform public.require_lead_manager(workspace); end if;
 if reward is null or coalesce(points,0)=0 or abs(points::bigint)>1000000 or reason is null or length(btrim(reason))>80 then raise invalid_parameter_value; end if;
 select * into old from crm_fake.reward_entries e where e.tenant_id=workspace and e.id=reward;
 if found then if old.lead_id=lead and old.points=change_points.points and old.note=btrim(reason) then return; end if; raise exception 'refresh_required'; end if;
 select * into s from crm_fake.reward_settings x where x.tenant_id=workspace;
 if not coalesce(s.enabled,false) or not crm_fake.section_on(workspace,'offers') then raise exception 'refresh_required'; end if;
 if points<0 and (-points<s.minimum or -points>crm_fake.points_of(workspace,lead)) then raise exception 'refresh_required'; end if;
 insert into crm_fake.reward_entries(tenant_id,id,lead_id,kind,points,note,actor) values(workspace,reward,lead,case when points>0 then 'added' else 'used' end,points,btrim(reason),auth.uid());
end $$;
-- Only for a new customer: after the first payment nobody brought them any more.
create function public.set_friend(workspace uuid,lead uuid,friend_code text) returns text language plpgsql security definer set search_path='' as $$
declare found_by uuid[]; clean text:=upper(btrim(coalesce(friend_code,'')));
begin
 perform public.require_lead_editor(workspace,lead);
 if clean !~ '^[0-9A-F]{7}$' then return 'unknown'; end if;
 if not coalesce((select s.enabled and s.friend>0 from crm_fake.reward_settings s where s.tenant_id=workspace),false) or not crm_fake.section_on(workspace,'offers') then raise exception 'refresh_required'; end if;
 found_by:=array(select l.id from public.leads l where l.tenant_id=workspace and crm_fake.friend_code(workspace,l.id)=clean limit 2);
 if cardinality(found_by)<>1 then return 'unknown'; end if;
 if found_by[1]=lead then return 'same'; end if;
 if exists(select from crm_fake.friends f where f.tenant_id=workspace and f.lead_id=lead) then return case when exists(select from crm_fake.friends f where f.tenant_id=workspace and f.lead_id=lead and f.by_lead=found_by[1]) then 'saved' else 'already' end; end if;
 if not (public.lead_rewards(workspace,lead)->>'fresh')::boolean then return 'old'; end if;
 -- Two people cannot have brought each other.
 if exists(select from crm_fake.friends f where f.tenant_id=workspace and f.lead_id=found_by[1] and f.by_lead=lead) then return 'same'; end if;
 insert into crm_fake.friends(tenant_id,lead_id,by_lead) values(workspace,lead,found_by[1]);
 return 'saved';
end $$;
create function public.remove_friend(workspace uuid,lead uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_editor(workspace,lead);
 delete from crm_fake.friends f where f.tenant_id=workspace and f.lead_id=lead and f.payment is null;
end $$;
create function public.send_points(workspace uuid,thread uuid,request uuid) returns text language plpgsql security definer set search_path='' as $$
declare s crm_fake.reward_settings; person uuid; sent text; have bigint;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null then raise invalid_parameter_value; end if;
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when strpos(sent,'Your points: ')=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 select h.lead_id into person from crm_fake.threads h where h.tenant_id=workspace and h.id=thread;
 select * into s from crm_fake.reward_settings x where x.tenant_id=workspace;
 if person is null or not coalesce(s.enabled,false) or not crm_fake.section_on(workspace,'offers') then raise exception 'refresh_required'; end if;
 have:=greatest(0,crm_fake.points_of(workspace,person));
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n','Your points: '||have||', worth '||crm_fake.rupees(have*s.worth),case when s.minimum>1 then 'You can use them from '||s.minimum||' points.' end,'You get 1 point for every '||crm_fake.rupees(s.spend)||' you pay.',
  case when s.friend>0 then 'Bring a friend: they tell us your code '||crm_fake.friend_code(workspace,person)||'. After their first payment you both get '||s.friend||' points.' end));
end $$;
create function crm_fake.rewards_of(w uuid,person uuid) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('points',crm_fake.points_of(w,person),'entries',(select coalesce(jsonb_agg(jsonb_build_object('kind',e.kind,'points',e.points,'note',e.note,'at',e.at) order by e.at,e.id),'[]') from crm_fake.reward_entries e where e.tenant_id=w and e.lead_id=person),
  'brought_by_a_friend',exists(select from crm_fake.friends f where f.tenant_id=w and f.lead_id=person),'friends_brought',(select count(*) from crm_fake.friends f where f.tenant_id=w and f.by_lead=person))
$$;
-- As in 114, with rewards added.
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'company',(select jsonb_build_object('name',d.name,'area',d.area,'part',p.part) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead),'sent_goods',(select coalesce(jsonb_agg(jsonb_build_object('order',o.number,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by o.number,p.n),'[]') from crm_fake.order_parts p join public.orders o on o.tenant_id=p.tenant_id and o.id=p.order_id where p.tenant_id=workspace and o.lead_id=lead),'payments',crm_fake.dues_of(workspace,lead),'rewards',crm_fake.rewards_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['reward_setup(uuid)','save_reward_setup(uuid,integer,boolean,bigint,bigint,integer,integer)','lead_rewards(uuid,uuid)','change_points(uuid,uuid,uuid,integer,text)','set_friend(uuid,uuid,text)','remove_friend(uuid,uuid)','send_points(uuid,uuid,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
