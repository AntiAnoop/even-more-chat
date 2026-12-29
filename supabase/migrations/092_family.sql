-- Student and parent together (ADR 014, education). Each is a lead of their own, with their own number and permission. An application knows both,
-- and who gets its papers and news, and who gets its fees. Nobody is written to who did not agree: that is checked for the person who gets the message.
alter table crm_fake.applications add column partner_id uuid,add column papers_to_partner boolean not null default false,add column fees_to_partner boolean not null default false,
 add foreign key(tenant_id,partner_id) references public.leads(tenant_id,id),add check(partner_id<>lead_id),add check(partner_id is not null or not papers_to_partner and not fees_to_partner);
create index applications_partner on crm_fake.applications(tenant_id,partner_id) where partner_id is not null;
-- Whoever looks after one of them looks after the other, if it was the same person before.
create function crm_fake.family_follows() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.leads l set assigned=new.assigned where l.tenant_id=new.tenant_id and l.id<>new.id and l.assigned is not distinct from old.assigned
  and l.id in (select a.partner_id from crm_fake.applications a where a.tenant_id=new.tenant_id and a.lead_id=new.id union select a.lead_id from crm_fake.applications a where a.tenant_id=new.tenant_id and a.partner_id=new.id);
 return null;
end $$;
create trigger family_follows after update of assigned on public.leads for each row when (new.assigned is distinct from old.assigned) execute function crm_fake.family_follows();
-- Messages that wait for the wrong person stop. The phone line first, then runs, then the lead: the same order as everywhere (075).
create function crm_fake.change_family(w uuid,application uuid,expected integer,partner uuid,papers boolean,fees boolean) returns void language plpgsql security definer set search_path='' as $$
declare seen crm_fake.applications; a crm_fake.applications;
begin
 select * into seen from crm_fake.applications x where x.tenant_id=w and x.id=application;
 if seen.id is null then raise exception 'refresh_required'; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=w order by n.phone for update;
 if seen.papers_to_partner<>change_family.papers or seen.partner_id is distinct from partner and seen.papers_to_partner then perform crm_fake.stop_application(w,application); end if;
 if seen.fees_to_partner<>change_family.fees or seen.partner_id is distinct from partner and seen.fees_to_partner then
   perform crm_fake.end_event_runs(w,v.id,'payment_changed') from (select x.id from crm_fake.payment_events x join crm_fake.dues d on d.tenant_id=x.tenant_id and d.id=x.due_id where x.tenant_id=w and d.application_id=application order by x.at,x.id) v;
 end if;
 perform public.require_lead_editor(w,seen.lead_id);
 select * into a from crm_fake.applications x where x.tenant_id=w and x.id=application for update;
 if a.id is null or expected is null or a.version<>expected or a.lead_id<>seen.lead_id then raise exception 'refresh_required'; end if;
 update crm_fake.applications x set partner_id=partner,papers_to_partner=change_family.papers,fees_to_partner=change_family.fees,version=x.version+1 where x.tenant_id=w and x.id=application;
