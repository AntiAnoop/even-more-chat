-- Pictures and PDF files in chats. A file has the same ID as its message, so sending, limits, STOP and access stay with the message.
create table crm_fake.chat_files(
 tenant_id uuid not null, id uuid not null, thread_id uuid not null, type text not null check(type in ('image/jpeg','image/png','application/pdf')),
 name text not null check(length(name) between 1 and 100 and name !~ '[[:cntrl:]/\\]'), bytes bytea not null check(octet_length(bytes) between 1 and 1048576),
 created_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), foreign key(tenant_id,thread_id) references crm_fake.threads(tenant_id,id));
create index chat_files_thread on crm_fake.chat_files(tenant_id,thread_id);
create index chat_files_old on crm_fake.chat_files(tenant_id,created_at);
alter table crm_fake.chat_files enable row level security;
revoke all on crm_fake.chat_files from public,anon,authenticated;
create trigger open_only before insert on crm_fake.chat_files for each row execute function public.refuse_closed();

-- The type comes from the content, never from the name. At most 1 MB each and 40 MB for a workspace.
create function crm_fake.keep_file(w uuid,chat uuid,message uuid,data text,title text) returns void
language plpgsql set search_path='' as $$
declare content bytea; kind text; label text:=btrim(regexp_replace(coalesce(title,''),'[[:cntrl:]/\\]','','g'));
begin
 -- The length is checked first, so an oversized upload is never decoded.
 if data is null or length(data)>1398104 or length(data)%4<>0 or data !~ '^[A-Za-z0-9+/]+={0,2}$' then raise invalid_parameter_value; end if;
 content:=decode(data,'base64');
 kind:=case when substring(content from 1 for 3)='\xffd8ff'::bytea then 'image/jpeg' when substring(content from 1 for 8)='\x89504e470d0a1a0a'::bytea then 'image/png'
  when substring(content from 1 for 5)='\x255044462d'::bytea then 'application/pdf' end;
 if kind is null or octet_length(content)>1048576 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7045,hashtext(w::text));
 if (select coalesce(sum(octet_length(bytes)),0) from crm_fake.chat_files where tenant_id=w)+octet_length(content)>41943040 then
   raise exception 'file_space_full' using errcode='54000'; end if;
 insert into crm_fake.chat_files(tenant_id,id,thread_id,type,name,bytes) values(w,message,chat,kind,left(coalesce(nullif(label,''),'file'),100),content);
end $$;
-- One call, so a file is never stored without its message. The same request sent twice counts once.
create function public.send_file(workspace uuid,thread uuid,request uuid,data text,title text,caption text) returns text
language plpgsql security definer set search_path='' as $$
declare result text; words text; stored crm_fake.chat_files;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or data is null or length(data)>1398104 then raise invalid_parameter_value; end if;
 words:=coalesce(nullif(btrim(caption,E' \t\r\n'),''),case when data like 'JVBERi%' then '📄 '||left(coalesce(nullif(btrim(regexp_replace(title,'[[:cntrl:]]','','g')),''),'file'),100) else '📷 Photo' end);
 if length(words)>1024 then raise invalid_parameter_value; end if;
 if exists(select from crm_fake.outbound_intents o where o.tenant_id=workspace and o.id=request) then
   select * into stored from crm_fake.chat_files f where f.tenant_id=workspace and f.id=request;
   if not found or stored.thread_id<>thread or translate(encode(stored.bytes,'base64'),E'\n','')<>data then return 'conflict'; end if;
   return public.demo_reply(workspace,thread,request,words);
 end if;
 result:=public.demo_reply(workspace,thread,request,words);
 if result='queued' then perform crm_fake.keep_file(workspace,thread,request,data,title); end if;
 return result;
end $$;
-- Null when it was removed by the clean-up.
create function public.read_file(workspace uuid,thread uuid,message uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('type',f.type,'name',f.name,'data',translate(encode(f.bytes,'base64'),E'\n','')) from crm_fake.chat_files f where f.tenant_id=workspace and f.thread_id=read_file.thread and f.id=message);
end $$;
-- Practice only: a customer sends a file. A real connection would download it from Meta first.
create function crm_fake.practice_file(w uuid,chat uuid,data text,title text,caption text) returns uuid
language plpgsql set search_path='' as $$
declare h crm_fake.threads; message uuid;
begin
 select * into strict h from crm_fake.threads where tenant_id=w and id=chat;
 perform crm_fake.ingest(h.phone,gen_random_uuid(),h.contact,'text',coalesce(nullif(btrim(caption),''),case when data like 'JVBERi%' then '📄 '||title else '📷 Photo' end),clock_timestamp());
 select i.id into strict message from crm_fake.inbound i where i.tenant_id=w and i.phone=h.phone and i.contact=h.contact order by i.received_at desc,i.id desc limit 1;
 perform crm_fake.keep_file(w,chat,message,data,title);
 return message;
end $$;
-- The five functions below are as before, and now also cover files.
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
 delete from public.tasks t where t.tenant_id=workspace and t.lead_id=lead;
 delete from public.lead_activity a where a.tenant_id=workspace and a.lead_id=lead;
 delete from public.leads x where x.tenant_id=workspace and x.id=lead;
 perform set_config('crm.erasing','',true);
 insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),lead,'lead erased');
