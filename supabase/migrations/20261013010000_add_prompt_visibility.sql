-- Add server-enforced public/private prompt visibility without changing existing records.

alter table public.prompts
  add column is_published boolean not null default true;

alter table public.prompt_images
  add column storage_bucket text not null default 'prompt-images'
  check (storage_bucket in ('prompt-images', 'prompt-images-private'));

create index prompts_published_created_idx
  on public.prompts(is_published, created_at desc);

create or replace function public.set_prompt_visibility(
  p_prompt_id uuid,
  p_is_published boolean
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required';
  end if;

  update public.prompt_images
  set storage_bucket = case
    when p_is_published then 'prompt-images'
    else 'prompt-images-private'
  end
  where prompt_id = p_prompt_id;

  update public.prompts
  set is_published = p_is_published
  where id = p_prompt_id;

  if not found then
    raise exception 'Prompt not found';
  end if;
end;
$$;

revoke all on function public.set_prompt_visibility(uuid, boolean) from public;
grant execute on function public.set_prompt_visibility(uuid, boolean) to authenticated;

drop policy if exists "Prompts are publicly readable" on public.prompts;
create policy "Published prompts are public and admins see all" on public.prompts
  for select using (is_published or public.is_admin());

drop policy if exists "Images of readable prompts are public" on public.prompt_images;
create policy "Images follow prompt visibility" on public.prompt_images
  for select using (
    exists (
      select 1
      from public.prompts
      where prompts.id = prompt_images.prompt_id
        and (prompts.is_published or public.is_admin())
    )
  );

drop policy if exists "Tags of readable prompts are public" on public.prompt_tags;
create policy "Prompt tags follow prompt visibility" on public.prompt_tags
  for select using (
    exists (
      select 1
      from public.prompts
      where prompts.id = prompt_tags.prompt_id
        and (prompts.is_published or public.is_admin())
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'prompt-images-private',
  'prompt-images-private',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Admins read private prompt images" on storage.objects
  for select to authenticated
  using (bucket_id = 'prompt-images-private' and public.is_admin());

create policy "Admins upload private prompt images" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'prompt-images-private' and public.is_admin());

create policy "Admins update private prompt images" on storage.objects
  for update to authenticated
  using (bucket_id = 'prompt-images-private' and public.is_admin())
  with check (bucket_id = 'prompt-images-private' and public.is_admin());

create policy "Admins delete private prompt images" on storage.objects
  for delete to authenticated
  using (bucket_id = 'prompt-images-private' and public.is_admin());

-- Existing prompts and image rows remain public through their new column defaults.
