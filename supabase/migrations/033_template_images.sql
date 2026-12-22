-- An optional header (short text or one picture) and footer on a template.
-- Pictures stay in this private table for now. Only save_image, read_image and the clean-up touch them.
create table crm_fake.images(
 tenant_id uuid not null references public.tenants(id), id uuid not null,
 type text not null check(type in ('image/jpeg','image/png')), bytes bytea not null check(octet_length(bytes) between 1 and 1048576),
 digest bytea not null, created_by uuid not null, created_at timestamptz not null default clock_timestamp(),
 used_at timestamptz not null default clock_timestamp(), primary key(tenant_id,id), unique(tenant_id,digest));
create index images_old on crm_fake.images(used_at);
alter table crm_fake.images enable row level security;
revoke all on crm_fake.images from public,anon,authenticated;
create trigger open_only before insert on crm_fake.images for each row execute function public.refuse_closed();

create function public.save_image(workspace uuid,request uuid,data text) returns uuid
language plpgsql security definer set search_path='' as $$
declare content bytea; kind text; hash bytea; found_id uuid;
begin
 perform public.require_marketer(workspace);
 -- The length is checked first, so an oversized upload is never decoded.
 if request is null or data is null or length(data)>1398104 or length(data)%4<>0 or data !~ '^[A-Za-z0-9+/]+={0,2}$' then raise invalid_parameter_value; end if;
 content:=decode(data,'base64');
 kind:=case when substring(content from 1 for 3)='\xffd8ff'::bytea then 'image/jpeg' when substring(content from 1 for 8)='\x89504e470d0a1a0a'::bytea then 'image/png' end;
 if kind is null or octet_length(content)>1048576 then raise invalid_parameter_value; end if;
 hash:=sha256(content);
 -- One upload at a time per workspace, so two cannot pass the space check together.
 perform pg_advisory_xact_lock(7033,hashtext(workspace::text));
 update crm_fake.images set used_at=clock_timestamp() where tenant_id=workspace and digest=hash returning id into found_id;
 if found then return found_id; end if;
 if exists(select from crm_fake.images where tenant_id=workspace and id=request) then raise exception 'refresh_required'; end if;
 if (select coalesce(sum(octet_length(bytes)),0) from crm_fake.images where tenant_id=workspace)+octet_length(content)>10485760 then
   raise exception 'picture_space_full' using errcode='54000'; end if;
 insert into crm_fake.images(tenant_id,id,type,bytes,digest,created_by) values(workspace,request,kind,content,hash,auth.uid());
 return request;
end $$;
-- Null when this workspace has no such picture.
create function public.read_image(workspace uuid,image uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select jsonb_build_object('type',i.type,'data',translate(encode(i.bytes,'base64'),E'\n','')) from crm_fake.images i where i.tenant_id=workspace and i.id=image);
end $$;

create function crm_fake.line_ok(line text) returns boolean language sql immutable set search_path='' as $$
 select line=btrim(line) and length(line) between 1 and 60 and line !~ '[[:cntrl:]{}]'
$$;
alter table public.templates add column header_text text check(crm_fake.line_ok(header_text)), add column header_image uuid,
 add column footer text check(crm_fake.line_ok(footer)), add constraint one_header check(header_text is null or header_image is null),
 add foreign key(tenant_id,header_image) references crm_fake.images(tenant_id,id);
create index templates_image on public.templates(tenant_id,header_image) where header_image is not null;
create function crm_fake.template_header(t public.templates) returns jsonb language sql immutable set search_path='' as $$
 select case when t.header_text is not null then jsonb_build_object('type','text','text',t.header_text)
   when t.header_image is not null then jsonb_build_object('type','image','image',t.header_image) else '{"type":"none"}'::jsonb end
