-- The papers an application needs (ADR 014, education). The course names them, the application remembers which came.
-- Only names are kept here. The files stay in the chat, with the rules they have there.
alter table crm_fake.applications add column papers jsonb not null default '[]' check(jsonb_typeof(papers)='array' and pg_column_size(papers)<=4000);
create function crm_fake.papers_ok(papers jsonb) returns jsonb language plpgsql immutable set search_path='' as $$
declare names text[];
begin
 if papers is null or jsonb_typeof(papers)='null' then return null; end if;
 if jsonb_typeof(papers)<>'array' or jsonb_array_length(papers)>15 or exists(select from jsonb_array_elements(papers) x where jsonb_typeof(x)<>'string' or length(btrim(x#>>'{}')) not between 1 and 60 or not crm_fake.plain(x#>>'{}',80)) then raise invalid_parameter_value; end if;
 select array_agg(btrim(x) order by n) into names from jsonb_array_elements_text(papers) with ordinality p(x,n);
 if cardinality(names)<>(select count(distinct lower(x)) from unnest(names) x) then raise invalid_parameter_value; end if;
 return nullif(to_jsonb(names),'null');
end $$;
-- What the course asks for now, and whether it came.
create function crm_fake.papers_of(a crm_fake.applications) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('name',p.x,'got',a.papers?p.x) order by p.n),'[]') from crm_fake.items c cross join lateral jsonb_array_elements_text(coalesce(c.details->'papers','[]')) with ordinality p(x,n) where c.tenant_id=a.tenant_id and c.id=a.course_id
$$;
create or replace function public.save_course(workspace uuid,course uuid,expected integer,title text,fee bigint,facts jsonb) returns void language plpgsql security definer set search_path='' as $$
declare old crm_fake.items; clean text:=btrim(title); d jsonb; apply_fee numeric;
begin
 perform public.require_lead_manager(workspace);
 if course is null or clean is null or clean='' or not crm_fake.plain(clean,80) or fee not between 0 and 1000000000000 or facts is null or jsonb_typeof(facts)<>'object' or coalesce(facts->>'mode','class') not in ('class','online','both') then raise invalid_parameter_value; end if;
 if jsonb_typeof(facts->'application_fee')='number' then apply_fee:=(facts->>'application_fee')::numeric; if apply_fee<>trunc(apply_fee) or apply_fee not between 0 and 1000000000000 then raise invalid_parameter_value; end if;
 elsif coalesce(jsonb_typeof(facts->'application_fee'),'null')<>'null' then raise invalid_parameter_value; end if;
 d:=jsonb_strip_nulls(jsonb_build_object('mode',facts->>'mode','length',crm_fake.fact(facts,'length',40),'who',crm_fake.fact(facts,'who',200),'about',crm_fake.fact(facts,'about',400,true),'link',crm_fake.fact(facts,'link',500),'application_fee',apply_fee::bigint,'papers',crm_fake.papers_ok(facts->'papers')));
 if not crm_fake.good_link(d->>'link',500) then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(7074,hashtext(workspace::text));
 select * into old from crm_fake.items x where x.tenant_id=workspace and x.id=course for update;
 if expected is null then
   if old.id is not null then
     -- The same new course sent again after a lost answer.
     if old.kind='course' and old.version=0 and old.created_by=auth.uid() and old.name=clean and old.price is not distinct from fee and old.details=d then return; end if;
     raise invalid_parameter_value;
   end if;
   if (select count(*) from crm_fake.items x where x.tenant_id=workspace and x.kind='course')>=200 then raise exception 'too_many' using errcode='54000'; end if;
   insert into crm_fake.items(tenant_id,id,kind,name,price,details,created_by) values(workspace,course,'course',clean,fee,d,auth.uid());
 else
   if old.id is null or old.kind<>'course' or old.version<>expected then raise exception 'refresh_required'; end if;
   -- An app from before the list says nothing about it, so the list stays.
   if not facts?'papers' and old.details?'papers' then d:=d||jsonb_build_object('papers',old.details->'papers'); end if;
   update crm_fake.items x set name=clean,price=fee,details=d,version=x.version+1 where x.tenant_id=workspace and x.id=course;
 end if;
end $$;
create or replace function crm_fake.application_row(a crm_fake.applications) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'version',a.version,'lead',a.lead_id,'lead_name',l.name,'course',a.course_id,'course_name',c.name,'batch',a.batch_id,'batch_name',b.name,'student',a.student,'parent',a.parent,'parent_phone',a.parent_phone,'state',a.state,'papers',crm_fake.papers_of(a),'changed_at',a.changed_at)
 from public.leads l join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id left join crm_fake.items b on b.tenant_id=a.tenant_id and b.id=a.batch_id where l.tenant_id=a.tenant_id and l.id=a.lead_id