end $$;
create or replace function crm_fake.clean_up(batch integer) returns integer
language plpgsql set search_path='' as $$
declare item record; n integer; total integer:=0;
begin
 if batch is null or batch not between 1 and 5000 then raise invalid_parameter_value; end if;
 update crm_fake.inbound i set body='[removed]' where (i.tenant_id,i.id) in (
   select x.tenant_id,x.id from public.tenants t join crm_fake.inbound x on x.tenant_id=t.id and x.received_at<clock_timestamp()-make_interval(days=>t.keep_days)
   join crm_fake.jobs j on j.tenant_id=x.tenant_id and j.inbound_id=x.id and (j.finished_at is not null or j.failed_at is not null) where x.body not in ('[removed]','[erased]') limit batch);
 get diagnostics n=row_count; total:=total+n;
 update crm_fake.outbound_intents o set body='[removed]' where (o.tenant_id,o.id) in (
   select x.tenant_id,x.id from public.tenants t join crm_fake.outbound_intents x on x.tenant_id=t.id and x.created_at<clock_timestamp()-make_interval(days=>t.keep_days)
   where x.body not in ('[removed]','[erased]') and x.state not in ('queued','sending') limit batch);
 get diagnostics n=row_count; total:=total+n;
 update crm_fake.recipients r set body='[removed]' where (r.tenant_id,r.id) in (
   select x.tenant_id,x.id from public.tenants t join public.campaigns c on c.tenant_id=t.id and c.scheduled_at<clock_timestamp()-make_interval(days=>t.keep_days)
   join crm_fake.recipients x on x.tenant_id=c.tenant_id and x.campaign_id=c.id where x.body<>'[removed]' and x.state not in ('pending','sending') limit batch);
 get diagnostics n=row_count; total:=total+n;
 delete from crm_fake.automation_events e where (e.tenant_id,e.id) in (
   select x.tenant_id,x.id from public.tenants t join crm_fake.automation_events x on x.tenant_id=t.id and x.done_at<clock_timestamp()-make_interval(days=>t.keep_days) limit batch);
 get diagnostics n=row_count; total:=total+n;
 delete from crm_fake.webhook_deliveries d where (d.tenant_id,d.id) in (
   select x.tenant_id,x.id from crm_fake.webhook_deliveries x where x.state in ('delivered','failed') and x.created_at<clock_timestamp()-interval '30 days' limit batch);
 get diagnostics n=row_count; total:=total+n;
 delete from crm_fake.chat_files f where (f.tenant_id,f.id) in (
   select y.tenant_id,y.id from public.tenants t join crm_fake.chat_files y on y.tenant_id=t.id and y.created_at<clock_timestamp()-make_interval(days=>t.keep_days)
   where not exists(select from crm_fake.outbound_intents o where o.tenant_id=y.tenant_id and o.id=y.id and o.state in ('queued','sending')) limit batch);
 get diagnostics n=row_count; total:=total+n;
 for item in select i.tenant_id,i.id from crm_fake.images i where i.used_at<clock_timestamp()-interval '1 day'
   and not exists(select from public.templates t where t.tenant_id=i.tenant_id and t.header_image=i.id) order by i.used_at limit batch loop
   -- A template saved at this very moment keeps its picture, and the rest of the clean-up goes on.
   begin
     delete from crm_fake.images i where i.tenant_id=item.tenant_id and i.id=item.id and i.used_at<clock_timestamp()-interval '1 day';
     get diagnostics n=row_count; total:=total+n;
   exception when foreign_key_violation then null; end;
 end loop;
 return total;