$$;
create function crm_fake.header_ok(h jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(h)='object' and case h->>'type' when 'none' then h-'type'='{}'
   when 'text' then h-'type'-'text'='{}' and jsonb_typeof(h->'text')='string' and crm_fake.line_ok(h->>'text')
   when 'image' then h-'type'-'image'='{}' and h->>'image' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' end,false)
$$;
-- As 029. Installed apps that do not send a header or footer keep whatever the draft already has.
drop function public.save_template(uuid,uuid,integer,text,text,text,text,jsonb,jsonb);
create function public.save_template(workspace uuid,template uuid,expected integer,template_name text,lang text,kind text,message text,examples jsonb,choices jsonb default null,top jsonb default null,bottom text default null) returns void
language plpgsql security definer set search_path='' as $$
declare picture uuid; last_line text:=nullif(btrim(bottom),'');
begin
 perform public.require_marketer(workspace);
 if template is null or message is null or btrim(message)='' or regexp_replace(message,'\{\{[a-z_]{1,30}\}\}','','g') ~ '\{\{|\}\}'
   or cardinality(crm_fake.template_names(message))>10 or examples is null or jsonb_typeof(examples)<>'object' or length(examples::text)>2000
 or not coalesce(crm_fake.buttons_ok(choices),true) or (top is not null and not crm_fake.header_ok(top)) or not coalesce(crm_fake.line_ok(last_line),true) then raise invalid_parameter_value; end if;
 picture:=(top->>'image')::uuid;
 if picture is not null then
   -- Locked, so the clean-up cannot remove it before this is saved.
   perform 1 from crm_fake.images i where i.tenant_id=workspace and i.id=picture for key share;
   if not found then raise invalid_parameter_value; end if;
 end if;
 if expected is null then
   insert into public.templates(tenant_id,id,name,language,category,body,samples,buttons,header_text,header_image,footer,created_by)
   values(workspace,template,template_name,lang,kind,btrim(message),examples,coalesce(choices,'[]'),top->>'text',picture,last_line,auth.uid()) on conflict do nothing;
   if not found and not exists(select from public.templates t where t.tenant_id=workspace and t.id=template and t.state='draft'
     and t.created_by=auth.uid() and t.body=btrim(message) and t.name=template_name and t.buttons=coalesce(choices,'[]')
     and crm_fake.template_header(t)=coalesce(top,'{"type":"none"}') and t.footer is not distinct from last_line) then raise exception 'refresh_required'; end if;
 else
   -- A picture taken off a draft stays for another day.
   update crm_fake.images i set used_at=clock_timestamp() where i.tenant_id=workspace and top is not null
     and i.id=(select t.header_image from public.templates t where t.tenant_id=workspace and t.id=template and t.state='draft');
   -- Submitted versions never change.
   update public.templates set name=template_name,language=lang,category=kind,body=btrim(message),samples=examples,buttons=coalesce(choices,buttons),
     header_text=case when top is null then header_text else top->>'text' end,header_image=case when top is null then header_image else picture end,
     footer=case when bottom is null then footer else last_line end,version=version+1
   where tenant_id=workspace and id=template and version=expected and state='draft';
   if not found then raise exception 'refresh_required'; end if;
 end if;
end $$;
create or replace function public.list_templates(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select t.id,t.name,t.language,t.category,t.body,t.samples,t.buttons,crm_fake.template_header(t) as header,coalesce(t.footer,'') as footer,t.state,t.reason,t.version,
   crm_fake.template_names(t.body) as variables from public.templates t where t.tenant_id=workspace order by t.created_at desc,t.id limit 100) x);
end $$;

-- As 027, with the header and footer of campaign messages. An approved template never changes, so it is the copy.
-- A picture is named by its ID only: its bytes would repeat for every lead.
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
  'messages',(select coalesce(jsonb_agg(jsonb_build_object('at',m.at,'direction',m.direction,'state',m.state,'text',m.body) order by m.at,m.direction),'[]') from (
    select i.occurred_at as at,'in' as direction,null as state,i.body from crm_fake.threads h join crm_fake.inbound i on i.tenant_id=h.tenant_id and i.phone=h.phone and i.contact=h.contact
      where h.tenant_id=workspace and h.lead_id=lead
    union all select o.created_at,'out',o.state,o.body from crm_fake.threads h join crm_fake.outbound_intents o on o.tenant_id=h.tenant_id and o.thread_id=h.id
      where h.tenant_id=workspace and h.lead_id=lead) m),
  'conversation_notes',(select coalesce(jsonb_agg(jsonb_build_object('at',x.at,'text',x.body) order by x.at,x.id),'[]') from crm_fake.threads h join crm_fake.thread_notes x on x.tenant_id=h.tenant_id and x.thread_id=h.id
    where h.tenant_id=workspace and h.lead_id=lead and x.body is not null),
  'campaigns',(select coalesce(jsonb_agg(jsonb_build_object('campaign',c.name,'at',c.scheduled_at,'state',r.state,'phone',r.phone,'header',crm_fake.template_header(t),'text',r.body,'footer',t.footer) order by c.scheduled_at,r.id),'[]')
    from crm_fake.recipients r join public.campaigns c on c.tenant_id=r.tenant_id and c.id=r.campaign_id
    join public.templates t on t.tenant_id=c.tenant_id and t.id=c.template_id where r.tenant_id=workspace and r.lead_id=lead));
end $$;
-- As 027, and removes pictures that nothing has used for a day.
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

revoke all on function public.save_image(uuid,uuid,text),public.read_image(uuid,uuid),public.save_template(uuid,uuid,integer,text,text,text,text,jsonb,jsonb,jsonb,text) from public,anon;
grant execute on function public.save_image(uuid,uuid,text),public.read_image(uuid,uuid),public.save_template(uuid,uuid,integer,text,text,text,text,jsonb,jsonb,jsonb,text) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