$$;
create or replace function crm_fake.applications_of(w uuid,lead uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('course',c.name,'batch',b.name,'student',a.student,'parent',a.parent,'parent_phone',a.parent_phone,'state',a.state,'papers_received',a.papers,'created_at',a.created_at,'changed_at',a.changed_at) order by a.created_at,a.id),'[]')
 from crm_fake.applications a join crm_fake.items c on c.tenant_id=a.tenant_id and c.id=a.course_id left join crm_fake.items b on b.tenant_id=a.tenant_id and b.id=a.batch_id where a.tenant_id=w and a.lead_id=lead
$$;
create function public.mark_paper(workspace uuid,application uuid,expected integer,paper text,got boolean) returns void language plpgsql security definer set search_path='' as $$
declare seen crm_fake.applications; a crm_fake.applications;
begin
 if not crm_fake.shop_member(workspace) then raise insufficient_privilege; end if;
 if application is null or paper is null or got is null then raise invalid_parameter_value; end if;
 select * into seen from crm_fake.applications x where x.tenant_id=workspace and x.id=application;
 if seen.id is null then raise exception 'refresh_required'; end if;
 perform public.require_lead_editor(workspace,seen.lead_id);
 select * into a from crm_fake.applications x where x.tenant_id=workspace and x.id=application for update;
 if a.id is null or expected is null or a.version<>expected or a.lead_id<>seen.lead_id or not exists(select from jsonb_array_elements(crm_fake.papers_of(a)) p where p->>'name'=paper) then raise exception 'refresh_required'; end if;
 if a.papers?paper=got then return; end if;
 update crm_fake.applications x set papers=case when got then x.papers||to_jsonb(paper) else x.papers-paper end,version=x.version+1,changed_at=clock_timestamp() where x.tenant_id=workspace and x.id=application;
 insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,a.lead_id,auth.uid(),'details',case when got then 'Paper received' else 'Paper still needed' end||': '||paper);
end $$;
-- An ordinary reply in the open chat of that lead, so the 24 hours, STOP and limits are checked where they always are.
create function public.ask_papers(workspace uuid,thread uuid,request uuid,application uuid) returns text language plpgsql security definer set search_path='' as $$
declare a crm_fake.applications; head text; sent text; missing text;
begin
 if not crm_fake.shop_member(workspace) or not crm_fake.sender_allowed(workspace,thread,auth.uid()) then raise insufficient_privilege; end if;
 if request is null or application is null then raise invalid_parameter_value; end if;
 select x.* into a from crm_fake.applications x join crm_fake.threads h on h.tenant_id=x.tenant_id and h.id=thread and h.lead_id=x.lead_id where x.tenant_id=workspace and x.id=application;
 if a.id is null then raise exception 'refresh_required'; end if;
 select 'Papers for '||a.student||', '||c.name||':' into head from crm_fake.items c where c.tenant_id=workspace and c.id=a.course_id;
 select i.body into sent from crm_fake.outbound_intents i where i.tenant_id=workspace and i.id=request;
 if found then return case when strpos(sent,head)=1 then public.demo_reply(workspace,thread,request,sent) else 'conflict' end; end if;
 select string_agg('- '||(p->>'name'),E'\n' order by n) into missing from jsonb_array_elements(crm_fake.papers_of(a)) with ordinality x(p,n) where not (p->>'got')::boolean;
 if missing is null or a.state in ('refused','withdrawn') or not crm_fake.section_on(workspace,'applications') then raise exception 'refresh_required'; end if;
 return public.demo_reply(workspace,thread,request,head||E'\n'||missing||E'\nPlease send a clear photo or PDF of each one here.');
end $$;
do $$ declare f text; begin
 foreach f in array array['mark_paper(uuid,uuid,integer,text,boolean)','ask_papers(uuid,uuid,uuid,uuid)'] loop
  execute 'revoke all on function public.'||f||' from public,anon'; execute 'grant execute on function public.'||f||' to authenticated';
 end loop;
end $$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
