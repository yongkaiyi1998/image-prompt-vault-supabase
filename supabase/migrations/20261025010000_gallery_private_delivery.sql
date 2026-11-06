-- UNEXECUTED MEDIA CUTOVER. M5 + compatible app, owner-verified backups,
-- restricted media identity provisioning and explicit execution approval required.
-- Owner must first set BOTH buckets private through the supported Storage API.
-- SQL only asserts readiness and installs authorization; it never edits bucket rows.
-- Keep writers paused until this transaction commits and post-change QA passes.
-- Changing flags does NOT revoke historical signed capabilities/cached copies.
begin;
GRANT gallery_protocol TO postgres WITH SET TRUE, INHERIT FALSE;
do $$ begin
 if to_regprocedure('storage.allow_only_operation(text)') is null or to_regprocedure('storage.allow_any_operation(text[])') is null then
  raise exception 'Operation-aware Storage helpers required; do not widen policies'; end if;
 if (select count(*) from storage.buckets where id in ('prompt-images','prompt-images-private') and not public)<>2 then
  raise exception 'Owner Storage API cutover must confirm both Gallery buckets private'; end if;
end $$;
create table gallery_private.media_readers(user_id uuid primary key references auth.users(id) on delete cascade);
alter table gallery_private.media_readers enable row level security;
alter table gallery_private.media_readers force row level security;
create policy gallery_reader_registry_owner on gallery_private.media_readers for select to gallery_protocol using(true);
grant select on gallery_private.media_readers to gallery_protocol;
-- Owner provisions a dedicated Auth account and privately allowlists it. Empty
-- allowlist fails closed. It must never be an admin or receive elevated roles.
create function public.gallery_is_media_reader()
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and not public.is_admin()
  and exists(select 1 from gallery_private.media_readers where user_id=auth.uid());
$$;
create function public.gallery_storage_permission(p_bucket text,p_path text,p_action text)
returns boolean language sql stable security definer set search_path='' as $$
 select case p_action
 when 'read' then public.gallery_is_media_reader() and exists(
  select 1 from gallery_private.objects r join public.prompt_images i on i.id=r.image_id
  where r.bucket=p_bucket and r.path=p_path and r.state='live' and i.storage_bucket=r.bucket and i.storage_path=r.path)
 when 'upload' then public.is_admin() and exists(
  select 1 from gallery_private.objects r join gallery_private.operations o on o.id=r.operation_id
  join gallery_private.prompt_state s on s.prompt_id=o.prompt_id
  where r.bucket=p_bucket and r.path=p_path and r.state='staged' and o.actor=auth.uid()
  and o.status='prepared' and s.active_operation=o.id)
 when 'purge' then public.is_admin() and exists(
  select 1 from gallery_private.objects r where r.bucket=p_bucket and r.path=p_path and r.state='purge_authorized'
  and not exists(select 1 from public.prompt_images i where i.storage_bucket=r.bucket and i.storage_path=r.path))
 else false end;
$$;
-- The read helper needs FORCE-RLS read access under the NOLOGIN owner for media
-- account requests (which intentionally fail is_admin()). No metadata RPC exposes it.
create policy gallery_media_registry_read on public.prompt_images for select to gallery_protocol using(true);
grant create on schema public to gallery_protocol;
alter function public.gallery_is_media_reader() owner to gallery_protocol;
alter function public.gallery_storage_permission(text,text,text) owner to gallery_protocol;
revoke create on schema public from gallery_protocol;
revoke all on function public.gallery_is_media_reader(),public.gallery_storage_permission(text,text,text) from public,anon,authenticated;
grant execute on function public.gallery_is_media_reader(),public.gallery_storage_permission(text,text,text) to anon,authenticated;

-- Restrictive guards defeat old permissive Gallery policies without changing the
-- policies/permissions for Module buckets. No SELECT means no public signing.
create policy gallery_private_delivery_only on storage.objects as restrictive for select to anon,authenticated
 using(bucket_id not in ('prompt-images','prompt-images-private') or (
  (storage.allow_only_operation('object.get_authenticated') and public.gallery_storage_permission(bucket_id,name,'read'))
  or (storage.allow_any_operation(array['object.delete','object.delete_many']) and public.gallery_storage_permission(bucket_id,name,'purge'))
 ));
create policy gallery_broker_download on storage.objects for select to authenticated
 using(bucket_id in ('prompt-images','prompt-images-private') and storage.allow_only_operation('object.get_authenticated')
  and public.gallery_storage_permission(bucket_id,name,'read'));
alter policy gallery_no_legacy_storage_insert on storage.objects
 with check(bucket_id not in ('prompt-images','prompt-images-private') or (
  storage.allow_only_operation('object.upload') and public.gallery_storage_permission(bucket_id,name,'upload')));
create policy gallery_manifest_upload on storage.objects for insert to authenticated
 with check(bucket_id='prompt-images-private' and storage.allow_only_operation('object.upload')
  and public.gallery_storage_permission(bucket_id,name,'upload'));
alter policy gallery_no_legacy_storage_delete on storage.objects
 using(bucket_id not in ('prompt-images','prompt-images-private') or (
  storage.allow_any_operation(array['object.delete','object.delete_many']) and public.gallery_storage_permission(bucket_id,name,'purge')));
create policy gallery_authorized_purge on storage.objects for delete to authenticated
 using(bucket_id in ('prompt-images','prompt-images-private') and public.gallery_storage_permission(bucket_id,name,'purge'));
-- UPDATE stays denied: no overwrite, copy/move replacement or cross-bucket move.
REVOKE gallery_protocol FROM postgres;
commit;