end $$;
create function public.set_family(workspace uuid,application uuid,expected integer,partner uuid,papers boolean,fees boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if application is null or papers is null or fees is null or partner is null and (papers or fees) then raise invalid_parameter_value; end if;
 if partner is not null and not crm_fake.own_seen(workspace,partner) then raise insufficient_privilege; end if;
 if exists(select from crm_fake.applications x where x.tenant_id=workspace and x.id=application and x.lead_id=partner) then raise invalid_parameter_value; end if;
 perform crm_fake.change_family(workspace,application,expected,partner,papers,fees);
end $$;
-- Makes the other person a lead of their own, looked after by the same teammate. Somebody with that number who is already here is linked instead.
create function public.add_family(workspace uuid,application uuid,expected integer,request uuid,person text,phone text) returns void language plpgsql security definer set search_path='' as $$
declare a crm_fake.applications; l public.leads; who uuid; clean text:=btrim(person);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if request is null or clean is null or clean='' or not crm_fake.plain(clean,80) or phone is null or phone !~ '^[+][1-9][0-9]{7,14}$' then raise invalid_parameter_value; end if;
 select * into a from crm_fake.applications x where x.tenant_id=workspace and x.id=application;
 if a.id is null then raise exception 'refresh_required'; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 perform public.require_lead_editor(workspace,a.lead_id);
 -- Sent again after a lost answer.
 if a.partner_id=request then return; end if;
 select * into l from public.leads x where x.tenant_id=workspace and x.id=a.lead_id;
 if l.phone=add_family.phone then raise exception 'same_person' using errcode='AP004'; end if;
 select x.id into who from public.leads x where x.tenant_id=workspace and x.phone=add_family.phone and public.visible_lead(workspace,x.assigned) order by x.created_at,x.id limit 1;
 if who is null then
   insert into public.leads(tenant_id,id,name,phone,source,assigned) values(workspace,request,clean,add_family.phone,l.source,l.assigned) on conflict do nothing returning id into who;
   if who is null then raise invalid_parameter_value; end if;
 end if;
 perform crm_fake.change_family(workspace,application,expected,who,false,false);
end $$;
do $$ declare f text; begin
 foreach f in array array['set_family(uuid,uuid,integer,uuid,boolean,boolean)','add_family(uuid,uuid,integer,uuid,text,text)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
-- As in 078, 079, 085, 086, 087 and 091, for both people.
create or replace function crm_fake.application_happened(a crm_fake.applications,what text) returns void language plpgsql set search_path='' as $$
declare e uuid:=gen_random_uuid();
begin
 if not exists(select from public.workflows f where f.tenant_id=a.tenant_id and f.enabled) then return; end if;
 insert into crm_fake.application_events(tenant_id,id,application_id,kind) values(a.tenant_id,e,a.id,what);
 perform crm_fake.raise_event(a.tenant_id,e,'application',case when a.papers_to_partner then a.partner_id else a.lead_id end,what);
end $$;
create or replace function crm_fake.payment_happened(d crm_fake.dues,what text,entry uuid) returns void language plpgsql set search_path='' as $$
declare e uuid:=gen_random_uuid();
begin
 insert into crm_fake.payment_events(tenant_id,id,due_id,kind,due_on,entry_id) values(d.tenant_id,e,d.id,what,d.due_on,entry);
 perform crm_fake.raise_event(d.tenant_id,e,'payment',coalesce((select a.partner_id from crm_fake.applications a where a.tenant_id=d.tenant_id and a.id=d.application_id and a.fees_to_partner),d.lead_id),what);
end $$;
create or replace function crm_fake.application_row(a crm_fake.applications) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead',a.lead_id,'lead_name',l.name,'course',a.course_id,'course_name',c.name,'batch',a.batch_id,'batch_name',b.name,'student',a.student,'parent',a.parent,'parent_phone',a.parent_phone,'state',a.state,'papers',crm_fake.papers_of(a),'fees',crm_fake.fees_of(a),'changed_at',a.changed_at,'partner',a.partner_id,'partner_name',o.name,'partner_ok',coalesce(public.consent_state(a.tenant_id,a.partner_id)='granted',false),'papers_to_partner',a.papers_to_partner,'fees_to_partner',a.fees_to_partner)
 from public.leads l join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id left join crm_fake.items b on b.tenant_id=a.tenant_id and b.id=a.batch_id left join public.leads o on o.tenant_id=a.tenant_id and o.id=a.partner_id where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create or replace function crm_fake.applications_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('course',c.name,'batch',b.name,'student',a.student,'parent',a.parent,'parent_phone',a.parent_phone,'state',a.state,'papers_received',a.papers,'created_at',a.created_at,'changed_at',a.changed_at) order by a.created_at,a.id),'[]')
 from crm_fake.applications a join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id left join crm_fake.items b on b.tenant_id=a.tenant_id and b.id=a.batch_id where a.tenant_id=w and lead in (a.lead_id,a.partner_id)
