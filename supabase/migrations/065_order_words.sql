-- Words from an order or cart in a template sent by an automation: {"from":"order","part":"number"}.
create function crm_fake.state_words(state text,lang text) returns text language sql immutable set search_path='' as $$
 select case when lang like 'hi%' then case state when 'new' then 'मिल गया' when 'confirmed' then 'पक्का' when 'packed' then 'पैक हुआ' when 'shipped' then 'भेजा गया' when 'delivered' then 'पहुँच गया' when 'cancelled' then 'रद्द' else 'वापस आया' end
  else case state when 'new' then 'received' else state end end
$$;
-- The run knows its order or cart by the event that started it, and speaks of the state it started with. Null: there is nothing to say, so the message is not sent.
create function crm_fake.order_part(w uuid,event uuid,part text,lang text) returns text language sql stable set search_path='' as $$
 select coalesce((select case part when 'number' then o.number::text when 'items' then crm_fake.line_text(w,o.id) when 'total' then crm_fake.rupees(o.total) when 'state' then crm_fake.state_words(e.detail,lang) when 'tracking' then o.tracking end
   from public.order_events e join public.orders o on o.tenant_id=e.tenant_id and o.id=e.order_id where e.tenant_id=w and e.id=event),
  (select case part when 'items' then crm_fake.cart_text(c.items) when 'total' then crm_fake.rupees(c.total) when 'link' then c.link end from crm_fake.carts c where c.tenant_id=w and c.id=event))
$$;
create function crm_fake.fill_order(w uuid,event uuid,mapping jsonb,lang text) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_object_agg(m.key,case when m.value->>'from'='order' then jsonb_build_object('from','text','text',case when length(v)>200 then left(v,199)||'…' else v end) else m.value end),'{}')
 from jsonb_each(mapping) m left join lateral crm_fake.order_part(w,event,m.value->>'part',lang) v on m.value->>'from'='order'
$$;
-- Only an automation that starts with an order or a cart has one to speak of.
create function crm_fake.require_order_start(graph jsonb) returns void language plpgsql immutable set search_path='' as $$
begin
 if exists(select from jsonb_array_elements(graph->'steps') s cross join jsonb_each(case when s->>'type'='template' then s->'mapping' else '{}' end) m where m.value->>'from'='order'
   and not case graph->'trigger'->>'type' when 'order' then m.value->>'part' in ('number','items','total','state','tracking') when 'cart' then m.value->>'part' in ('items','total','link') else false end) then raise invalid_parameter_value; end if;
end $$;

