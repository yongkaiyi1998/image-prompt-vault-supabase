-- V1-SIMPLIFY-001: FORWARD ONLY from LIVE M5/M6. UNEXECUTED.
-- Approved maintenance/drain, metadata reconciliation and DB + image-byte backups
-- are prerequisites. No prompt/image IDs, keys, records or Storage bytes migrate.
-- Do not replay M1-M6. Legacy object retirement is a separate manual script.
begin;
select pg_advisory_xact_lock(701003,1);
do $$ begin
 if to_regclass('gallery_private.operations') is null or to_regclass('gallery_private.media_readers') is null then
  raise exception 'Reconcile the live M5/M6 schema before this transition'; end if;
 if (select count(*) from storage.buckets where id in ('prompt-images','prompt-images-private') and not public)<>2 then
  raise exception 'Both existing Gallery buckets must already be PRIVATE'; end if;
 if not exists(select 1 from pg_roles where rolname='gallery_protocol' and not rolcanlogin and not rolbypassrls and not rolsuper) then
  raise exception 'Legacy role privileges differ; reconcile before transition'; end if;
 if to_regprocedure('storage.allow_any_operation(text[])') is null then raise exception 'Storage operation helpers required'; end if;
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where ((n.nspname='storage' and c.relname in ('objects','buckets'))
   or (n.nspname='public' and c.relname in ('prompts','prompt_images','prompt_tags','tags','categories')))
   and (not c.relrowsecurity or (n.nspname='public' and not c.relforcerowsecurity))) then raise exception 'Required RLS/FORCE RLS is disabled; reconcile before transition'; end if;
 -- Live ownership must match the role being fenced; never assume a manual
 -- install left security-definer functions owned by the repository role.
 if exists(select 1 from pg_proc p where p.oid=any(array[
  'public.gallery_begin(uuid,uuid,bigint,jsonb)'::regprocedure,
  'public.gallery_commit(uuid)'::regprocedure,
  'public.gallery_operation_status(uuid)'::regprocedure,
  'public.gallery_abort(uuid)'::regprocedure,
  'public.gallery_taxonomy(uuid,text,text,uuid,text,text)'::regprocedure,
  'public.gallery_authorize_purge(text,text,boolean)'::regprocedure,
  'public.gallery_finish_purge(text,text)'::regprocedure,
  'public.gallery_storage_permission(text,text,text)'::regprocedure,
  'public.gallery_is_media_reader()'::regprocedure])
  and p.proowner is distinct from (select oid from pg_roles where rolname='gallery_protocol')) then
  raise exception 'Legacy function ownership differs; reconcile before transition'; end if;
end $$;

-- Read FORCE-RLS legacy ledgers explicitly as their existing policy role.
-- This temporary SET-only membership is revoked immediately, not inherited.
grant gallery_protocol to postgres with set true, inherit false;
set local role gallery_protocol;
do $$ begin
 if exists(select 1 from gallery_private.operations where status='prepared') then
  raise exception 'Drain and reconcile pending legacy operations before transition'; end if;
end $$;
-- Revoke legacy RPC access as the function owner, before releasing SET membership.
revoke all on function public.gallery_begin(uuid,uuid,bigint,jsonb),public.gallery_commit(uuid),public.gallery_operation_status(uuid),public.gallery_abort(uuid),public.gallery_taxonomy(uuid,text,text,uuid,text,text),public.gallery_authorize_purge(text,text,boolean),public.gallery_finish_purge(text,text) from public,anon,authenticated;
reset role;
revoke gallery_protocol from postgres;

-- A small function-owner role, independent of the retired ledger/reader role.
-- Supabase hosted auth schema is managed: NO auth schema/function grants here.
-- Existing public.is_admin() retains its existing, reviewed Auth access/owner.
create role gallery_writer nologin noinherit nobypassrls;
grant gallery_writer to postgres with set true, inherit false;
grant usage,create on schema public to gallery_writer;
grant usage on schema storage to gallery_writer;
grant execute on function public.is_admin() to gallery_writer;
grant select,insert,update,delete on public.prompts,public.prompt_images,public.prompt_tags,public.categories,public.tags to gallery_writer;
grant select(bucket_id,name,metadata) on storage.objects to gallery_writer;
grant select(id,public) on storage.buckets to gallery_writer;
create policy gallery_writer_buckets on storage.buckets for select to gallery_writer
 using(id in ('prompt-images','prompt-images-private') and public.is_admin());
create policy gallery_writer_bucket_scope on storage.buckets as restrictive for select to gallery_writer
 using(id in ('prompt-images','prompt-images-private') and public.is_admin());
create policy gallery_writer_object_metadata on storage.objects for select to gallery_writer
 using(bucket_id in ('prompt-images','prompt-images-private') and public.is_admin());
create policy gallery_writer_object_scope on storage.objects as restrictive for select to gallery_writer
 using(bucket_id in ('prompt-images','prompt-images-private') and public.is_admin());
