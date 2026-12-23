-- As 041, with its locks in the same order as begin_attempt. Two workers looking at one automation template could deadlock before.
CREATE OR REPLACE FUNCTION crm_fake.finish_attempt(w uuid, e uuid, token uuid, result text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item crm_fake.outbound_intents; resolution text;
begin
 if result is null or result not in ('sent','unknown','cancelled') then raise invalid_parameter_value; end if;
 -- The run first, as begin_attempt does. The log line below needs it, so the other order let two workers block each other.
 perform 1 from crm_fake.runs r where r.tenant_id=w and r.id=(select o.run_id from crm_fake.outbound_intents o where o.tenant_id=w and o.id=e) for update;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or token is null or token is distinct from item.attempt then return 'stale'; end if;
 if item.state=result then return result; end if;
 if item.state not in ('sending','unknown') then return 'conflict'; end if;
 resolution:=case result when 'sent' then 'settled' when 'cancelled' then 'released' else 'unknown' end;
 if crm_fake.resolve_capacity(w,'outbound',e,resolution)<>resolution then raise exception 'reservation_mismatch'; end if;
 update crm_fake.outbound_intents set state=result where tenant_id=w and id=e;
 if item.template_id is not null then
   insert into crm_fake.run_log(tenant_id,run_id,detail) select w,r.id,case result when 'sent' then 'Template accepted by simulator' when 'cancelled' then 'Template was not sent'
     else 'Template not confirmed. It will not be repeated' end from crm_fake.runs r where r.tenant_id=w and r.id=item.run_id;
   if result='sent' then insert into public.lead_activity(tenant_id,lead_id,actor,kind,body)
     select w,item.lead_id,item.created_by,'campaign',case when item.run_id is null then 'Template' else 'Automation template' end||' accepted by simulator: '||t.name from public.templates t where t.tenant_id=w and t.id=item.template_id and item.lead_id is not null; end if;
 end if;
 return result;
end $function$;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
