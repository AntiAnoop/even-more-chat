-- Drag and drop. A step can name the step after it, so a drawn path does not depend on the order of the list.
-- Published versions without 'go' keep working: they continue with the next step, as before.
create or replace function crm_fake.valid_graph(w uuid,graph jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare s jsonb; o jsonb; n integer:=0; t jsonb:=graph->'trigger'; ids text[]:='{}'; labels text[];
begin
 if graph is null or jsonb_typeof(graph)<>'object' or length(graph::text)>60000 or jsonb_typeof(graph->'steps') is distinct from 'array'
   or jsonb_array_length(graph->'steps') not between 1 and 30 or not coalesce(t->>'type' in ('inbound','stage','created'),false)
   or length(coalesce(t->>'keyword',''))>40 then return false; end if;
 if t->>'type'='stage' and not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=t->>'stage') then return false; end if;
 for s in select value from jsonb_array_elements(graph->'steps') loop
   n:=n+1;
   if jsonb_typeof(s)<>'object' or not coalesce(s->>'id' ~ '^[a-z0-9]{1,20}$',false) or s->>'id' in ('next','end') or s->>'id'=any(ids) then return false; end if;
   ids:=ids||(s->>'id');
   -- Where a step goes next, and where it sits on the drag-and-drop page. Both are optional.
   if s ? 'go' and (jsonb_typeof(s->'go')<>'string' or crm_fake.jump(graph,n,s->>'go')=0) then return false; end if;
   if (s ? 'x' or s ? 'y') and not coalesce(jsonb_typeof(s->'x')='number' and jsonb_typeof(s->'y')='number'
     and (s->>'x')::numeric between 0 and 20000 and (s->>'y')::numeric between 0 and 20000,false) then return false; end if;
   case s->>'type'
   when 'message','ask' then
     if not coalesce(length(btrim(s->>'text')) between 1 and 1000,false) or regexp_replace(s->>'text','\{\{name\}\}','','g') ~ '\{\{|\}\}' then return false; end if;
     if s->>'type'='ask' then
       if jsonb_typeof(s->'options') is distinct from 'array' or jsonb_array_length(s->'options') not between 1 and 10 then return false; end if;
       labels:='{}';
       for o in select value from jsonb_array_elements(s->'options') loop
         if not coalesce(length(btrim(o->>'label')) between 1 and 24,false) or lower(btrim(o->>'label'))=any(labels) or crm_fake.jump(graph,n,o->>'go')=0 then return false; end if;
         labels:=labels||lower(btrim(o->>'label'));
       end loop;
     end if;
   when 'condition' then
     if crm_fake.jump(graph,n,s->>'yes')=0 or crm_fake.jump(graph,n,s->>'no')=0 or not coalesce(case s->>'test'
       when 'stage' then exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'value')
       when 'tag' then length(btrim(s->>'value')) between 1 and 30
       when 'hours' then s->>'value' ~ '^([01]?[0-9]|2[0-3])-([01]?[0-9]|2[0-4])$' end,false) then return false; end if;
   when 'wait' then if not coalesce(s->>'minutes' ~ '^[0-9]{1,5}$' and (s->>'minutes')::integer between 1 and 43200,false) then return false; end if;
   when 'tag' then if not coalesce(length(btrim(s->>'tag')) between 1 and 30 and s->>'tag' !~ '[[:cntrl:]]',false) then return false; end if;
   when 'stage' then if not exists(select from public.pipeline_stages p where p.tenant_id=w and p.id::text=s->>'stage') then return false; end if;
   when 'task' then if not coalesce(length(btrim(s->>'title')) between 1 and 200 and s->>'title' !~ '[[:cntrl:]]' and s->>'days' ~ '^[0-9]{1,2}$' and (s->>'days')::integer<=30,false) then return false; end if;
   when 'template' then if not crm_fake.valid_template_step(w,s) then return false; end if;
   when 'handoff' then null;
   else return false; end case;
 end loop;
 return true;
end $$;
create or replace function crm_fake.next_step(graph jsonb,here integer,stage uuid,tags text[],hour integer,answer text) returns integer
language plpgsql immutable set search_path='' as $$
declare s jsonb:=graph->'steps'->(here-1); o jsonb; pass boolean; a integer; b integer;
begin
 if s->>'type'='ask' then
   select v into o from jsonb_array_elements(s->'options') with ordinality x(v,n)
   where lower(btrim(v->>'label'))=lower(btrim(answer)) or n::text=btrim(answer) order by n limit 1;
   return case when o is null then null else crm_fake.jump(graph,here,o->>'go') end;
 elsif s->>'type'='condition' then
   if s->>'test'='hours' then
     a:=split_part(s->>'value','-',1)::integer; b:=split_part(s->>'value','-',2)::integer;
     pass:=case when a<=b then hour>=a and hour<b else hour>=a or hour<b end;
   else pass:=case s->>'test' when 'stage' then stage::text=s->>'value' else lower(btrim(s->>'value'))=any(tags) end; end if;
   return crm_fake.jump(graph,here,case when coalesce(pass,false) then s->>'yes' else s->>'no' end);
 end if;
 return crm_fake.jump(graph,here,s->>'go');
end $$;
-- One call for the lead board: every stage with its total and its first leads. Row security decides what is counted.
create function public.lead_board(workspace uuid,search text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('stage',s.name,'outcome',s.outcome,'total',c.total,'leads',c.leads) order by s.position,s.name),'[]')
 from public.pipeline_stages s cross join lateral (
  select count(*) as total,coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'stage',m.stage,'version',m.version,'phone',m.phone,
    'assigned',m.assigned,'tags',m.tags,'next_due',(select min(t.due_at) from public.tasks t where t.tenant_id=workspace and t.lead_id=m.id and t.done_at is null)) order by m.n) filter(where m.n<=20),'[]') as leads
  from (select l.*,row_number() over(order by l.created_at desc,l.id) as n from public.leads l where l.tenant_id=workspace and l.stage=s.name
   and (coalesce(btrim(search),'')='' or strpos(lower(l.name),lower(btrim(search)))>0 or strpos(l.phone,btrim(search))>0 or lower(btrim(search))=any(l.tags))) m) c
 where s.tenant_id=workspace
$$;
revoke all on function public.lead_board(uuid,text) from public,anon;
grant execute on function public.lead_board(uuid,text) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
