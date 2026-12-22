-- Owners can join leads that share exactly the same phone number.
-- As 024, and merge_leads may move evidence to the kept lead without changing anything else.
create or replace function public.keep_consent() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' and current_setting('crm.erasing',true)=old.lead_id::text then return old; end if;
 if tg_op='UPDATE' and current_setting('crm.merging',true)=new.lead_id::text and to_jsonb(new)-'lead_id'=to_jsonb(old)-'lead_id' then return new; end if;
 raise exception 'history_is_immutable' using errcode='42501';
end $$;
create function public.list_duplicates(workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform public.require_workspace_owner(workspace);
 return (select coalesce(jsonb_agg(jsonb_build_object('phone',g.phone,'leads',(select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'stage',l.stage,'source',l.source,
    'assigned',(select u.email from auth.users u where u.id=l.assigned),'created_at',l.created_at,'version',l.version) order by l.created_at,l.id)
    from public.leads l where l.tenant_id=workspace and l.phone=g.phone)) order by g.phone),'[]')
  from (select phone from public.leads where tenant_id=workspace and phone is not null group by phone having count(*)>1 order by phone limit 50) g);
end $$;
-- versions: {lead id: version} for the kept lead and every other one, so nothing unseen is merged.
create function public.merge_leads(workspace uuid,keep uuid,versions jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare kept public.leads; other public.leads; ids uuid[];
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
   -- The kept lead's own values win. Empty ones are filled in.
   update public.leads l set source=coalesce(l.source,other.source),details=other.details||l.details,
     tags=(select coalesce(array_agg(t order by t),'{}') from (select distinct t from unnest(l.tags||other.tags) t limit 20) x)
   where l.tenant_id=workspace and l.id=keep;
   delete from public.leads where tenant_id=workspace and id=other.id;
   -- Stops an old request from bringing the merged record back.
   insert into crm_fake.erased_leads(tenant_id,lead_id,actor) values(workspace,other.id,auth.uid());
   insert into public.lead_activity(tenant_id,lead_id,actor,kind,body) values(workspace,keep,auth.uid(),'details','Merged with duplicate: '||other.name);
   insert into public.access_history(tenant_id,actor,subject,event) values(workspace,auth.uid(),keep,'duplicate lead merged');
 end loop;
 update public.leads set version=version+1 where tenant_id=workspace and id=keep;
 perform set_config('crm.merging','',true);
end $$;
revoke all on function public.list_duplicates(uuid),public.merge_leads(uuid,uuid,jsonb) from public,anon;
grant execute on function public.list_duplicates(uuid),public.merge_leads(uuid,uuid,jsonb) to authenticated;
