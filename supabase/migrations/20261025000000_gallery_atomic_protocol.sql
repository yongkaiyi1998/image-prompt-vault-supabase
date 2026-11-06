-- UNEXECUTED: requires approved drift reconciliation, DB + Storage-byte backups,
-- stopped legacy writers and a coordinated application/M5/M6 cutover.
-- Never replay M1-M4. See docs/V1-CLOSURE-001.md. M5 alone is maintenance-only.
begin;
create role gallery_protocol nologin noinherit nobypassrls;
GRANT gallery_protocol TO postgres WITH SET TRUE, INHERIT FALSE;
grant usage,create on schema public to gallery_protocol;
grant usage on schema auth,storage to gallery_protocol;
grant execute on function auth.uid(),public.is_admin() to gallery_protocol;
create schema gallery_private;
revoke all on schema gallery_private from public,anon,authenticated;
grant usage on schema gallery_private to gallery_protocol;
alter table public.prompts add column revision bigint not null default 1 check(revision>0);
create table gallery_private.prompt_state(
 prompt_id uuid primary key, revision bigint not null check(revision>=0),
 deleted boolean not null default false, active_operation uuid
);
create table gallery_private.operations(
 id uuid primary key,prompt_id uuid not null references gallery_private.prompt_state(prompt_id),
 actor uuid not null,expected_revision bigint not null,payload jsonb not null,
 status text not null default 'prepared' check(status in ('prepared','committed','aborted')),
 result jsonb,created_at timestamptz not null default now()
);
alter table gallery_private.prompt_state add foreign key(active_operation) references gallery_private.operations(id);
create unique index gallery_one_prepared_operation on gallery_private.operations(prompt_id) where status='prepared';
create table gallery_private.objects(
 bucket text not null check(bucket in ('prompt-images','prompt-images-private')),path text not null,
 image_id uuid not null unique,prompt_id uuid not null references gallery_private.prompt_state(prompt_id),
 operation_id uuid references gallery_private.operations(id),
 state text not null check(state in ('staged','live','retired','purge_authorized','purged')),
 created_at timestamptz not null default now(),
 primary key(bucket,path)
);
create table gallery_private.cleanup(
 bucket text not null,path text not null,operation_id uuid not null references gallery_private.operations(id),
 created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(bucket,path),foreign key(bucket,path) references gallery_private.objects(bucket,path)
);
-- A durable fence also covers a begin request that has not arrived yet.
create table gallery_private.abort_fences(id uuid primary key,created_at timestamptz not null default now());
create table gallery_private.taxonomy_operations(id uuid primary key,actor uuid not null,payload jsonb not null,result jsonb not null);
-- Private schema ACLs and FORCE RLS both protect draft operation payloads.
do $$ declare t text; begin
 foreach t in array array['prompt_state','operations','objects','cleanup','taxonomy_operations','abort_fences'] loop
  execute format('alter table gallery_private.%I enable row level security',t);
  execute format('alter table gallery_private.%I force row level security',t);
  execute format('create policy gallery_owner_only on gallery_private.%I for all to gallery_protocol using(true) with check(true)',t);
 end loop;
end $$;
-- Metadata only. The owner must reconcile missing bytes and orphan/copy inventory.
insert into gallery_private.prompt_state(prompt_id,revision) select id,revision from public.prompts;
insert into gallery_private.objects(bucket,path,image_id,prompt_id,state,created_at)
 select storage_bucket,storage_path,id,prompt_id,'live',created_at from public.prompt_images;
