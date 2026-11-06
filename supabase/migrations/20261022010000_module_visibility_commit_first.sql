-- Both module buckets MUST remain non-public. Anonymous Storage access is gated
-- by module_images joined to published modules (module_storage_read policy).
-- Allow obsolete objects to remain until post-commit cleanup: they have no
-- anonymously readable reference after privatization. Never delete live sources
-- before the atomic module metadata commit.
do $$
begin
 if (select count(*) from storage.buckets where id in ('module-images','module-images-private') and not public) <> 2 then
  raise exception 'Both module buckets must exist and remain non-public before this migration';
 end if;
end $$;

create or replace function public.check_module_image_visibility() returns trigger
language plpgsql security invoker set search_path='' as $$
declare module_key uuid;
begin
 if tg_table_name='modules' then module_key=coalesce(new.id,old.id);
 else module_key=coalesce(new.module_id,old.module_id); end if;
 if exists (
  select 1 from public.module_images i join public.modules m on m.id=i.module_id
  where m.id=module_key and (
   i.storage_bucket <> case when m.is_published then 'module-images' else 'module-images-private' end
   or not exists(select 1 from storage.objects o where o.bucket_id=i.storage_bucket and o.name=i.storage_path)
   or (i.thumbnail_path is not null and not exists(select 1 from storage.objects o where o.bucket_id=i.storage_bucket and o.name=i.thumbnail_path))
  )
 ) then raise exception 'Module image visibility or Storage reference mismatch' using errcode='23514'; end if;
 return null;
end $$;
revoke all on function public.check_module_image_visibility() from public;
