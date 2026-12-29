-- Gift cards with a balance, inside Offers, and target schemes for dealer companies.
create table crm_fake.gift_cards(
 tenant_id uuid not null references public.tenants(id), id uuid not null, code text not null check(code ~ '^[0-9A-F]{12}$'), amount bigint not null check(amount between 100 and 1000000000),
 -- buyer: the customer who bought it. for_name: whom it is for, as they told us.
 buyer uuid, for_name text not null default '' check(length(for_name)<=60 and for_name !~ '[[:cntrl:]]'), ends_on date not null check(ends_on between date '2020-01-01' and date '2100-01-01'), stopped_at timestamptz, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), unique(tenant_id,code), foreign key(tenant_id,buyer) references public.leads(tenant_id,id));
create index gift_cards_of on crm_fake.gift_cards(tenant_id,buyer) where buyer is not null;
-- amount is negative when it undoes an earlier use.
create table crm_fake.gift_uses(
 tenant_id uuid not null, id uuid not null, card_id uuid not null, amount bigint not null check(amount<>0), note text not null default '' check(length(note)<=80 and note !~ '[[:cntrl:]]'), undoes uuid, actor uuid not null, at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id), foreign key(tenant_id,card_id) references crm_fake.gift_cards(tenant_id,id) on delete cascade);
create index gift_uses_of on crm_fake.gift_uses(tenant_id,card_id); create unique index gift_uses_undone on crm_fake.gift_uses(tenant_id,undoes) where undoes is not null;
create table crm_fake.schemes(
 tenant_id uuid not null references public.tenants(id), id uuid not null, title text not null check(length(title) between 1 and 80 and title=btrim(title) and title !~ '[[:cntrl:]]'), target bigint not null check(target between 100 and 100000000000), reward text not null check(length(reward) between 1 and 200 and reward=btrim(reward) and reward !~ '[[:cntrl:]]'),
 starts_on date not null, ends_on date not null, version integer not null default 0, created_by uuid not null, created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), check(starts_on between date '2020-01-01' and ends_on and ends_on<=date '2100-01-01'));
create table crm_fake.scheme_given(
 tenant_id uuid not null, scheme_id uuid not null, dealer_id uuid not null, actor uuid not null, at timestamptz not null default clock_timestamp(), primary key(tenant_id,scheme_id,dealer_id),
 foreign key(tenant_id,scheme_id) references crm_fake.schemes(tenant_id,id) on delete cascade, foreign key(tenant_id,dealer_id) references crm_fake.dealers(tenant_id,id) on delete cascade);
do $$ declare t text; begin
 foreach t in array array['gift_cards','gift_uses','schemes','scheme_given'] loop
  execute format('alter table crm_fake.%I enable row level security',t); execute format('revoke all on crm_fake.%I from public,anon,authenticated',t);
  execute format('create trigger open_only before insert or update on crm_fake.%I for each row execute function public.refuse_closed()',t);
 end loop;
end $$;
create trigger section_open before insert on crm_fake.gift_cards for each row execute function crm_fake.refuse_hidden('offers');
create trigger section_open before insert on crm_fake.schemes for each row execute function crm_fake.refuse_hidden('dealers');
-- A card is money somebody paid for, so it stays when its buyer is erased, without any name.
create function crm_fake.release_gifts() returns trigger language plpgsql security definer set search_path='' as $$
declare keep uuid:=nullif(current_setting('crm.merging',true),'')::uuid;
begin
 if current_setting('crm.deleting',true)=old.tenant_id::text then return old; end if;
 if keep is not null then update crm_fake.gift_cards set buyer=keep where tenant_id=old.tenant_id and buyer=old.id;
 else update crm_fake.gift_uses u set note='' where u.tenant_id=old.tenant_id and u.card_id in (select c.id from crm_fake.gift_cards c where c.tenant_id=old.tenant_id and c.buyer=old.id);
  update crm_fake.gift_cards set buyer=null,for_name='' where tenant_id=old.tenant_id and buyer=old.id; end if;
 return old;
