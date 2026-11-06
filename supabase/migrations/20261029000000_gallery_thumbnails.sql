-- Additive M8, after M7. OWNER APPROVAL REQUIRED; do not replay M1-M7.
-- No data rewrite, bucket change, new columns, elevated credentials or cleanup.
begin;
select pg_advisory_xact_lock(701003,1);
do $$
begin
 if (select count(*) from storage.buckets where id in ('prompt-images','prompt-images-private') and not public) <> 2 then
  raise exception 'Both Gallery buckets must remain private'; end if;
 if exists(select 1 from storage.buckets where id in ('prompt-images','prompt-images-private')
  and allowed_mime_types is not null and not (allowed_mime_types && array['image/webp','image/*','*/*']::text[])) then
  raise exception 'Gallery buckets must already accept WebP; review settings without changing privacy'; end if;
 if exists(select 1 from pg_class where oid in ('storage.objects'::regclass,'storage.buckets'::regclass,'public.prompts'::regclass,'public.prompt_images'::regclass)
  and (not relrowsecurity or (relnamespace='public'::regnamespace and not relforcerowsecurity))) then
  raise exception 'Required Gallery RLS/FORCE RLS must remain enabled'; end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.gallery_image_readable(text,text)')
  and not prosecdef and proowner=(select oid from pg_roles where rolname=current_user)) then
  raise exception 'Run as existing gallery_image_readable owner; review ownership first'; end if;
 if not exists(select 1 from pg_policy where polrelid='storage.objects'::regclass and polname='gallery_private_delivery_only' and polcmd='r' and not polpermissive)
  or not exists(select 1 from pg_policy where polrelid='storage.objects'::regclass and polname='gallery_no_legacy_storage_insert' and polcmd='a' and not polpermissive) then
  raise exception 'Expected M7 restrictive policies required'; end if;
 if exists(select 1 from public.prompt_images where storage_path ~ '^__gallery_thumbnails_') then
  raise exception 'Reserved thumbnail namespace collides with original references'; end if;
end $$;

-- Original behavior is retained outside the reserved namespace. Even Admin
-- cannot newly sign orphan/invalid thumbnail paths: each must match a parent.
create or replace function public.gallery_image_readable(p_bucket text,p_path text)
returns boolean language sql stable security invoker set search_path='' as $$
 select p_bucket in ('prompt-images','prompt-images-private') and
 case when p_path ~ '^__gallery_thumbnails_' then
  exists(select 1 from public.prompt_images i join public.prompts p on p.id=i.prompt_id
   where i.storage_bucket=p_bucket
    and p_path='__gallery_thumbnails_v1_960_q80/'||i.id::text||'.webp'
    and (public.is_admin() or p.is_published))
 else public.is_admin() or exists(select 1 from public.prompt_images i join public.prompts p on p.id=i.prompt_id
   where p.is_published and i.storage_bucket=p_bucket and i.storage_path=p_path)
 end;
$$;
revoke all on function public.gallery_image_readable(text,text) from public;
grant execute on function public.gallery_image_readable(text,text) to anon,authenticated;

create function public.gallery_thumbnail_upload_allowed(p_bucket text,p_path text)
returns boolean language sql stable security invoker set search_path='' as $$
 select public.is_admin() and p_bucket in ('prompt-images','prompt-images-private')
 and exists(select 1 from public.prompt_images i where i.storage_bucket=p_bucket
  and p_path='__gallery_thumbnails_v1_960_q80/'||i.id::text||'.webp');
$$;
revoke all on function public.gallery_thumbnail_upload_allowed(text,text) from public;
grant execute on function public.gallery_thumbnail_upload_allowed(text,text) to authenticated;

-- Modify both the restrictive AND guard and the permissive INSERT policy.
-- Ordinary originals retain their exact M7 private-bucket/UUID/upload rules.
alter policy gallery_no_legacy_storage_insert on storage.objects with check(
 bucket_id not in ('prompt-images','prompt-images-private') or (
  public.is_admin() and storage.allow_only_operation('object.upload') and (
   (bucket_id='prompt-images-private' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$')
   or public.gallery_thumbnail_upload_allowed(bucket_id,name))));
alter policy gallery_simple_upload on storage.objects with check(
 public.is_admin() and storage.allow_only_operation('object.upload') and (
  (bucket_id='prompt-images-private' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}$')
  or public.gallery_thumbnail_upload_allowed(bucket_id,name)));
-- SELECT policies already invoke gallery_image_readable AND restrict operations.
-- UPDATE/DELETE guards, other buckets and all Module policies are unchanged.
commit;