grant select,insert,update,delete on all tables in schema gallery_private to gallery_protocol;
grant select,insert,update,delete on public.prompts,public.prompt_images,public.prompt_tags,public.categories,public.tags to gallery_protocol;
grant select on storage.objects to gallery_protocol;
grant select(id,public) on storage.buckets to gallery_protocol;
-- The SECURITY DEFINER owner is NOT the managed Storage table owner and has no
-- BYPASSRLS. A column grant alone cannot make the readiness rows visible.
-- Fail on unexpected managed-table RLS/ownership rather than silently relying on it.
do $$ begin
 if not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='storage' and c.relname='buckets' and c.relrowsecurity
   and c.relowner<>(select oid from pg_roles where rolname='gallery_protocol')) then
  raise exception 'Storage bucket RLS and independent ownership must be reconciled'; end if;
end $$;
create policy gallery_protocol_bucket_read on storage.buckets for select to gallery_protocol
 using(id in ('prompt-images','prompt-images-private') and public.is_admin());
-- Also constrain any other applicable permissive policy. No browser role gains access.
create policy gallery_protocol_bucket_scope on storage.buckets as restrictive for select to gallery_protocol
 using(id in ('prompt-images','prompt-images-private') and public.is_admin());
-- Existing FORCE RLS stays on; the NOLOGIN owner has no BYPASSRLS.
create policy gallery_protocol_prompts on public.prompts for all to gallery_protocol using(public.is_admin()) with check(public.is_admin());
create policy gallery_protocol_images on public.prompt_images for all to gallery_protocol using(public.is_admin()) with check(public.is_admin());
create policy gallery_protocol_links on public.prompt_tags for all to gallery_protocol using(public.is_admin()) with check(public.is_admin());
create policy gallery_protocol_categories on public.categories for all to gallery_protocol using(public.is_admin()) with check(public.is_admin());
create policy gallery_protocol_tags on public.tags for all to gallery_protocol using(public.is_admin()) with check(public.is_admin());
create policy gallery_protocol_storage_metadata on storage.objects for select to gallery_protocol
 using(bucket_id in ('prompt-images','prompt-images-private') and public.is_admin());
