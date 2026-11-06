-- Image Prompt Vault: initial schema, RLS, and public image bucket.
-- Run through the Supabase CLI or paste this entire migration into the SQL Editor.

create extension if not exists pgcrypto;

create table public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;
alter table public.admin_users force row level security;
revoke all privileges on table public.admin_users from public, anon, authenticated;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  slug text not null unique check (char_length(slug) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  slug text not null unique check (char_length(slug) between 1 and 80),
  created_at timestamptz not null default now()
);

create table public.prompts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  content text not null check (char_length(content) > 0),
  description text check (description is null or char_length(description) <= 300),
  category_id uuid references public.categories(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.prompt_images (
  id uuid primary key default gen_random_uuid(),
  prompt_id uuid not null references public.prompts(id) on delete cascade,
  storage_path text not null unique,
  alt_text text,
  position smallint not null default 0 check (position >= 0),
  created_at timestamptz not null default now()
);

create table public.prompt_tags (
  prompt_id uuid not null references public.prompts(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  primary key (prompt_id, tag_id)
);

create index prompts_category_id_idx on public.prompts(category_id);
create index prompts_created_at_idx on public.prompts(created_at desc);
create index prompt_images_prompt_id_idx on public.prompt_images(prompt_id);
create index prompt_tags_tag_id_idx on public.prompt_tags(tag_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public;

create trigger prompts_set_updated_at
before update on public.prompts
for each row execute function public.set_updated_at();

create or replace function public.enforce_prompt_image_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.prompt_images where prompt_id = new.prompt_id) >= 5 then
    raise exception 'A prompt can have at most 5 images';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_prompt_image_limit() from public;

create trigger prompt_images_limit
before insert on public.prompt_images
for each row execute function public.enforce_prompt_image_limit();

alter table public.categories enable row level security;
alter table public.tags enable row level security;
alter table public.prompts enable row level security;
alter table public.prompt_images enable row level security;
alter table public.prompt_tags enable row level security;
alter table public.categories force row level security;
alter table public.tags force row level security;
alter table public.prompts force row level security;
alter table public.prompt_images force row level security;
alter table public.prompt_tags force row level security;

-- Explicit API privileges are required when "Automatically expose new tables" is disabled.
-- RLS policies below still decide which granted operations each request may perform.
grant usage on schema public to anon, authenticated;
grant select on table
  public.categories,
  public.tags,
  public.prompts,
  public.prompt_images,
  public.prompt_tags
to anon, authenticated;
grant insert, update, delete on table
  public.categories,
  public.tags,
  public.prompts,
  public.prompt_images
to authenticated;
grant insert, delete on table public.prompt_tags to authenticated;

create policy "Categories are publicly readable" on public.categories for select using (true);
create policy "Admins manage categories" on public.categories for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "Tags are publicly readable" on public.tags for select using (true);
create policy "Admins manage tags" on public.tags for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy "Prompts are publicly readable" on public.prompts for select using (true);
create policy "Admins insert prompts" on public.prompts for insert to authenticated with check (public.is_admin());
create policy "Admins update prompts" on public.prompts for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admins delete prompts" on public.prompts for delete to authenticated using (public.is_admin());

create policy "Images of readable prompts are public" on public.prompt_images
  for select using (exists (select 1 from public.prompts where prompts.id = prompt_images.prompt_id));
create policy "Admins insert image rows" on public.prompt_images for insert to authenticated with check (public.is_admin());
create policy "Admins update image rows" on public.prompt_images for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "Admins delete image rows" on public.prompt_images for delete to authenticated using (public.is_admin());

create policy "Tags of readable prompts are public" on public.prompt_tags
  for select using (exists (select 1 from public.prompts where prompts.id = prompt_tags.prompt_id));
create policy "Admins insert prompt tags" on public.prompt_tags for insert to authenticated with check (public.is_admin());
create policy "Admins delete prompt tags" on public.prompt_tags for delete to authenticated using (public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('prompt-images', 'prompt-images', true, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Prompt images are publicly readable" on storage.objects
  for select using (bucket_id = 'prompt-images');
create policy "Admins upload prompt images" on storage.objects
  for insert to authenticated with check (bucket_id = 'prompt-images' and public.is_admin());
create policy "Admins update prompt images" on storage.objects
  for update to authenticated using (bucket_id = 'prompt-images' and public.is_admin()) with check (bucket_id = 'prompt-images' and public.is_admin());
create policy "Admins delete prompt images" on storage.objects
  for delete to authenticated using (bucket_id = 'prompt-images' and public.is_admin());

-- No administrator is inserted here by design. Add the Auth user's real UUID manually.