-- As before, with words from an order.
CREATE OR REPLACE FUNCTION crm_fake.valid_template_step(w uuid, s jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare t public.templates; rule jsonb;
begin
 select * into t from public.templates p where p.tenant_id=w and p.id::text=s->>'template' and p.state='approved';
 if not found or jsonb_typeof(s->'mapping') is distinct from 'object' or length((s->'mapping')::text)>8000
   or exists(select from unnest(crm_fake.template_variables(t)) n where not s->'mapping'?n) then return false; end if;
 for rule in select value from jsonb_each(s->'mapping') loop
   if jsonb_typeof(rule)<>'object' or not coalesce(case rule->>'from' when 'name' then true
     when 'text' then jsonb_typeof(rule->'text')='string' and length(btrim(rule->>'text')) between 1 and 200
     when 'order' then coalesce(rule->>'part','') in ('number','items','total','state','tracking','link')
     when 'field' then exists(select from public.lead_fields f where f.tenant_id=w and f.id::text=rule->>'field') end,false) then return false; end if;
 end loop;
 return true;
end $function$;
CREATE OR REPLACE FUNCTION public.save_workflow(workspace uuid, workflow uuid, expected integer, title text, graph jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform public.require_marketer(workspace);
 if workflow is null or title is null or btrim(title)='' or not crm_fake.valid_graph(workspace,graph) then raise invalid_parameter_value; end if;
 perform crm_fake.require_assigner(workspace,graph);
 perform crm_fake.require_order_start(graph);
 if expected is null then
   insert into public.workflows(tenant_id,id,name,draft,created_by) values(workspace,workflow,btrim(title),graph,auth.uid()) on conflict do nothing;
   if not found and not exists(select from public.workflows x where x.tenant_id=workspace and x.id=workflow and x.created_by=auth.uid()
     and x.version=0 and x.name=btrim(title) and x.draft=graph) then raise exception 'refresh_required'; end if;
 else
   update public.workflows set name=btrim(title),draft=graph,version=version+1 where tenant_id=workspace and id=workflow and version=expected and created_by=auth.uid();
   if not found then raise exception 'refresh_required'; end if;
 end if;
end $function$;
CREATE OR REPLACE FUNCTION public.publish_workflow(workspace uuid, workflow uuid, expected integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare x public.workflows:=crm_fake.own_workflow(workspace,workflow);
begin
 if x.version<>expected then raise exception 'refresh_required'; end if;
 if not crm_fake.valid_graph(workspace,x.draft) then raise invalid_parameter_value; end if;
 perform crm_fake.require_assigner(workspace,x.draft);
 perform crm_fake.require_order_start(x.draft);
 insert into public.workflow_versions(tenant_id,workflow_id,number,graph,published_by,templates) values(workspace,workflow,x.published+1,x.draft,auth.uid(),
   (select coalesce(jsonb_object_agg(t.id,crm_fake.template_digest(t)),'{}') from public.templates t where t.tenant_id=workspace
     and t.id::text in (select v->>'template' from jsonb_array_elements(x.draft->'steps') v where v->>'type'='template')));
 update public.workflows set published=published+1,enabled=true,version=version+1 where tenant_id=workspace and id=workflow;
end $function$;
CREATE OR REPLACE FUNCTION public.simulate_workflow(workspace uuid, graph jsonb, stage uuid, tags text[], hour integer, answers text[], sample_details jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i integer:=1; following integer; s jsonb; trace jsonb:='[]'; used integer:=0; misses integer:=0; answer text; sample public.leads;
begin
 perform public.require_marketer(workspace);
 if not crm_fake.valid_graph(workspace,graph) or hour is null or hour not between 0 and 23 or cardinality(answers)>30 or jsonb_typeof(sample_details)<>'object' or length(sample_details::text)>20000 then raise invalid_parameter_value; end if;
 perform crm_fake.require_order_start(graph);
 sample.name:='Mira';
 while i<=jsonb_array_length(graph->'steps') loop
   s:=graph->'steps'->(i-1); answer:=null;
   if misses=0 then trace:=trace||jsonb_build_object('step',i,'type',s->>'type','text',case when s->>'type' in ('message','ask') then crm_fake.step_text(s,'Mira')
     when s->>'type'='template' then (select crm_fake.template_message(t,(select coalesce(jsonb_object_agg(key,case when value->>'from' in ('field','order') then jsonb_build_object('from','text','text',t.samples->>key) else value end),'{}')
       from jsonb_each(s->'mapping')),sample) from public.templates t where t.tenant_id=workspace and t.id::text=s->>'template') end); end if;
   if s->>'type'='handoff' then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
   if s->>'type'='ask' then
     used:=used+1; answer:=answers[used];
     if answer is null then return jsonb_build_object('trace',trace,'end','asking'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','answer','text',left(answer,100));
   end if;
   following:=crm_fake.next_step(graph,i,stage,coalesce(tags,'{}'),hour,answer,sample_details);
   if following is null then
     misses:=misses+1;
     if misses=2 then return jsonb_build_object('trace',trace,'end','handed_off'); end if;
     trace:=trace||jsonb_build_object('step',i,'type','retry','text',crm_fake.step_text(s,'Mira'));
   else i:=following; misses:=0; end if;
 end loop;
 return jsonb_build_object('trace',trace,'end','done');
end $function$;
CREATE OR REPLACE FUNCTION crm_fake.template_refusal(why text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
 select 'Template not sent: '||case why when 'turned_off' then 'the automation was turned off' when 'no_lead' then 'this conversation is not linked to a lead'
  when 'opted_out' then 'the customer opted out' when 'no_phone' then 'the lead has no phone number' when 'phone_changed' then 'the phone number changed'
  when 'no_consent' then 'no marketing permission is recorded' when 'access_changed' then 'the author lost access to this lead'
  when 'template_unavailable' then 'the template is no longer approved' when 'template_changed' then 'the template changed after publishing. Publish again to use it'
  when 'human_replied' then 'a person replied' when 'number_off' then 'no WhatsApp number is turned on' when 'chat_busy' then 'another automation is active in this chat'
  when 'missing_data' then 'the lead has no value for part of the message' when 'same_phone' then 'this automation already sent it to this phone number today' when 'too_long' then 'the message is too long with this lead''s details'
  when 'bought' then 'the customer already bought' when 'cart_emptied' then 'the cart was emptied' when 'order_cancelled' then 'the order was cancelled' when 'order_returned' then 'the order was returned'
  when 'paused' then 'sending is paused for this workspace' when 'closed' then 'this workspace is closed'
  else 'daily limit reached' end
$function$;
CREATE OR REPLACE FUNCTION crm_fake.queue_template(w uuid, x crm_fake.runs, s jsonb, lead leads)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare t public.templates; chat uuid; why text; msg text; e uuid:=public.stable_id(x.id::text||':'||x.step||':'||x.misses);
begin
 -- The run may be older than the conversation, so look for one now.
 select h.id into chat from crm_fake.threads h join crm_fake.numbers n on n.tenant_id=h.tenant_id and n.phone=h.phone and n.enabled
 where h.tenant_id=w and h.lead_id=lead.id order by coalesce(h.id=x.thread_id,false) desc,h.last_inbound desc,h.id limit 1;
 why:=crm_fake.template_block(w,x.id,lead.id,(s->>'template')::uuid,chat,lead.phone,x.started_at);
 if why is null and chat is distinct from x.thread_id and exists(select from crm_fake.runs r where r.tenant_id=w and r.thread_id=chat and r.id<>x.id
   and r.state in ('ready','waiting','asking')) then why:='chat_busy'; end if;
 if why is null then select case c.state when 'ordered' then 'bought' when 'emptied' then 'cart_emptied' end into why from crm_fake.carts c where c.tenant_id=w and c.id=x.event_id; end if;
 -- Cancelled or returned since: earlier news about this order is no longer true.
 if why is null then select 'order_'||o.state into why from public.order_events v join public.orders o on o.tenant_id=v.tenant_id and o.id=v.order_id where v.tenant_id=w and v.id=x.event_id and o.state in ('cancelled','returned') and v.detail<>o.state; end if;
 if why is not null then return why; end if;
 select * into t from public.templates where tenant_id=w and id=(s->>'template')::uuid;
 msg:=crm_fake.template_message(t,crm_fake.fill_order(w,x.event_id,s->'mapping',t.language),lead);
 if msg is null then return 'missing_data'; elsif length(msg)>1024 then return 'too_long'; end if;
 perform pg_advisory_xact_lock(7021,hashtext('outbound'));
 -- Two leads can share a number, and merging leads joins their runs. One person gets this template once a day.
 -- Order updates are different news each time, and one change of an order starts an automation once.
 if not exists(select from public.order_events v where v.tenant_id=w and v.id=x.event_id) and exists(select from crm_fake.outbound_intents o join crm_fake.runs r on r.tenant_id=o.tenant_id and r.id=o.run_id
   where o.tenant_id=w and o.phone=lead.phone and o.template_id=t.id and o.state<>'cancelled' and r.id<>x.id and r.workflow_id=x.workflow_id
   and o.created_at>clock_timestamp()-interval '24 hours') then return 'same_phone'; end if;
 -- As campaigns, leave a fifth of the daily limit so people can still reply.
 if crm_fake.campaign_units(w)<1 or crm_fake.reserve(w,'outbound',e,1)<>'reserved' then return 'limit'; end if;
 insert into crm_fake.outbound_intents(tenant_id,id,thread_id,body,run_id,template_id,lead_id,phone) values(w,e,chat,msg,x.id,t.id,lead.id,lead.phone);
 -- The run now belongs to that conversation, so a person's reply there stops it.
 update crm_fake.runs set thread_id=coalesce(chat,thread_id) where tenant_id=w and id=x.id;
 return 'queued';
end $function$;

revoke all on all functions in schema crm_fake from public,anon,authenticated;