-- Every mutation takes the same transaction advisory lock FIRST. This serializes
-- short DB transactions, including taxonomy cascades, never external Storage IO.
create function public.gallery_begin(p_id uuid,p_operation uuid,p_expected bigint,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s gallery_private.prompt_state; o gallery_private.operations; item jsonb; key uuid;
begin
 if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 if to_regclass('gallery_private.media_readers') is null
  or (select count(*) from storage.buckets where id in ('prompt-images','prompt-images-private') and not public)<>2 then
  raise exception 'Gallery private-media cutover required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 if exists(select 1 from gallery_private.taxonomy_operations where id=p_operation) then raise exception 'Operation identity mismatch'; end if;
 if exists(select 1 from gallery_private.abort_fences where id=p_operation) then raise exception 'Operation fenced' using errcode='40001'; end if;
 select * into o from gallery_private.operations where id=p_operation;
 if found then
  if o.actor<>auth.uid() or o.prompt_id<>p_id or o.expected_revision<>p_expected or o.payload<>p_payload then
   raise exception 'Operation identity mismatch' using errcode='40001';
  end if;
  return jsonb_build_object('operation_id',o.id,'prompt_id',p_id,'status',o.status,'result',o.result);
 end if;
 if p_id is null or p_operation is null or p_expected is null or p_expected<0 or p_payload is null
  or jsonb_typeof(p_payload)<>'object' or coalesce(p_payload->>'kind','') not in ('save','delete') then raise exception 'Invalid operation'; end if;
 insert into gallery_private.prompt_state(prompt_id,revision) values(p_id,0) on conflict do nothing;
 select * into s from gallery_private.prompt_state where prompt_id=p_id for update;
 if s.deleted or s.revision<>p_expected then raise exception 'Prompt changed; reload' using errcode='40001'; end if;
 if s.active_operation is not null then raise exception 'Pending Gallery operation %',s.active_operation using errcode='40001'; end if;
 if p_payload->>'kind'='delete' and s.revision=0 then raise exception 'Prompt not found'; end if;
 if p_payload->>'kind'='save' then
  if jsonb_typeof(p_payload->'data') is distinct from 'object'
   or jsonb_typeof(p_payload->'data'->'is_published') is distinct from 'boolean'
   or jsonb_typeof(p_payload->'images') is distinct from 'array' or jsonb_array_length(p_payload->'images')>5
   or jsonb_typeof(p_payload->'tag_ids') is distinct from 'array' or jsonb_typeof(p_payload->'new_tags') is distinct from 'array'
   or jsonb_array_length(p_payload->'tag_ids')>100 or jsonb_array_length(p_payload->'new_tags')>100 then raise exception 'Invalid Gallery payload'; end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(p_payload->'images') x)<>jsonb_array_length(p_payload->'images') then raise exception 'Duplicate image'; end if;
 end if;
 insert into gallery_private.operations(id,prompt_id,actor,expected_revision,payload) values(p_operation,p_id,auth.uid(),p_expected,p_payload);
 update gallery_private.prompt_state set active_operation=p_operation where prompt_id=p_id;
 if p_payload->>'kind'='save' then
  for item in select value from jsonb_array_elements(p_payload->'images') loop
   key:=(item->>'id')::uuid;
   if key is null then raise exception 'Missing image id'; end if;
   if exists(select 1 from gallery_private.objects where image_id=key) then
    if not exists(select 1 from gallery_private.objects r join public.prompt_images i on i.id=r.image_id
     where r.image_id=key and r.prompt_id=p_id and r.state='live' and r.bucket=item->>'storage_bucket' and r.path=item->>'storage_path'
     and i.prompt_id=p_id and i.storage_bucket=r.bucket and i.storage_path=r.path) then raise exception 'Image cannot be reused'; end if;
   else
    if item->>'storage_bucket' is distinct from 'prompt-images-private'
     or item->>'storage_path' is distinct from p_id::text||'/'||p_operation::text||'/'||key::text then raise exception 'Invalid immutable upload path'; end if;
    insert into gallery_private.objects(bucket,path,image_id,prompt_id,operation_id,state)
     values('prompt-images-private',item->>'storage_path',key,p_id,p_operation,'staged');
   end if;
  end loop;
 end if;
 return jsonb_build_object('operation_id',p_operation,'prompt_id',p_id,'status','prepared');