end $$;
create trigger release_gifts before delete on public.leads for each row execute function crm_fake.release_gifts();

create function crm_fake.gift_left(c crm_fake.gift_cards) returns bigint language sql stable set search_path='' as $$select c.amount-coalesce((select sum(u.amount) from crm_fake.gift_uses u where u.tenant_id=c.tenant_id and u.card_id=c.id),0)::bigint$$;
create function crm_fake.gift_state(c crm_fake.gift_cards) returns text language sql stable set search_path='' as $$
 select case when c.stopped_at is not null then 'stopped' when crm_fake.gift_left(c)<=0 then 'used' when c.ends_on<crm_fake.today(c.tenant_id) then 'over' else 'live' end $$;
create function crm_fake.gift_row(c crm_fake.gift_cards) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',c.id,'code',c.code,'amount',c.amount,'left',crm_fake.gift_left(c),'state',crm_fake.gift_state(c),'for_name',c.for_name,'ends_on',c.ends_on,
  'buyer',(select l.name from public.leads l where l.tenant_id=c.tenant_id and l.id=c.buyer and public.visible_lead(c.tenant_id,l.assigned)),
  'uses',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'amount',x.amount,'note',x.note,'at',x.at,'undone',x.undone) order by x.at desc,x.id),'[]') from (select u.*,exists(select from crm_fake.gift_uses z where z.tenant_id=u.tenant_id and z.undoes=u.id) as undone from crm_fake.gift_uses u where u.tenant_id=c.tenant_id and u.card_id=c.id and u.undoes is null order by u.at desc,u.id limit 10) x)) $$;
