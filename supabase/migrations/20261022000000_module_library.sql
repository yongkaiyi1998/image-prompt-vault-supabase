-- MODULE-001. Apply manually after reviewing against the target project.
create table public.modules (
 id uuid primary key default gen_random_uuid(),
 name text not null check (length(btrim(name)) between 1 and 120),
 description text not null default '' check (length(description) <= 500),
 module_type text not null check (module_type in ('Character','Outfit','Pose','Scene','Style','Composition','Lighting','Other')),
 content text not null check (length(btrim(content)) > 0 and length(content) <= 100000),
 is_published boolean not null default false,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.module_tags (
 id uuid primary key default gen_random_uuid(), name text not null check (length(btrim(name)) between 1 and 40),
 slug text not null unique, created_at timestamptz not null default now()
);
create unique index module_tags_name_unique on public.module_tags(lower(btrim(name)));
create table public.module_tag_links (
 module_id uuid references public.modules on delete cascade not null,
 tag_id uuid references public.module_tags on delete cascade not null, primary key(module_id, tag_id)
);
create table public.module_images (
 id uuid primary key, module_id uuid not null references public.modules on delete cascade,
 storage_bucket text not null check (storage_bucket in ('module-images','module-images-private')),
 storage_path text not null unique,
 thumbnail_path text unique,
 alt_text text not null default '' check(length(alt_text) <= 300),
 position smallint not null check(position between 0 and 4), unique(module_id, position),
 check(storage_path = module_id::text || '/' || id::text || '/original'),
 check(thumbnail_path is null or thumbnail_path = module_id::text || '/' || id::text || '/thumbnail')
);
create index modules_list_idx on public.modules(is_published, created_at desc, id);
create index modules_type_idx on public.modules(module_type);
create index module_links_tag_idx on public.module_tag_links(tag_id, module_id);
-- Persistent leases intentionally do not expire mid-operation. A killed function
-- leaves a recoverable lock rather than allowing overlapping Storage mutations.
create table public.module_write_locks(id uuid primary key, owner uuid not null, created_at timestamptz not null default now());
alter table public.module_write_locks enable row level security;
alter table public.module_write_locks force row level security;
grant select, insert, delete on public.module_write_locks to authenticated;
create policy module_locks_manage on public.module_write_locks for all to authenticated using(public.is_admin()) with check(public.is_admin());
create trigger modules_updated before update on public.modules for each row execute function public.set_updated_at();
alter table public.modules enable row level security;
alter table public.modules force row level security;
alter table public.module_tags enable row level security;
alter table public.module_tags force row level security;
alter table public.module_tag_links enable row level security;
alter table public.module_tag_links force row level security;
alter table public.module_images enable row level security;
alter table public.module_images force row level security;
grant select on public.modules, public.module_tags, public.module_tag_links, public.module_images to anon, authenticated;
grant insert, update, delete on public.modules, public.module_tags, public.module_tag_links, public.module_images to authenticated;
create policy modules_read on public.modules for select using(is_published or public.is_admin());
create policy modules_manage on public.modules for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy module_links_read on public.module_tag_links for select using(exists(select 1 from public.modules m where m.id = module_id));
create policy module_links_manage on public.module_tag_links for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy module_tags_read on public.module_tags for select using(public.is_admin() or exists(select 1 from public.module_tag_links l join public.modules m on m.id=l.module_id where l.tag_id=module_tags.id and m.is_published));
create policy module_tags_manage on public.module_tags for all to authenticated using(public.is_admin()) with check(public.is_admin());
create policy module_images_read on public.module_images for select using(public.is_admin() or (storage_bucket='module-images' and exists(select 1 from public.modules m where m.id=module_id and m.is_published)));
create policy module_images_manage on public.module_images for all to authenticated using(public.is_admin()) with check(public.is_admin());

-- Position slots enforce the five-image limit even with concurrent direct writes.
-- All files are staged privately. Only the API promotes validated references.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 -- Both buckets deny permanent public URLs. Published references are delivered
 -- through short-lived signed URLs after RLS checks, including during failures.
 ('module-images','module-images',false,10485760,array['image/jpeg','image/png','image/webp']),
 ('module-images-private','module-images-private',false,10485760,array['image/jpeg','image/png','image/webp']);
create policy module_storage_read on storage.objects for select using(
 (bucket_id in ('module-images','module-images-private') and public.is_admin())
 or (bucket_id='module-images' and exists(
  select 1 from public.module_images i join public.modules m on m.id=i.module_id
  where m.is_published and i.storage_bucket='module-images' and storage.objects.name in (i.storage_path,i.thumbnail_path)
 )));
create policy module_storage_insert on storage.objects for insert to authenticated with check(bucket_id in ('module-images','module-images-private') and public.is_admin());
create policy module_storage_update on storage.objects for update to authenticated using(bucket_id in ('module-images','module-images-private') and public.is_admin()) with check(bucket_id in ('module-images','module-images-private') and public.is_admin());
create policy module_storage_delete on storage.objects for delete to authenticated using(bucket_id in ('module-images','module-images-private') and public.is_admin());

-- Deferred checks allow one transactional metadata swap, but reject direct SQL /
-- PostgREST updates that mismatch visibility or reference missing Storage objects.
create function public.check_module_image_visibility() returns trigger
language plpgsql set search_path='' as $$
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
   or (not m.is_published and exists(select 1 from storage.objects o where o.bucket_id='module-images' and o.name in (i.storage_path,i.thumbnail_path)))
  )
 ) then raise exception 'Module image visibility or Storage reference mismatch' using errcode='23514'; end if;
 return null;
