-- Up to three buttons on a template: quick replies, and at most one website link.
create function crm_fake.buttons_ok(b jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare x jsonb; label text; seen text[]:='{}'; links integer:=0;
begin
 if b is null then return null; end if;
 if jsonb_typeof(b)<>'array' or jsonb_array_length(b)>3 then return false; end if;
 for x in select value from jsonb_array_elements(b) loop
   if jsonb_typeof(x)<>'object' or jsonb_typeof(x->'text') is distinct from 'string' then return false; end if;
   label:=x->>'text';
   if label<>btrim(label) or length(label) not between 1 and 25 or label ~ '[[:cntrl:]{}]' or lower(label)=any(seen) then return false; end if;
   seen:=seen||lower(label);
   if x->>'type'='reply' then
     if x-'type'-'text'<>'{}' then return false; end if;
   elsif x->>'type'='link' then
     links:=links+1;
     if links>1 or x-'type'-'text'-'url'<>'{}' or jsonb_typeof(x->'url') is distinct from 'string'
       or length(x->>'url')>2000 or x->>'url' !~ '^https://[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+(/[^[:space:]{}<>"]*)?$' then return false; end if;
   else return false; end if;
 end loop;
 return true;
end $$;
alter table public.templates add column buttons jsonb not null default '[]' check(crm_fake.buttons_ok(buttons));
-- Installed apps that do not send buttons keep whatever the draft already has.
drop function public.save_template(uuid,uuid,integer,text,text,text,text,jsonb);
create function public.save_template(workspace uuid,template uuid,expected integer,template_name text,lang text,kind text,message text,examples jsonb,choices jsonb default null) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 if template is null or message is null or btrim(message)='' or regexp_replace(message,'\{\{[a-z_]{1,30}\}\}','','g') ~ '\{\{|\}\}'
   or cardinality(crm_fake.template_names(message))>10 or examples is null or jsonb_typeof(examples)<>'object' or length(examples::text)>2000
 or not coalesce(crm_fake.buttons_ok(choices),true) then raise invalid_parameter_value; end if;
 if expected is null then
   insert into public.templates(tenant_id,id,name,language,category,body,samples,buttons,created_by)
   values(workspace,template,template_name,lang,kind,btrim(message),examples,coalesce(choices,'[]'),auth.uid()) on conflict do nothing;
   if not found and not exists(select from public.templates t where t.tenant_id=workspace and t.id=template and t.state='draft'
     and t.created_by=auth.uid() and t.body=btrim(message) and t.name=template_name and t.buttons=coalesce(choices,'[]')) then raise exception 'refresh_required'; end if;
 else
   -- Submitted versions never change.
   update public.templates set name=template_name,language=lang,category=kind,body=btrim(message),samples=examples,buttons=coalesce(choices,buttons),version=version+1
   where tenant_id=workspace and id=template and version=expected and state='draft';
   if not found then raise exception 'refresh_required'; end if;
 end if;
end $$;
create or replace function public.list_templates(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_marketer(workspace);
 return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from (select t.id,t.name,t.language,t.category,t.body,t.samples,t.buttons,t.state,t.reason,t.version,
   crm_fake.template_names(t.body) as variables from public.templates t where t.tenant_id=workspace order by t.created_at desc,t.id limit 100) x);
end $$;
revoke all on function public.save_template(uuid,uuid,integer,text,text,text,text,jsonb,jsonb) from public,anon;
grant execute on function public.save_template(uuid,uuid,integer,text,text,text,text,jsonb,jsonb) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
