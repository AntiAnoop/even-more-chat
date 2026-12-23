-- Daily limits, shared by everybody (first number) and for one workspace (second number). Free, only to protect the server.
-- Without them every message and automation is refused. Run once in Supabase's SQL editor. To change them later, run it again with
-- other numbers: the newest row counts. One workspace can get more in the app, under Customer approvals.
insert into crm_fake.capacity_policy(resource,effective_at,global_units,tenant_units) values
 ('outbound',now(),2000,250),
 ('automation',now(),5000,500);