end $$;
revoke all on function public.check_module_image_visibility() from public;
create constraint trigger modules_image_visibility after insert or update on public.modules
deferrable initially deferred for each row execute function public.check_module_image_visibility();
create constraint trigger module_images_visibility after insert or update on public.module_images
deferrable initially deferred for each row execute function public.check_module_image_visibility();

-- Invoker security deliberately retains caller RLS. No service-role CRUD.
create function public.save_module(p_id uuid, p_data jsonb, p_tags uuid[], p_new_tags text[], p_images jsonb, p_expected timestamptz)
returns uuid language plpgsql set search_path='' as $$
declare t text; tid uuid; current_updated timestamptz;
begin
 if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select updated_at into current_updated from public.modules where id=p_id for update;
 if (current_updated is not null and current_updated is distinct from p_expected) or (current_updated is null and p_expected is not null) then
  raise exception 'Module changed; reload before saving' using errcode='40001';
 end if;
 if jsonb_array_length(p_images)>5 or cardinality(p_tags)>30 or cardinality(p_new_tags)>30 then raise exception 'Too many images or tags'; end if;
 insert into public.modules(id,name,description,module_type,content,is_published)
 values(p_id,p_data->>'name',p_data->>'description',p_data->>'module_type',p_data->>'content',(p_data->>'is_published')::boolean)
 on conflict(id) do update set name=excluded.name,description=excluded.description,module_type=excluded.module_type,content=excluded.content,is_published=excluded.is_published;
 delete from public.module_tag_links where module_id=p_id;
 insert into public.module_tag_links select p_id,unnest(p_tags) on conflict do nothing;
 foreach t in array p_new_tags loop
  insert into public.module_tags(name,slug) values(btrim(t),gen_random_uuid()::text) on conflict do nothing;
  select id into tid from public.module_tags where lower(btrim(name))=lower(btrim(t));
  insert into public.module_tag_links values(p_id,tid) on conflict do nothing;
 end loop;
 delete from public.module_images where module_id=p_id;
 insert into public.module_images(id,module_id,storage_bucket,storage_path,thumbnail_path,alt_text,position)
 select (x->>'id')::uuid,p_id,x->>'storage_bucket',x->>'storage_path',x->>'thumbnail_path',x->>'alt_text',(n-1)::smallint
 from jsonb_array_elements(p_images) with ordinality as items(x,n);
 return p_id;
end $$;
revoke all on function public.save_module(uuid,jsonb,uuid[],text[],jsonb,timestamptz) from public;
grant execute on function public.save_module(uuid,jsonb,uuid[],text[],jsonb,timestamptz) to authenticated;
