import {execFileSync} from 'node:child_process'
import {z} from 'zod'

// Test-only. Run against the disposable local Supabase runner, never a URL.
export function seedInbox(workspace,lead){
 if(process.env.GITHUB_ACTIONS!=='true')throw Error('Requires isolated CI runner')
 const w=z.uuid().parse(workspace),l=z.uuid().parse(lead)
 const input=`do $fixture$
 declare
   w uuid:='${w}'; p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
   job_id uuid; claim_token uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
 begin
   insert into crm_fake.numbers(tenant_id,phone) values(w,p);
   perform crm_fake.ingest(p,gen_random_uuid(),c,'text','Synthetic appointment request',now());
   select id into strict job_id from crm_fake.inbound where tenant_id=w and phone=p;
   update crm_fake.jobs set claim=claim_token,leased_until=now()+interval '30 seconds'
     where tenant_id=w and inbound_id=job_id;
   if not crm_fake.finish(w,job_id,claim_token) then raise exception 'fixture claim failed'; end if;
   update crm_fake.threads set lead_id='${l}' where tenant_id=w and phone=p;
   insert into crm_fake.capacity_policy values('outbound',now(),10,10);
   if crm_fake.reserve(w,'outbound',e,1)<>'reserved' then raise exception 'fixture hold failed'; end if;
 end $fixture$;`
 execFileSync('docker',['exec','-i','supabase_db_crm-local','psql','-Xq','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],{input,timeout:15000})
}