end $$;
create or replace function public.demo_thread(workspace uuid,thread uuid,before timestamptz default null,before_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare h crm_fake.threads; reply text; items jsonb; n integer; notes jsonb; since timestamptz;
begin
 if not public.verified_member() or not crm_fake.sender_allowed(workspace,thread,auth.uid())
 then raise insufficient_privilege; end if;
 if (before is null)<>(before_id is null) then raise invalid_parameter_value; end if;
 select * into strict h from crm_fake.threads where tenant_id=workspace and id=thread;
 reply:=case
   when h.opted_out or exists(select from crm_fake.inbound i where i.tenant_id=workspace
     and i.phone=h.phone and i.contact=h.contact and i.kind='opt_out') then 'opted_out'
   when not exists(select from crm_fake.numbers x where x.tenant_id=workspace
     and x.phone=h.phone and x.enabled) then 'disabled'
   when h.last_inbound<=clock_timestamp()-interval '24 hours' then 'window_closed'
   else 'open' end;
 -- One extra row shows whether anything older is left.
 with every_item as (
   select i.id,'in' as direction,i.body,least(i.occurred_at,i.received_at) as at,null::text as state,false as bot,null::text as progress
   from crm_fake.messages m join crm_fake.inbound i on i.tenant_id=m.tenant_id and i.id=m.inbound_id
   where m.tenant_id=workspace and m.thread_id=thread
   union all
   select o.id,'out',o.body,o.created_at,o.state,o.run_id is not null,o.progress from crm_fake.outbound_intents o
   where o.tenant_id=workspace and o.thread_id=thread
 ), page as (
   select * from every_item e where before is null or (e.at,e.id)<(before,before_id) order by e.at desc,e.id desc limit 51
 ), shown as (select * from page order by at desc,id desc limit 50)
 select (select count(*) from page),coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('file',(select jsonb_build_object('type',f.type,'name',f.name,'size',octet_length(f.bytes))
   from crm_fake.chat_files f where f.tenant_id=workspace and f.thread_id=thread and f.id=s.id)) order by s.at,s.id),'[]') into n,items from shown s;
 -- Notes from this page's oldest message up to the previous page's oldest. The last page takes everything earlier.
 since:=case when n>50 then (items->0->>'at')::timestamptz end;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'body',x.body,'at',x.at,'author',case when x.author=auth.uid() then 'You' else coalesce(case when v.role='owner' then u.email::text else (select case p.role when 'agent' then 'Teammate' else initcap(p.role) end from public.memberships p where p.tenant_id=x.tenant_id and p.user_id=x.author) end,'Former teammate') end,
   'can_remove',x.author=auth.uid() or v.role in ('owner','manager')) order by x.at,x.id),'[]') into notes
 from crm_fake.thread_notes x join public.memberships v on v.tenant_id=x.tenant_id and v.user_id=auth.uid() and v.active left join auth.users u on u.id=x.author
 where x.tenant_id=workspace and x.thread_id=thread and x.body is not null and (since is null or x.at>=since) and (before is null or x.at<before);
 return jsonb_build_object('reply',reply,'items',items,'notes',notes,'more',n>50,'can_settle',exists(select from public.memberships v
   where v.tenant_id=workspace and v.user_id=auth.uid() and v.active and v.role in ('owner','manager')));
end $$;
create or replace function public.usage_overview(workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare zone text; reset timestamptz:=(((clock_timestamp() at time zone 'UTC')::date+1)::timestamp at time zone 'UTC');
begin
 perform public.require_workspace_owner(workspace);
 select t.time_zone into zone from public.tenants t where t.id=workspace;
 return jsonb_build_object('zone',zone,'resets',to_char(reset at time zone zone,'FMHH12:MI am'),'campaigns',crm_fake.campaign_units(workspace),
  'meters',(select jsonb_agg(crm_fake.meter(workspace,r)||jsonb_build_object('request',(select jsonb_build_object('state',l.state,'why',l.why,'answer',l.answer,'granted',l.granted,'at',coalesce(l.decided_at,l.asked_at))
    from crm_fake.limit_requests l where l.tenant_id=workspace and l.resource=r order by l.asked_at desc,l.id limit 1)) order by n) from unnest(array['outbound','automation']) with ordinality x(r,n)),
  -- Each limit here is enforced elsewhere. No limit means there is no fixed one.
  'counts',jsonb_build_array(
   jsonb_build_object('name','leads','used',(select count(*) from public.leads where tenant_id=workspace),'limit',null),
   jsonb_build_object('name','import','used',null,'limit',500),
   jsonb_build_object('name','templates','used',(select count(*) from public.templates where tenant_id=workspace),'limit',null),
   jsonb_build_object('name','pictures','used',(select coalesce(sum(octet_length(bytes)),0) from crm_fake.images where tenant_id=workspace),'limit',10485760),
   jsonb_build_object('name','files','used',(select coalesce(sum(octet_length(bytes)),0) from crm_fake.chat_files where tenant_id=workspace),'limit',41943040),
   jsonb_build_object('name','notes','used',(select coalesce(max(n),0) from (select count(*) n from crm_fake.thread_notes where tenant_id=workspace group by thread_id) x),'limit',500),
   jsonb_build_object('name','stages','used',(select count(*) from public.pipeline_stages where tenant_id=workspace),'limit',12),
   jsonb_build_object('name','fields','used',(select count(*) from public.lead_fields where tenant_id=workspace and not archived),'limit',30),
   jsonb_build_object('name','forms','used',(select count(*) from crm_fake.ad_forms where tenant_id=workspace),'limit',20),
   jsonb_build_object('name','keys','used',(select count(*) from public.api_keys where tenant_id=workspace and revoked_at is null and expires_at>clock_timestamp()),'limit',10),
   jsonb_build_object('name','webhooks','used',(select count(*) from crm_fake.webhooks where tenant_id=workspace and removed_at is null),'limit',5)));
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
revoke all on function public.send_file(uuid,uuid,uuid,text,text,text),public.read_file(uuid,uuid,uuid) from public,anon;
grant execute on function public.send_file(uuid,uuid,uuid,text,text,text),public.read_file(uuid,uuid,uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
-- These check the owner with a row lock, which a read-only transaction refuses. The Supabase API uses one for stable functions.
alter function public.usage_overview(uuid) volatile;
alter function public.ad_overview(uuid) volatile;
alter function public.list_unconfirmed(uuid) volatile;
