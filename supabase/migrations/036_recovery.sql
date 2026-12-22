-- Account recovery. The level of a session is read from Supabase Auth on every check, not only from its token:
-- a token stays readable for up to an hour after its session was signed out or its authenticator was removed.
-- Null means no access: signed out, or opened by an e-mail code instead of a password (a half-finished reset).
-- plpgsql, because auth.sessions exists only on real Supabase. Its tokens always carry session_id; local stand-ins have none.
create function public.session_level() returns text
language plpgsql stable security definer set search_path='' as $$
declare claims jsonb:=auth.jwt(); stored text;
begin
 if claims->>'session_id' is null then return coalesce(claims->>'aal','aal1'); end if;
 if not coalesce(claims->'amr' @> '[{"method":"password"}]',false) then return null; end if;
 select coalesce(s.aal::text,'aal1') into stored from auth.sessions s
  where s.id=(claims->>'session_id')::uuid and s.user_id=auth.uid() and (s.not_after is null or s.not_after>now());
 return case when stored is null or stored='aal2' and claims->>'aal'='aal2' then stored else 'aal1' end;
end $$;
revoke all on function public.session_level() from public,anon,authenticated;

create or replace function public.owner_step_up() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(public.session_level(),'') <> 'aal2'
 and (exists(select from public.memberships where user_id=auth.uid() and active and role='owner')
   or exists(select from crm_fake.operators where user_id=auth.uid()))
$$;
create or replace function public.is_operator() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(public.session_level(),'')='aal2' and exists(select from crm_fake.operators o join auth.users u on u.id=o.user_id
   where o.user_id=auth.uid() and u.email_confirmed_at is not null)
$$;
create or replace function public.verified_member() returns boolean
language sql stable security definer set search_path='' as $$
 select public.session_level() is not null and not public.owner_step_up() and exists(
   select from auth.users where id=auth.uid() and email_confirmed_at is not null
 )
$$;

-- These belong to a person, not to a workspace. Codes carry 80 random bits, so a plain hash cannot be searched.
create table public.recovery_codes(
 user_id uuid not null references auth.users(id) on delete cascade, digest bytea not null,
 created_at timestamptz not null default clock_timestamp(), used_at timestamptz, used_request uuid, primary key(user_id,digest));
create table public.recovery_tries(
 user_id uuid not null references auth.users(id) on delete cascade, id uuid not null default gen_random_uuid(),
 at timestamptz not null default clock_timestamp(), primary key(user_id,id));
alter table public.recovery_codes enable row level security;
alter table public.recovery_tries enable row level security;
revoke all on public.recovery_codes,public.recovery_tries from public,anon,authenticated;

create function public.recovery_digest(who uuid,code text) returns bytea language sql immutable set search_path='' as $$
 select sha256(convert_to('crm recovery code|'||who||'|'||code,'UTF8'))
$$;
create function public.log_recovery(what text) returns void language sql security definer set search_path='' as $$
 insert into public.access_history(tenant_id,actor,subject,event)
 select tenant_id,user_id,user_id,what from public.memberships where user_id=auth.uid() and active
$$;

create function public.create_recovery_codes() returns text[]
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); letters constant text:='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; noise bytea; code text; made text[]:='{}';
begin
 if me is null or not public.verified_member() or public.session_level()<>'aal2' then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text,36));
 delete from public.recovery_codes where user_id=me;
 for i in 1..10 loop
   noise:=sha256(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid()));
   select string_agg(substr(letters,(get_byte(noise,n)&31)+1,1),'' order by n) into code from generate_series(0,15) n;
   insert into public.recovery_codes(user_id,digest) values(me,public.recovery_digest(me,code));
   made:=made||regexp_replace(code,'(.{4})(?=.)','\1-','g');
 end loop;
 perform public.log_recovery('recovery codes created');
 return made;
end $$;

create function public.recovery_codes_left() returns integer
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or public.session_level() is null then raise insufficient_privilege; end if;
 return (select count(*) from public.recovery_codes where user_id=auth.uid() and used_at is null);
end $$;

-- The only function that changes Supabase Auth's own tables, and only the caller's rows. Never callable from outside.
-- Without the "totp" entry in mfa_amr_claims the next token of this session is a password-only token again.
create function public.reset_own_two_step() returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); here uuid:=(auth.jwt()->>'session_id')::uuid;
begin
 update auth.sessions set aal='aal1',factor_id=null where id=here and user_id=me;
 if not found then raise insufficient_privilege; end if;
 delete from auth.mfa_amr_claims where session_id=here and authentication_method<>'password';
 delete from auth.sessions where user_id=me and id<>here;
 delete from auth.mfa_factors where user_id=me;
end $$;

-- A wrong code is an answer, not an error: an error would undo the record of the try.
create function public.use_recovery_code(code text,request uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); mine bytea; tries integer;
 typed text:=upper(regexp_replace(coalesce(code,''),'[^A-Za-z0-9]','','g'));
begin
 if me is null or auth.jwt()->>'session_id' is null or public.session_level() is null
  or not exists(select from auth.users where id=me and email_confirmed_at is not null) then raise insufficient_privilege; end if;
 if request is null or length(typed)<>16 then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended(me::text,36));
 mine:=public.recovery_digest(me,typed);
 if exists(select from public.recovery_codes where user_id=me and digest=mine and used_request=request) then return '{"result":"ok"}'; end if;
 if not exists(select from auth.mfa_factors where user_id=me and status='verified') then raise invalid_parameter_value; end if;
 select count(*) into tries from public.recovery_tries where user_id=me and at>clock_timestamp()-interval '1 hour';
 if tries>=5 then return '{"result":"locked"}'; end if;
 update public.recovery_codes set used_at=clock_timestamp(),used_request=request where user_id=me and digest=mine and used_at is null;
 if not found then
   delete from public.recovery_tries where user_id=me and at<clock_timestamp()-interval '1 day';
   insert into public.recovery_tries(user_id) values(me);
   if tries=4 then perform public.log_recovery('recovery blocked for an hour after 5 wrong codes'); end if;
   return jsonb_build_object('result',case when tries=4 then 'locked' else 'wrong' end,'left',4-tries);
 end if;
 perform public.reset_own_two_step();
 perform public.log_recovery('account recovery used, authenticator removed');
 -- Other devices hide their data as soon as they notice.
 insert into public.access_signals(user_id) values(me) on conflict(user_id) do update set revision=gen_random_uuid();
 return '{"result":"ok"}';
end $$;

revoke all on function public.recovery_digest(uuid,text),public.log_recovery(text),public.reset_own_two_step() from public,anon,authenticated;
revoke all on function public.create_recovery_codes(),public.recovery_codes_left(),public.use_recovery_code(text,uuid) from public,anon;
grant execute on function public.create_recovery_codes(),public.recovery_codes_left(),public.use_recovery_code(text,uuid) to authenticated;
revoke all on all functions in schema crm_fake from public,anon,authenticated;