do $$ declare t text; begin
 foreach t in array array['prompts','prompt_images','prompt_tags','categories','tags'] loop
  execute format('create policy gallery_atomic_writer on public.%I for all to gallery_writer using(public.is_admin()) with check(public.is_admin())',t);
  -- Fence already-authorized/queued legacy invocations as well as old clients.
  -- Legacy SELECT remains until the separately approved retirement step.
  execute format('create policy gallery_retired_writer_insert on public.%I as restrictive for insert to gallery_protocol with check(false)',t);
  execute format('create policy gallery_retired_writer_update on public.%I as restrictive for update to gallery_protocol using(false) with check(false)',t);
  execute format('create policy gallery_retired_writer_delete on public.%I as restrictive for delete to gallery_protocol using(false)',t);
 end loop;
end $$;

create function public.save_gallery_prompt(p_id uuid,p_expected bigint,p_data jsonb,p_tag_ids uuid[],p_new_tags jsonb,p_images jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_revision bigint; item jsonb; existing public.prompt_images; tag jsonb; tid uuid; slot integer:=0; removed boolean;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 if (select count(*) from storage.buckets where id in ('prompt-images','prompt-images-private') and not public)<>2 then raise exception 'Private Gallery buckets required'; end if;
 if p_id is null or p_expected is null or p_expected<0 or jsonb_typeof(p_data) is distinct from 'object'
  or jsonb_typeof(p_data->'is_published') is distinct from 'boolean' or p_tag_ids is null
  or jsonb_typeof(p_new_tags) is distinct from 'array' or jsonb_typeof(p_images) is distinct from 'array'
  or jsonb_array_length(p_images)>5 or cardinality(p_tag_ids)>100 or jsonb_array_length(p_new_tags)>100 then raise exception 'Invalid Gallery payload'; end if;
 select revision into current_revision from public.prompts where id=p_id for update;
 if (current_revision is null and p_expected<>0) or (current_revision is not null and current_revision<>p_expected) then
  raise exception 'Prompt changed; reload before saving' using errcode='40001'; end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(p_images) x)<>jsonb_array_length(p_images) then raise exception 'Duplicate or missing image id'; end if;
 for item in select value from jsonb_array_elements(p_images) loop
  select * into existing from public.prompt_images where id=(item->>'id')::uuid;
  if found then
   if existing.prompt_id<>p_id or existing.storage_bucket is distinct from item->>'storage_bucket'
    or existing.storage_path is distinct from item->>'storage_path' then raise exception 'Existing image reference is immutable'; end if;
  else
   if item->>'storage_bucket' is distinct from 'prompt-images-private'
    or item->>'storage_path' is distinct from p_id::text||'/'||(item->>'id')::uuid::text then raise exception 'Invalid new image path'; end if;
  end if;
  if not exists(select 1 from storage.objects o where o.bucket_id=item->>'storage_bucket' and o.name=item->>'storage_path'
   and (o.metadata->>'size')::bigint between 1 and 10485760
   and o.metadata->>'mimetype' in ('image/jpeg','image/png','image/webp','image/gif','image/avif')) then raise exception 'Image missing or invalid' using errcode='23514'; end if;
 end loop;
 removed:=exists(select 1 from public.prompt_images i where i.prompt_id=p_id
  and not exists(select 1 from jsonb_array_elements(p_images) x where (x->>'id')::uuid=i.id));
 insert into public.prompts(id,title,content,description,category_id,is_published,revision)
 values(p_id,p_data->>'title',p_data->>'content',nullif(p_data->>'description',''),nullif(p_data->>'category_id','')::uuid,(p_data->>'is_published')::boolean,coalesce(current_revision,0)+1)
 on conflict(id) do update set title=excluded.title,content=excluded.content,description=excluded.description,
 category_id=excluded.category_id,is_published=excluded.is_published,revision=excluded.revision;
 delete from public.prompt_tags where prompt_id=p_id;
 insert into public.prompt_tags(prompt_id,tag_id) select p_id,unnest(p_tag_ids) on conflict do nothing;
 for tag in select value from jsonb_array_elements(p_new_tags) loop
  select id into tid from public.tags where lower(btrim(regexp_replace(normalize(name,NFKC),'[[:space:]]+',' ','g')))=lower(btrim(regexp_replace(normalize(tag->>'name',NFKC),'[[:space:]]+',' ','g'))) order by id limit 1;
  if tid is null then insert into public.tags(name,slug) values(btrim(tag->>'name'),tag->>'slug') returning id into tid; end if;
  insert into public.prompt_tags(prompt_id,tag_id) values(p_id,tid) on conflict do nothing;
 end loop;
 delete from public.prompt_images i where i.prompt_id=p_id and not exists(select 1 from jsonb_array_elements(p_images) x where (x->>'id')::uuid=i.id);
 for item in select value from jsonb_array_elements(p_images) loop
  -- UPDATE kept rows, preserving IDs/keys/created_at and avoiding the existing
  -- BEFORE INSERT five-image trigger on an INSERT ... ON CONFLICT update.
  update public.prompt_images set alt_text=item->>'alt_text',position=slot where id=(item->>'id')::uuid and prompt_id=p_id;
  if not found then
   insert into public.prompt_images(id,prompt_id,storage_bucket,storage_path,alt_text,position)
   values((item->>'id')::uuid,p_id,item->>'storage_bucket',item->>'storage_path',item->>'alt_text',slot);
  end if;
  slot:=slot+1;
 end loop;
 return jsonb_build_object('prompt_id',p_id,'revision',coalesce(current_revision,0)+1,'retained_images',removed);