$$;
create or replace function public.ask_papers(workspace uuid,thread uuid,request uuid,application uuid) returns text language plpgsql security definer set search_path='' as $$
declare a crm_fake.applications; head text; sent text; missing text; result text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or application is null then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 select x.* into a from crm_fake.applications x join crm_fake.threads h on h.tenant_id=x.tenant_id and h.id=thread and h.lead_id in (x.lead_id,x.partner_id) where x.tenant_id=workspace and x.id=application;
 if a.id is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,a.lead_id);
 select x.* into a from crm_fake.applications x where x.tenant_id=workspace and x.id=application and x.lead_id=a.lead_id for update;
 if not found then raise exception 'refresh_required'; end if;
 select 'Papers for '||a.student||', '||c.name||':' into head from crm_fake.items c where c.tenant_id=workspace and c.id=a.course_id;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,head)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 select string_agg('- '||(p->>'name'),E'\n' order by n) into missing from jsonb_array_elements(crm_fake.papers_of(a)) with ordinality x(p,n) where not (p->>'got')::boolean;
 if missing is null or a.state in ('refused','withdrawn') or not crm_fake.section_on(workspace,'applications') then raise exception 'refresh_required'; end if;
 result:=public.demo_reply(workspace,thread,request,head||E'\n'||missing||E'\nPlease send a clear photo or PDF of each one here.');
 -- Somebody just asked, so the automatic reminder counts its days from now.
 if result='queued' then update crm_fake.applications x set waiting_since=clock_timestamp() where x.tenant_id=workspace and x.id=application; end if;
 return result;
end $$;
create or replace function public.send_due(workspace uuid,thread uuid,request uuid,ask uuid,picture text) returns text language plpgsql security definer set search_path='' as $$
declare q crm_fake.payment_requests; d crm_fake.dues; words text; sent text; result text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or ask is null or picture is null or picture not like 'iVBORw0KGgo%' then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.numbers n where n.tenant_id=workspace order by n.phone for update;
 select * into q from crm_fake.payment_requests x where x.tenant_id=workspace and x.id=ask;
 d:=crm_fake.own_due(workspace,q.due_id);
 if not exists(select from crm_fake.threads h where h.tenant_id=workspace and h.id=thread and (h.lead_id=d.lead_id or h.lead_id=(select a.partner_id from crm_fake.applications a where a.tenant_id=workspace and a.id=d.application_id))) then raise exception 'refresh_required'; end if;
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
create or replace function public.lead_dues(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select from public.leads l where l.tenant_id=workspace and l.id=lead and public.visible_lead(workspace,l.assigned)) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.due_row(d)||jsonb_build_object('entries',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'amount',e.amount,'method',e.method,'reference',e.reference,'received_on',e.received_on,
   'undone',exists(select from crm_fake.payment_entries u where u.tenant_id=workspace and u.undoes=e.id)) order by e.at,e.id),'[]') from crm_fake.payment_entries e where e.tenant_id=workspace and e.due_id=d.id and e.undoes is null)) order by d.cancelled_at is not null,d.due_on,d.created_at,d.id),'[]')
  from crm_fake.dues d where d.tenant_id=workspace and (d.lead_id=lead or crm_fake.own_seen(workspace,d.lead_id) and exists(select from crm_fake.applications a where a.tenant_id=workspace and a.id=d.application_id and a.partner_id=lead)));
end $$;
create or replace function public.lead_applications(workspace uuid,lead uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or lead is null or not crm_fake.own_seen(workspace,lead) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.application_row(a) order by a.changed_at desc,a.id),'[]') from crm_fake.applications a where a.tenant_id=workspace and (a.lead_id=lead or a.partner_id=lead and crm_fake.own_seen(workspace,a.lead_id)));
end $$;
create or replace function crm_fake.release_applications() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.applications set lead_id=keep,partner_id=nullif(partner_id,keep),papers_to_partner=papers_to_partner and partner_id<>keep,fees_to_partner=fees_to_partner and partner_id<>keep where tenant_id=old.tenant_id and lead_id=old.id;
  update crm_fake.applications set partner_id=nullif(keep,lead_id),papers_to_partner=papers_to_partner and lead_id<>keep,fees_to_partner=fees_to_partner and lead_id<>keep where tenant_id=old.tenant_id and partner_id=old.id;
 else delete from crm_fake.applications where tenant_id=old.tenant_id and lead_id=old.id;
  -- The other person asked to be erased: their name and number go, the application of the first stays.
  update crm_fake.applications set partner_id=null,papers_to_partner=false,fees_to_partner=false,parent=null,parent_phone=null,student=case when lower(student)=lower(old.name) then 'Erased' else student end,version=version+1 where tenant_id=old.tenant_id and partner_id=old.id; end if;
 return old;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