end $$;
create function public.gallery_commit(p_operation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o gallery_private.operations; s gallery_private.prompt_state; d jsonb; item jsonb; t jsonb; tid uuid; outcome jsonb; next_revision bigint;
begin
 if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 if to_regclass('gallery_private.media_readers') is null
  or (select count(*) from storage.buckets where id in ('prompt-images','prompt-images-private') and not public)<>2 then
  raise exception 'Gallery private-media cutover required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 select * into o from gallery_private.operations where id=p_operation;
 if not found or o.actor<>auth.uid() then raise exception 'Operation not found' using errcode='42501'; end if;
 select * into s from gallery_private.prompt_state where prompt_id=o.prompt_id for update;
 if o.status='committed' then return o.result; end if;
 if o.status<>'prepared' or s.active_operation is distinct from o.id or s.deleted or s.revision<>o.expected_revision then
  raise exception 'Operation fenced or revision changed' using errcode='40001'; end if;
 next_revision:=s.revision+1;
 if o.payload->>'kind'='save' then
  d:=o.payload->'data';
  for item in select value from jsonb_array_elements(o.payload->'images') loop
   if not exists(select 1 from gallery_private.objects r join storage.objects b on b.bucket_id=r.bucket and b.name=r.path
    where r.image_id=(item->>'id')::uuid and r.prompt_id=o.prompt_id and r.bucket=item->>'storage_bucket' and r.path=item->>'storage_path'
    and (r.state='live' or (r.state='staged' and r.operation_id=o.id))
    and (b.metadata->>'size')::bigint between 1 and 10485760
    and b.metadata->>'mimetype' in ('image/jpeg','image/png','image/webp','image/gif','image/avif')) then
    raise exception 'Missing or invalid immutable image' using errcode='23514'; end if;
  end loop;
  insert into public.prompts(id,title,content,description,category_id,is_published,revision)
   values(o.prompt_id,d->>'title',d->>'content',nullif(d->>'description',''),nullif(d->>'category_id','')::uuid,(d->>'is_published')::boolean,next_revision)
   on conflict(id) do update set title=excluded.title,content=excluded.content,description=excluded.description,
    category_id=excluded.category_id,is_published=excluded.is_published,revision=excluded.revision;
  delete from public.prompt_tags where prompt_id=o.prompt_id;
  insert into public.prompt_tags(prompt_id,tag_id)
   select o.prompt_id,value::uuid from jsonb_array_elements_text(o.payload->'tag_ids') on conflict do nothing;
  for t in select value from jsonb_array_elements(o.payload->'new_tags') loop
   select id into tid from public.tags where lower(btrim(regexp_replace(normalize(name,NFKC),'[[:space:]]+',' ','g')))=lower(btrim(regexp_replace(normalize(t->>'name',NFKC),'[[:space:]]+',' ','g'))) order by id limit 1;
   if tid is null then insert into public.tags(name,slug) values(btrim(t->>'name'),t->>'slug') returning id into tid; end if;
   insert into public.prompt_tags(prompt_id,tag_id) values(o.prompt_id,tid) on conflict do nothing;
  end loop;
  delete from public.prompt_images where prompt_id=o.prompt_id;
  insert into public.prompt_images(id,prompt_id,storage_bucket,storage_path,alt_text,position,created_at)
   select (x->>'id')::uuid,o.prompt_id,x->>'storage_bucket',x->>'storage_path',x->>'alt_text',(n-1)::smallint,
    (select r.created_at from gallery_private.objects r where r.image_id=(x->>'id')::uuid)
   from jsonb_array_elements(o.payload->'images') with ordinality as entries(x,n);
 else delete from public.prompts where id=o.prompt_id; end if;
 -- Retired paths can never be reattached. Delayed cleanup cannot delete a future live image.
 update gallery_private.objects r set state='retired' where r.prompt_id=o.prompt_id and r.state in ('live','staged')
  and not exists(select 1 from public.prompt_images i where i.id=r.image_id and i.storage_bucket=r.bucket and i.storage_path=r.path);
 insert into gallery_private.cleanup(bucket,path,operation_id)
  select bucket,path,o.id from gallery_private.objects where prompt_id=o.prompt_id and state='retired' on conflict do nothing;
 update gallery_private.objects r set state='live' where r.prompt_id=o.prompt_id
  and exists(select 1 from public.prompt_images i where i.id=r.image_id and i.storage_bucket=r.bucket and i.storage_path=r.path);
 update gallery_private.prompt_state set revision=next_revision,deleted=(o.payload->>'kind'='delete'),active_operation=null where prompt_id=o.prompt_id;
 outcome:=jsonb_build_object('operation_id',o.id,'prompt_id',o.prompt_id,'revision',next_revision,'status','committed',
  'cleanup_pending',exists(select 1 from gallery_private.cleanup c where c.operation_id=o.id and c.completed_at is null));
 update gallery_private.operations set status='committed',result=outcome where id=o.id;
 return outcome;
end $$;
create function public.gallery_operation_status(p_operation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o gallery_private.operations;
begin
 if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 select * into o from gallery_private.operations where id=p_operation;
 if not found then
  if exists(select 1 from gallery_private.taxonomy_operations where id=p_operation) then
   return (select jsonb_build_object('operation_id',id,'status','committed','kind','taxonomy','result',result) from gallery_private.taxonomy_operations where id=p_operation);
  end if;
  return jsonb_build_object('status',case when exists(select 1 from gallery_private.abort_fences where id=p_operation) then 'aborted' else 'absent' end,'operation_id',p_operation);
 end if;
 return jsonb_build_object('operation_id',o.id,'prompt_id',o.prompt_id,'status',o.status,'result',o.result);
end $$;
-- Explicit recovery only. Prepared/absent status reads never fence delayed work.
create function public.gallery_abort(p_operation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o gallery_private.operations;
begin
 if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 if exists(select 1 from gallery_private.taxonomy_operations where id=p_operation) then
  return (select result from gallery_private.taxonomy_operations where id=p_operation);
 end if;
 select * into o from gallery_private.operations where id=p_operation;
 if not found then
  insert into gallery_private.abort_fences(id) values(p_operation) on conflict do nothing;
  return jsonb_build_object('operation_id',p_operation,'status','aborted');
 end if;
 perform 1 from gallery_private.prompt_state where prompt_id=o.prompt_id for update;
 if o.status='committed' then return o.result; end if;
 insert into gallery_private.abort_fences(id) values(p_operation) on conflict do nothing;
 update gallery_private.operations set status='aborted' where id=o.id;
 update gallery_private.objects set state='retired' where operation_id=o.id and state='staged';
 insert into gallery_private.cleanup(bucket,path,operation_id)
  select bucket,path,o.id from gallery_private.objects where operation_id=o.id and state='retired' on conflict do nothing;
 update gallery_private.prompt_state set active_operation=null where prompt_id=o.prompt_id and active_operation=o.id;
 return jsonb_build_object('operation_id',o.id,'prompt_id',o.prompt_id,'status','aborted');
end $$;
create function public.gallery_taxonomy(p_operation uuid,p_action text,p_table text,p_id uuid,p_name text,p_slug text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare payload jsonb; prior gallery_private.taxonomy_operations; affected uuid[]; row_id uuid; outcome jsonb;
begin
 if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 payload:=jsonb_build_object('action',p_action,'table',p_table,'id',p_id,'name',p_name,'slug',p_slug);
 select * into prior from gallery_private.taxonomy_operations where id=p_operation;
 if found then
  if prior.actor<>auth.uid() or prior.payload<>payload then raise exception 'Operation identity mismatch'; end if;
  return prior.result;
 end if;
 if exists(select 1 from gallery_private.operations where id=p_operation) then raise exception 'Operation identity mismatch'; end if;
 if exists(select 1 from gallery_private.abort_fences where id=p_operation) then raise exception 'Operation fenced' using errcode='40001'; end if;
 if p_action not in ('add','delete') or p_table not in ('categories','tags') or p_id is null then raise exception 'Invalid taxonomy operation'; end if;
 if p_action='add' then
  if p_table='categories' then insert into public.categories(id,name,slug) values(p_id,p_name,p_slug);
  else insert into public.tags(id,name,slug) values(p_id,p_name,p_slug); end if;
 else
  if p_table='categories' then select array_agg(id order by id) into affected from public.prompts where category_id=p_id;
  else select array_agg(prompt_id order by prompt_id) into affected from public.prompt_tags where tag_id=p_id; end if;
  for row_id in select unnest(affected) loop
   perform 1 from gallery_private.prompt_state where prompt_id=row_id for update;
   if exists(select 1 from gallery_private.prompt_state where prompt_id=row_id and active_operation is not null) then
    raise exception 'Taxonomy is used by a pending Gallery operation' using errcode='40001'; end if;
   update gallery_private.prompt_state set revision=revision+1 where prompt_id=row_id;
   update public.prompts set revision=revision+1 where id=row_id;
  end loop;
  if p_table='categories' then delete from public.categories where id=p_id; else delete from public.tags where id=p_id; end if;
 end if;
 outcome:=jsonb_build_object('status','committed','operation_id',p_operation,'id',p_id);
 insert into gallery_private.taxonomy_operations values(p_operation,auth.uid(),payload,outcome);
 return outcome;
end $$;
-- Owner-manual lifecycle gate; never called by save/abort/catch handlers.
-- Establish backups AND completion of outstanding Storage requests beforehand.
create function public.gallery_authorize_purge(p_bucket text,p_path text,p_backup_confirmed boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_admin() or p_backup_confirmed is distinct from true then raise exception 'Backup and administrator required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 if exists(select 1 from public.prompt_images where storage_bucket=p_bucket and storage_path=p_path) then raise exception 'Referenced object'; end if;
 update gallery_private.objects set state='purge_authorized' where bucket=p_bucket and path=p_path and state='retired';
 if not found then raise exception 'Object is not retired'; end if;
end $$;
create function public.gallery_finish_purge(p_bucket text,p_path text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 if exists(select 1 from storage.objects where bucket_id=p_bucket and name=p_path) then raise exception 'Storage removal not confirmed'; end if;
 update gallery_private.objects set state='purged' where bucket=p_bucket and path=p_path and state='purge_authorized';
 if not found then raise exception 'Purge was not authorized'; end if;
 update gallery_private.cleanup set completed_at=now() where bucket=p_bucket and path=p_path;
end $$;
-- Revoke table AND column DML. Restrictive policies also guard against accidental
-- regrants and existing permissive policies. Effective inherited roles need live review.
do $$ declare t text; c record; f record;
begin
 foreach t in array array['prompts','prompt_images','prompt_tags','categories','tags'] loop
  execute format('revoke insert,update,delete,truncate,references,trigger on public.%I from public,anon,authenticated',t);
  for c in select column_name from information_schema.columns where table_schema='public' and table_name=t loop
   execute format('revoke insert(%I),update(%I),references(%I) on public.%I from public,anon,authenticated',c.column_name,c.column_name,c.column_name,t);
  end loop;
  execute format('create policy gallery_no_direct_insert on public.%I as restrictive for insert to anon,authenticated with check(false)',t);
  execute format('create policy gallery_no_direct_update on public.%I as restrictive for update to anon,authenticated using(false) with check(false)',t);
  execute format('create policy gallery_no_direct_delete on public.%I as restrictive for delete to anon,authenticated using(false)',t);
 end loop;
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('gallery_begin','gallery_commit','gallery_operation_status','gallery_abort','gallery_taxonomy','gallery_authorize_purge','gallery_finish_purge') loop
  execute format('alter function %s owner to gallery_protocol',f.signature);
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to authenticated',f.signature);
 end loop;
end $$;
revoke create on schema public from gallery_protocol;
revoke all on function public.set_prompt_visibility(uuid,boolean) from public,anon,authenticated;
-- Keep public/private metadata checks effective even alongside permissive policies.
create policy gallery_prompt_visibility_boundary on public.prompts as restrictive for select to anon,authenticated using(is_published or public.is_admin());
create policy gallery_image_visibility_boundary on public.prompt_images as restrictive for select to anon,authenticated
 using(exists(select 1 from public.prompts p where p.id=prompt_id and (p.is_published or public.is_admin())));
create policy gallery_link_visibility_boundary on public.prompt_tags as restrictive for select to anon,authenticated
 using(exists(select 1 from public.prompts p where p.id=prompt_id and (p.is_published or public.is_admin())));
-- M6 replaces these restrictive guards with exact manifest/purge authorization.
create policy gallery_no_legacy_storage_insert on storage.objects as restrictive for insert to anon,authenticated
 with check(bucket_id not in ('prompt-images','prompt-images-private'));
create policy gallery_no_legacy_storage_update on storage.objects as restrictive for update to anon,authenticated
 using(bucket_id not in ('prompt-images','prompt-images-private')) with check(bucket_id not in ('prompt-images','prompt-images-private'));
create policy gallery_no_legacy_storage_delete on storage.objects as restrictive for delete to anon,authenticated
 using(bucket_id not in ('prompt-images','prompt-images-private'));
REVOKE gallery_protocol FROM postgres;
commit;
