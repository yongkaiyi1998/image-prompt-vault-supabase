-- GALLERY-FIX-001: scope the existing Module Storage read policy to its
-- intended client roles. Apply ONCE after M7 (20261026000000_gallery_simplify).
--
-- Production symptom: save_gallery_prompt returned 403 / 42501:
-- "permission denied for table modules".
-- Cause: the pre-existing PUBLIC module_storage_read policy on storage.objects
-- reads public.modules. M7's gallery_writer checks Gallery image metadata in
-- storage.objects but intentionally has no privileges on public.modules.
--
-- This does not change the USING expression, Storage buckets, table grants,
-- Gallery RPCs, metadata, or image bytes. Module clients remain anon/authenticated.
-- Do not replay M7 or execute the separate legacy-retirement script.

begin;

do $$
declare
  existing_roles oid[];
  existing_using text;
begin
  if not exists (select 1 from pg_roles where rolname = 'gallery_writer') then
    raise exception 'M7 gallery_writer role is missing; stop and reconcile';
  end if;

  select p.polroles, pg_get_expr(p.polqual, p.polrelid)
    into existing_roles, existing_using
  from pg_policy p
  where p.polrelid = to_regclass('storage.objects')
    and p.polname = 'module_storage_read';

  if not found then
    raise exception 'module_storage_read policy is missing; stop and reconcile';
  end if;

  if existing_roles is distinct from array[0::oid] then
    raise exception 'module_storage_read role scope differs from expected PUBLIC; stop and reconcile';
  end if;

  if existing_using is null
    or position('module_images' in existing_using) = 0
    or position('modules' in existing_using) = 0 then
    raise exception 'module_storage_read USING expression differs from expected Module policy; stop and reconcile';
  end if;

  if has_table_privilege('gallery_writer', 'public.modules', 'SELECT') then
    raise exception 'gallery_writer unexpectedly has SELECT on modules; stop and reconcile';
  end if;
end $$;

-- PostgreSQL no longer evaluates this Module policy in Gallery writer queries.
-- Preserve the original USING expression unchanged for browser client roles.
alter policy module_storage_read on storage.objects to anon, authenticated;

commit;
