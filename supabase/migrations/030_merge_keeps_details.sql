-- As 026, and nothing the other lead knew is lost without a trace.
create or replace function public.merge_leads(workspace uuid,keep uuid,versions jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare kept public.leads; other public.leads; ids uuid[]; differs text;
begin
 perform public.require_workspace_owner(workspace);
 if keep is null or versions is null or jsonb_typeof(versions)<>'object' or not versions?keep::text then raise invalid_parameter_value; end if;
 select array_agg(k::uuid order by k::uuid) into ids from jsonb_object_keys(versions) k;
 if cardinality(ids) not between 2 and 20 then raise invalid_parameter_value; end if;
 perform 1 from public.leads where tenant_id=workspace and id=any(ids) order by id for update;
 if (select count(*) from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.version::text=versions->>l.id::text)<>cardinality(ids)
 then raise exception 'refresh_required'; end if;
 select * into kept from public.leads where tenant_id=workspace and id=keep;
 if kept.phone is null or exists(select from public.leads l where l.tenant_id=workspace and l.id=any(ids) and l.phone is distinct from kept.phone)
 then raise invalid_parameter_value; end if;
 perform set_config('crm.merging',keep::text,true);
 for other in select * from public.leads where tenant_id=workspace and id=any(ids) and id<>keep order by created_at,id loop
   update public.lead_activity set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.tasks set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update public.consent_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.threads set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.recipients set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.runs set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   update crm_fake.automation_events set lead_id=keep where tenant_id=workspace and lead_id=other.id;
   -- The kept lead's own values win and empty ones are filled in. Values that differ are written to its activity.
   select concat_ws('; ',case when other.stage<>l.stage then 'Stage: '||other.stage end,case when other.source<>l.source then 'Source: '||other.source end,
     (select string_agg(f.label||': '||case other.details->>f.id::text when 'true' then 'Yes' when 'false' then 'No' else other.details->>f.id::text end,'; ' order by f.position,f.id)
      from public.lead_fields f where f.tenant_id=workspace and other.details->>f.id::text<>'' and l.details->>f.id::text<>'' and other.details->f.id::text<>l.details->f.id::text))
   into differs from public.leads l where l.tenant_id=workspace and l.id=keep;
   update public.leads l set source=coalesce(l.source,other.source),details=other.details||(select coalesce(jsonb_object_agg(d.key,d.value),'{}') from jsonb_each(l.details) d where d.value not in ('null','""')),
     tags=(select coalesce(array_agg(t order by t),'{}') from (select distinct t from unnest(l.tags||other.tags) t limit 20) x)
   where l.tenant_id=workspace and l.id=keep;
   delete from public.leads where tenant_id=workspace and id=other.id;
   -- Stops an old request from bringing the merged record back.
   insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,other.id,auth.uid());
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,keep,auth.uid(),'details',left('Merged with duplicate: '||other.name||case when differs<>'' then E'\nIt also had: '||differs else '' end,2000));
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),keep,'duplicate lead merged');
 end loop;
 update public.leads set version=version+1 where tenant_id=workspace and id=keep;
 perform set_config('crm.merging','',true);
end $$;