create function crm_fake.gift_code(typed text) returns text language sql immutable set search_path='' as $$select regexp_replace(upper(coalesce(typed,'')),'[^0-9A-Z]','','g')$$;
-- Owners and managers see all cards. Everybody else finds a card only by its whole code.
create function public.list_gift_cards(workspace uuid,search text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare words text:=lower(btrim(coalesce(search,''))); typed text:=crm_fake.gift_code(search); boss boolean:=crm_fake.leads_team(workspace);
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if length(words)>60 then raise invalid_parameter_value; end if;
 return jsonb_build_object('today',crm_fake.today(workspace),'may_use',crm_fake.may_record(workspace),'owed',case when boss then (select coalesce(sum(crm_fake.gift_left(c)),0) from crm_fake.gift_cards c where c.tenant_id=workspace and crm_fake.gift_state(c)='live') end,
  'cards',(select coalesce(jsonb_agg(crm_fake.gift_row(c) order by c.created_at desc,c.id),'[]') from (select x.* from crm_fake.gift_cards x where x.tenant_id=workspace and (x.code=typed or boss and (words='' or strpos(lower(x.for_name),words)>0 or length(typed)>=4 and strpos(x.code,typed)>0
   or exists(select from public.leads l where l.tenant_id=workspace and l.id=x.buyer and public.visible_lead(workspace,l.assigned) and strpos(lower(l.name),words)>0))) order by x.created_at desc,x.id limit 50) c));
end $$;
create function public.add_gift_card(workspace uuid,card uuid,amount bigint,for_name text,ends_on date,buyer uuid) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.gift_cards; clean text:=btrim(coalesce(for_name,''));
begin
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 if buyer is not null then perform public.require_lead_editor(workspace,buyer); end if;
 if card is null or amount is null or ends_on is null or ends_on<crm_fake.today(workspace) then raise invalid_parameter_value; end if;
 insert into crm_fake.gift_cards(tenant_id,id,code,amount,buyer,for_name,ends_on,created_by) values(workspace,card,upper(substr(replace(gen_random_uuid()::text,'-',''),21,12)),amount,buyer,clean,ends_on,auth.uid()) on conflict(tenant_id,id) do nothing;
 if found then return; end if;
 select * into old from crm_fake.gift_cards c where c.tenant_id=workspace and c.id=card;
 if (old.amount,old.for_name,old.ends_on,old.buyer) is distinct from (add_gift_card.amount,clean,add_gift_card.ends_on,add_gift_card.buyer) then raise exception 'refresh_required'; end if;
end $$;
create function public.use_gift_card(workspace uuid,card uuid,gift_use uuid,amount bigint,reason text) returns void language plpgsql security definer set search_path='' as $$
declare c crm_fake.gift_cards; old crm_fake.gift_uses; clean text:=btrim(coalesce(reason,''));
begin
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 if gift_use is null or coalesce(amount,0)<=0 or length(clean)>80 then raise invalid_parameter_value; end if;
 select * into c from crm_fake.gift_cards x where x.tenant_id=workspace and x.id=card for update;
 if not found then raise insufficient_privilege; end if;
 select * into old from crm_fake.gift_uses u where u.tenant_id=workspace and u.id=gift_use;
 if found then if old.card_id=card and old.amount=use_gift_card.amount and old.note=clean and old.undoes is null then return; end if; raise exception 'refresh_required'; end if;
 if crm_fake.gift_state(c)<>'live' or amount>crm_fake.gift_left(c) then raise exception 'refresh_required'; end if;
 insert into crm_fake.gift_uses(tenant_id,id,card_id,amount,note,actor) values(workspace,gift_use,card,amount,clean,auth.uid());
end $$;
create function public.undo_gift_use(workspace uuid,gift_use uuid) returns void language plpgsql security definer set search_path='' as $$
declare u crm_fake.gift_uses;
begin
 if not crm_fake.may_record(workspace) then raise insufficient_privilege; end if;
 select * into u from crm_fake.gift_uses x where x.tenant_id=workspace and x.id=gift_use;
 if u.id is null then raise insufficient_privilege; end if;
 if u.undoes is not null then raise invalid_parameter_value; end if;
 perform 1 from crm_fake.gift_cards c where c.tenant_id=workspace and c.id=u.card_id for update;
 if exists(select from crm_fake.gift_uses x where x.tenant_id=workspace and x.undoes=gift_use) then return; end if;
 insert into crm_fake.gift_uses(tenant_id,id,card_id,amount,note,undoes,actor) values(workspace,gen_random_uuid(),u.card_id,-u.amount,u.note,gift_use,auth.uid());
end $$;
create function public.stop_gift_card(workspace uuid,card uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 update crm_fake.gift_cards c set stopped_at=coalesce(c.stopped_at,clock_timestamp()) where c.tenant_id=workspace and c.id=card;
 if not found then raise insufficient_privilege; end if;
end $$;
-- The cards bought by the person of this chat that can still be used.
create function public.chat_gifts(workspace uuid,thread uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(crm_fake.gift_row(c) order by c.created_at desc,c.id),'[]') from crm_fake.gift_cards c join crm_fake.threads h on h.tenant_id=c.tenant_id and h.lead_id=c.buyer where c.tenant_id=workspace and h.id=thread and crm_fake.gift_state(c)='live');
end $$;
create function public.send_gift(workspace uuid,thread uuid,request uuid,card uuid) returns text language plpgsql security definer set search_path='' as $$
declare c crm_fake.gift_cards; sent text; shown text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or card is null then raise invalid_parameter_value; end if;
 select x.* into c from crm_fake.gift_cards x join crm_fake.threads h on h.tenant_id=x.tenant_id and h.lead_id=x.buyer where x.tenant_id=workspace and x.id=card and h.id=thread;
 if c.id is null then raise exception 'refresh_required'; end if;
 shown:=substr(c.code,1,4)||'-'||substr(c.code,5,4)||'-'||substr(c.code,9,4);
 select o.body into sent from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request;
 if found then return case when strpos(sent,'Gift card: ')=1 and strpos(sent,shown)>0 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 if crm_fake.gift_state(c)<>'live' or not crm_fake.section_on(workspace,'offers') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,concat_ws(E'\n','Gift card: '||crm_fake.rupees(crm_fake.gift_left(c)),'For: '||nullif(c.for_name,''),'Code: '||shown,
  'Last date: '||extract(day from c.ends_on)||' '||(array['January','February','March','April','May','June','July','August','September','October','November','December'])[extract(month from c.ends_on)::integer]||' '||extract(year from c.ends_on),'Show this code when you pay. Keep it safe: whoever has the code can use it.'));
