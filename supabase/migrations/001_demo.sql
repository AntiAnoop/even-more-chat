create table public.tenants(id uuid primary key, name text not null);
create table public.memberships(
 tenant_id uuid references public.tenants(id) not null,
 user_id uuid not null references auth.users(id),
 role text not null check(role in ('owner','agent')),
 active boolean not null default true,primary key(tenant_id,user_id));
create table public.leads(
 tenant_id uuid not null references public.tenants(id),id uuid not null,
 assigned uuid,name text not null,primary key(tenant_id,id),
 foreign key(tenant_id,assigned) references public.memberships(tenant_id,user_id));
alter table public.tenants enable row level security;
alter table public.memberships enable row level security;
alter table public.leads enable row level security;
revoke all on public.tenants,public.memberships,public.leads from public,anon,authenticated;
grant select on public.tenants,public.memberships,public.leads to authenticated;
create policy mine on public.memberships for select to authenticated using(active and user_id=auth.uid());
create policy joined on public.tenants for select to authenticated using(exists(select from public.memberships m where m.tenant_id=tenants.id and m.user_id=auth.uid() and m.active));
create policy scoped on public.leads for select to authenticated using(exists(select from public.memberships m where m.tenant_id=leads.tenant_id and m.user_id=auth.uid() and m.active and (m.role='owner' or assigned=auth.uid())));