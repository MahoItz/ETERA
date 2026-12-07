-- Keep photographs as covers and allow videos in the same ordered galleries.
-- Derive the stored type from the immutable URL, including saves by old clients.
alter table public.photos add column media_type text generated always as (
  case when split_part(split_part(url, '?', 1), '#', 1) ~* '[.](mp4|webm)$' then 'video' else 'image' end
) stored;
alter table public.photos add constraint photos_video_not_cover check (media_type <> 'video' or position > 0);
alter table public.variants add constraint variants_image_cover check (
  image_url is null or split_part(split_part(image_url, '?', 1), '#', 1) !~* '[.](mp4|webm)$'
);

update storage.buckets set file_size_limit = 52428800,
  allowed_mime_types = array['image/webp', 'video/mp4', 'video/webm']
  where id = 'work-photos';

-- Reuse the upload leases, reference locks and cleanup protocol for videos.
create or replace function private.photo_valid_path(object_path text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(object_path ~ '^works/[A-Za-z0-9][A-Za-z0-9._-]*[.](webp|mp4|webm)$', false)
    and char_length(object_path) <= 240;
$$;

create function private.begin_work_video_upload(upload_id uuid, video_format text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare object_path text; object_url text; entry public.work_photo_cleanup%rowtype;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if video_format is null or video_format not in ('mp4', 'webm') then
    raise exception 'Video format must be MP4 or WebM' using errcode = '22023';
  end if;
  object_path := 'works/' || upload_id::text || '.' || video_format;
  object_url := private.photo_url(object_path);
  if upload_id is null or object_url is null then
    raise exception 'Video uploads are not configured' using errcode = '55000';
  end if;
  insert into public.work_photo_cleanup(url, storage_path, upload_actor, protected_until)
    values (object_url, object_path, auth.uid(), now() + interval '24 hours') on conflict (url) do nothing;
  select q.* into entry from public.work_photo_cleanup q where q.url = object_url for update;
  if entry.upload_actor is distinct from auth.uid() or entry.state in ('deleting', 'deleted') then
    raise exception 'Upload identifier is unavailable' using errcode = '55000';
  end if;
  update public.work_photo_cleanup set protected_until = now() + interval '24 hours',
    available_at = greatest(available_at, now() + interval '24 hours') where url = object_url;
  return jsonb_build_object('url', object_url, 'path', object_path);
end;
$$;
create function public.begin_work_video_upload(upload_id uuid, video_format text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.begin_work_video_upload(upload_id, video_format);
$$;
revoke all on function private.begin_work_video_upload(uuid,text), public.begin_work_video_upload(uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function private.begin_work_video_upload(uuid,text), public.begin_work_video_upload(uuid,text) to authenticated;

-- Validate every direct table write too: video references must be managed by
-- this project's bucket so the existing cleanup protection can follow them.
create function private.validate_gallery_video()
returns trigger language plpgsql security definer set search_path = '' as $$
declare object_path text;
begin
  if private.photo_decode_path(split_part(split_part(new.url, '?', 1), '#', 1)) ~* '[.](mp4|webm)$' then
    object_path := private.photo_path(new.url);
    if object_path is null or (new.storage_path is not null and new.storage_path <> object_path) then
      raise exception 'Invalid managed video URL' using errcode = '22023';
    end if;
    if new.position <= 0 then
      raise exception 'The gallery cover must be a photograph' using errcode = '22023';
    end if;
    new.storage_path := object_path;
    new.url := private.photo_url(object_path);
  end if;
  return new;
end;
$$;
revoke all on function private.validate_gallery_video() from public, anon, authenticated, service_role;
create trigger photos_validate_video before insert or update of url, storage_path, position on public.photos
  for each row execute function private.validate_gallery_video();

create function private.validate_variant_cover()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.photo_decode_path(split_part(split_part(new.image_url, '?', 1), '#', 1)) ~* '[.](mp4|webm)$' then
    raise exception 'The figure cover must be a photograph' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.validate_variant_cover() from public, anon, authenticated, service_role;
create trigger variants_validate_cover before insert or update of image_url on public.variants
  for each row execute function private.validate_variant_cover();

create function private.check_work_media(gallery jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare item jsonb; is_video boolean; item_position integer := 0;
begin
  if auth.uid() is null or not (select private.is_admin()) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  for item in select value from jsonb_array_elements(gallery) loop
    is_video := coalesce(private.photo_decode_path(split_part(split_part(item->>'url', '?', 1), '#', 1)) ~* '[.](mp4|webm)$', false);
    if item ? 'type' and (item->>'type' is null or item->>'type' not in ('image','video')
      or ((item->>'type' = 'video') is distinct from is_video)) then
      raise exception 'Invalid gallery media type' using errcode = '22023';
    end if;
    if item_position = 0 and is_video then
      raise exception 'The gallery cover must be a photograph' using errcode = '22023';
    end if;
    item_position := item_position + 1;
  end loop;
end;
$$;
revoke all on function private.check_work_media(jsonb) from public, anon, authenticated, service_role;
grant execute on function private.check_work_media(jsonb) to authenticated;

-- Amend only the validation hooks; preserve deployed save_work idempotency,
-- optimistic revisions (PT409), permissions and all other current behavior.
do $$
declare definition text; updated text;
begin
  definition := pg_get_functiondef('public.save_work(uuid,uuid,integer,jsonb)'::regprocedure);
  updated := replace(definition,
    '  -- Preserve IDs and non-editor variant fields, including variant-level photos.',
    '  perform private.check_work_media(payload->''photos'');' || chr(10) ||
    '  -- Preserve IDs and non-editor variant fields, including variant-level photos.');
  if updated = definition then raise exception 'Unexpected main gallery save definition'; end if;
  definition := updated;
  updated := replace(definition,
    '    insert into public.variants as v(id, work_id, name, description, image_url, price, availability, position, measurements)',
    '    if variant ? ''photos'' then perform private.check_work_media(variant->''photos''); end if;' || chr(10) ||
    '    insert into public.variants as v(id, work_id, name, description, image_url, price, availability, position, measurements)');
  if updated = definition then raise exception 'Unexpected variant gallery save definition'; end if;
  execute updated;
end;
$$;