end $$;
create function crm_fake.gifts_of(w uuid,person uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('amount',c.amount,'left',crm_fake.gift_left(c),'for_name',c.for_name,'ends_on',c.ends_on,'state',crm_fake.gift_state(c),'bought',c.created_at) order by c.created_at,c.id),'[]') from crm_fake.gift_cards c where c.tenant_id=w and c.buyer=person $$;

-- Orders of a company in the days of a scheme, by the clock of the workspace. Cancelled and returned orders do not count.
create function public.list_schemes(workspace uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('today',crm_fake.today(workspace),'schemes',coalesce(jsonb_agg(jsonb_build_object('id',s.id,'version',s.version,'title',s.title,'target',s.target,'reward',s.reward,'starts_on',s.starts_on,'ends_on',s.ends_on,
   'dealers',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'area',x.area,'sold',x.sold,'given',x.given) order by x.sold desc,lower(x.name),x.id),'[]') from (select d.id,d.name,d.area,coalesce(sum(o.total),0) as sold,exists(select from crm_fake.scheme_given g where g.tenant_id=workspace and g.scheme_id=s.id and g.dealer_id=d.id) as given
     from crm_fake.dealers d left join crm_fake.dealer_people p on p.tenant_id=workspace and p.dealer_id=d.id left join public.leads l on l.tenant_id=workspace and l.id=p.lead_id and public.visible_lead(workspace,l.assigned)
     left join public.orders o on o.tenant_id=workspace and o.lead_id=l.id and o.state not in ('cancelled','returned') and o.created_at>=s.starts_on::timestamp at time zone t.time_zone and o.created_at<(s.ends_on+1)::timestamp at time zone t.time_zone
     where d.tenant_id=workspace and crm_fake.sees_dealer(workspace,d.id) group by d.id,d.name,d.area having coalesce(sum(o.total),0)>0 or exists(select from crm_fake.scheme_given g where g.tenant_id=workspace and g.scheme_id=s.id and g.dealer_id=d.id) order by 4 desc,lower(d.name),d.id limit 50) x)) order by s.ends_on desc,s.created_at desc,s.id),'[]'))
  from (select z.* from crm_fake.schemes z where z.tenant_id=workspace order by z.ends_on desc,z.created_at desc,z.id limit 20) s cross join (select q.time_zone from public.tenants q where q.id=workspace) t);
end $$;
create function public.save_scheme(workspace uuid,scheme uuid,expected integer,title text,goal bigint,prize text,starts_on date,ends_on date) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.schemes;
begin
 perform public.require_lead_manager(workspace);
 if scheme is null or goal is null or starts_on is null or ends_on is null or starts_on>ends_on or coalesce(btrim(title),'')='' or coalesce(btrim(prize),'')='' then raise invalid_parameter_value; end if;
 if expected is null then
  insert into crm_fake.schemes(tenant_id,id,title,target,reward,starts_on,ends_on,created_by) values(workspace,scheme,btrim(title),goal,btrim(prize),starts_on,ends_on,auth.uid()) on conflict do nothing;
  if found then return; end if;
  select * into old from crm_fake.schemes s where s.tenant_id=workspace and s.id=scheme;
  if (old.title,old.target,old.reward,old.starts_on,old.ends_on) is distinct from (btrim(save_scheme.title),save_scheme.goal,btrim(save_scheme.prize),save_scheme.starts_on,save_scheme.ends_on) then raise exception 'refresh_required'; end if;
  return;
 end if;
 update crm_fake.schemes s set title=btrim(save_scheme.title),target=save_scheme.goal,reward=btrim(save_scheme.prize),starts_on=save_scheme.starts_on,ends_on=save_scheme.ends_on,version=s.version+1 where s.tenant_id=workspace and s.id=scheme and s.version=expected;
 if not found then raise exception 'refresh_required'; end if;