end $$;

create function public.delete_gallery_prompt(p_id uuid,p_expected bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_revision bigint; retained boolean;
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 select revision into current_revision from public.prompts where id=p_id for update;
 if p_expected is null or current_revision is null or current_revision<>p_expected then raise exception 'Prompt changed; reload before deleting' using errcode='40001'; end if;
 retained:=exists(select 1 from public.prompt_images where prompt_id=p_id);
 delete from public.prompts where id=p_id;
 return jsonb_build_object('prompt_id',p_id,'deleted',true,'retained_images',retained);
end $$;

create function public.mutate_gallery_taxonomy(p_table text,p_action text,p_id uuid,p_name text,p_slug text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if public.is_admin() is distinct from true then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(701003,1);
 if p_table is null or p_action is null or p_table not in ('categories','tags') or p_action not in ('add','delete') or p_id is null then raise exception 'Invalid taxonomy operation'; end if;
 if p_action='add' then
  if p_table='categories' then insert into public.categories(id,name,slug) values(p_id,p_name,p_slug);
  else insert into public.tags(id,name,slug) values(p_id,p_name,p_slug); end if;
 else
  -- Revision changes and FK actions are part of the same transaction as deletion.
  if p_table='categories' then
   update public.prompts set revision=revision+1 where category_id=p_id;
   delete from public.categories where id=p_id;
  else
   update public.prompts p set revision=revision+1 where exists(select 1 from public.prompt_tags t where t.prompt_id=p.id and t.tag_id=p_id);
   delete from public.tags where id=p_id;
  end if;
 end if;
end $$;

-- Caller RLS determines whether a stored reference is readable. No caller-provided
-- visibility or arbitrary API path can confer public access. Orphans remain private.
create function public.gallery_image_readable(p_bucket text,p_path text)
returns boolean language sql stable security invoker set search_path='' as $$
 select p_bucket in ('prompt-images','prompt-images-private') and (
  public.is_admin() or exists(select 1 from public.prompt_images i join public.prompts p on p.id=i.prompt_id
   where p.is_published and i.storage_bucket=p_bucket and i.storage_path=p_path));
$$;
revoke all on function public.gallery_image_readable(text,text) from public;
grant execute on function public.gallery_image_readable(text,text) to anon,authenticated;

-- Disable old permissive paths without evaluating their retired permission helper.
-- Keep these named policies for the separately gated retirement script to drop.
alter policy gallery_manifest_upload on storage.objects with check(false);
alter policy gallery_broker_download on storage.objects using(false);
alter policy gallery_authorized_purge on storage.objects using(false);

-- Replace the EXACT restrictive M5/M6 guards; adding a permissive policy alone
-- cannot enable signing. All non-Gallery bucket branches stay unchanged.
alter policy gallery_private_delivery_only on storage.objects using(
 bucket_id not in ('prompt-images','prompt-images-private') or (
  storage.allow_any_operation(array['object.sign','object.sign_many','object.get_authenticated','object.get_authenticated_info','object.head_authenticated_info'])
  and public.gallery_image_readable(bucket_id,name)));
create policy gallery_signed_image_read on storage.objects for select to anon,authenticated using(
 bucket_id in ('prompt-images','prompt-images-private') and public.gallery_image_readable(bucket_id,name)
 and storage.allow_any_operation(array['object.sign','object.sign_many','object.get_authenticated','object.get_authenticated_info','object.head_authenticated_info']));
alter policy gallery_no_legacy_storage_insert on storage.objects with check(
 bucket_id not in ('prompt-images','prompt-images-private') or (bucket_id='prompt-images-private' and public.is_admin()
 and storage.allow_only_operation('object.upload') and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$'));
create policy gallery_simple_upload on storage.objects for insert to authenticated with check(
 bucket_id='prompt-images-private' and public.is_admin() and storage.allow_only_operation('object.upload')
 and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$');
-- Keep UPDATE denied (immutable bytes) and disable old purge permissions. Any
-- optional byte cleanup requires a separate owner-approved reference/drain check.
alter policy gallery_no_legacy_storage_delete on storage.objects using(bucket_id not in ('prompt-images','prompt-images-private'));

do $$ declare f record; begin
 for f in select unnest(array[
  'public.save_gallery_prompt(uuid,bigint,jsonb,uuid[],jsonb,jsonb)'::regprocedure,
  'public.delete_gallery_prompt(uuid,bigint)'::regprocedure,
  'public.mutate_gallery_taxonomy(text,text,uuid,text,text)'::regprocedure]) as signature loop
  execute format('alter function %s owner to gallery_writer',f.signature);
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to authenticated',f.signature);
 end loop;
end $$;
revoke create on schema public from gallery_writer;
revoke gallery_writer from postgres;
-- Leave all old schema/role/ledger objects intact until verified retirement. Old
-- application writes are stopped now; none can update Gallery through the old role.
commit;
