-- Synthetic provider boundary. A repeated claim never yields a second attempt.
alter table crm_fake.outbound_intents add column attempt uuid unique,
 add column started_at timestamptz,
 add constraint attempt_pair check ((attempt is null)=(started_at is null));

create function crm_fake.begin_attempt(w uuid,e uuid) returns uuid
language plpgsql set search_path='' as $$
declare item crm_fake.outbound_intents; token uuid;
begin
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'capacity_requires_read_committed'; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or item.state<>'queued' then return null; end if;
 if not crm_fake.reply_allowed(w,item.thread_id) then
   if crm_fake.resolve_capacity(w,'outbound',e,'released')<>'released' then
     raise exception 'reservation_mismatch';
   end if;
   update crm_fake.outbound_intents set state='cancelled' where tenant_id=w and id=e;
   return null;
 end if;
 perform 1 from crm_fake.reservations where tenant_id=w and event_id=e and resource='outbound'
   and state='reserved' and units=1 for update;
 if not found then raise exception 'reservation_mismatch'; end if;
 token:=gen_random_uuid();
 update crm_fake.outbound_intents set state='sending',attempt=token,started_at=clock_timestamp()
 where tenant_id=w and id=e;
 return token;
end $$;
revoke all on function crm_fake.begin_attempt(uuid,uuid) from public,anon,authenticated;
create function crm_fake.finish_attempt(w uuid,e uuid,token uuid,result text) returns text
language plpgsql set search_path='' as $$
declare item crm_fake.outbound_intents; resolution text;
begin
 if result is null or result not in ('sent','unknown','cancelled') then raise invalid_parameter_value; end if;
 select * into item from crm_fake.outbound_intents where tenant_id=w and id=e for update;
 if not found or token is null or token is distinct from item.attempt then return 'stale'; end if;
 if item.state=result then return result; end if;
 if item.state not in ('sending','unknown') then return 'conflict'; end if;
 resolution:=case result when 'sent' then 'settled' when 'cancelled' then 'released' else 'unknown' end;
 if crm_fake.resolve_capacity(w,'outbound',e,resolution)<>resolution then raise exception 'reservation_mismatch'; end if;
 update crm_fake.outbound_intents set state=result where tenant_id=w and id=e;
 return result;
end $$;
revoke all on function crm_fake.finish_attempt(uuid,uuid,uuid,text) from public,anon,authenticated;

-- A worker may have crashed after provider acceptance. Never requeue automatically.
create function crm_fake.hold_stale_attempts() returns integer
language plpgsql set search_path='' as $$
declare item crm_fake.outbound_intents; held integer:=0;
begin
 for item in select * from crm_fake.outbound_intents
   where state='sending' and started_at<=clock_timestamp()-interval '5 minutes'
   order by started_at,id limit 100 for update skip locked
 loop
   perform crm_fake.finish_attempt(item.tenant_id,item.id,item.attempt,'unknown');
   held:=held+1;
 end loop;
 return held;
end $$;
revoke all on function crm_fake.hold_stale_attempts() from public,anon,authenticated;