end $$;
create function public.remove_scheme(workspace uuid,scheme uuid,expected integer) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 delete from crm_fake.schemes s where s.tenant_id=workspace and s.id=scheme and s.version=expected;
 if not found and exists(select from crm_fake.schemes s where s.tenant_id=workspace and s.id=scheme) then raise exception 'refresh_required'; end if;
end $$;
create function public.mark_scheme(workspace uuid,scheme uuid,dealer uuid,given boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_lead_manager(workspace);
 if given is null then raise invalid_parameter_value; end if;
 if not exists(select from crm_fake.schemes s where s.tenant_id=workspace and s.id=scheme) or not crm_fake.sees_dealer(workspace,dealer) then raise insufficient_privilege; end if;
 if given then insert into crm_fake.scheme_given(tenant_id,scheme_id,dealer_id,actor) values(workspace,scheme,dealer,auth.uid()) on conflict do nothing;
 else delete from crm_fake.scheme_given g where g.tenant_id=workspace and g.scheme_id=scheme and g.dealer_id=dealer; end if;
end $$;
-- As in 118, with gift cards added.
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
  'ads',crm_fake.ads_of(workspace,lead),'orders',crm_fake.orders_of(workspace,lead),'assistant',crm_fake.assistant_of(workspace,lead),'properties',crm_fake.properties_of(workspace,lead),'applications',crm_fake.applications_of(workspace,lead),'visits',crm_fake.visits_of(workspace,lead),'memberships',crm_fake.passes_of(workspace,lead),'quotes',crm_fake.quotes_of(workspace,lead),'jobs',crm_fake.jobs_of(workspace,lead),'stays',crm_fake.stays_of(workspace,lead),'bookings',crm_fake.bookings_of(workspace,lead),'drives',crm_fake.drives_of(workspace,lead),'tables',crm_fake.tables_of(workspace,lead),'filings',crm_fake.filings_of(workspace,lead),'company',(select jsonb_build_object('name',d.name,'area',d.area,'part',p.part) from crm_fake.dealer_people p join crm_fake.dealers d on d.tenant_id=p.tenant_id and d.id=p.dealer_id where p.tenant_id=workspace and p.lead_id=lead),'sent_goods',(select coalesce(jsonb_agg(jsonb_build_object('order',o.number,'goods',crm_fake.part_text(p),'carrier',p.carrier,'reference',p.reference,'left_on',p.left_on,'undone',p.undone) order by o.number,p.n),'[]') from crm_fake.order_parts p join public.orders o on o.tenant_id=p.tenant_id and o.id=p.order_id where p.tenant_id=workspace and o.lead_id=lead),'payments',crm_fake.dues_of(workspace,lead),'rewards',crm_fake.rewards_of(workspace,lead),'gift_cards',crm_fake.gifts_of(workspace,lead),'own_sections',crm_fake.own_of(workspace,lead));
end $function$;
do $$ declare f text; begin
 foreach f in array array['list_gift_cards(uuid,text)','add_gift_card(uuid,uuid,bigint,text,date,uuid)','use_gift_card(uuid,uuid,uuid,bigint,text)','undo_gift_use(uuid,uuid)','stop_gift_card(uuid,uuid)','chat_gifts(uuid,uuid)','send_gift(uuid,uuid,uuid,uuid)','list_schemes(uuid)','save_scheme(uuid,uuid,integer,text,bigint,text,date,date)','remove_scheme(uuid,uuid,integer)','mark_scheme(uuid,uuid,uuid,boolean)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
