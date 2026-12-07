-- Storage supplies MIME metadata during authorization and again when committing
-- an upload. Keep the original image size limit when broadening this bucket.
-- Older preflight probes can omit metadata; their final insert still supplies it.
create function private.work_media_metadata_valid(object_path text, object_metadata jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare expected_mime text; byte_limit bigint; size_text text;
begin
  if object_metadata is null then return true; end if;
  if object_path ~ '[.]webp$' then expected_mime := 'image/webp'; byte_limit := 1572864;
  elsif object_path ~ '[.]mp4$' then expected_mime := 'video/mp4'; byte_limit := 52428800;
  elsif object_path ~ '[.]webm$' then expected_mime := 'video/webm'; byte_limit := 52428800;
  else return false;
  end if;
  if lower(object_metadata->>'mimetype') is distinct from expected_mime then return false; end if;
  size_text := coalesce(object_metadata->>'size', object_metadata->>'contentLength');
  if size_text is null then return true; end if;
  if size_text !~ '^[0-9]+$' then return false; end if;
  return size_text::numeric > 0 and size_text::numeric <= byte_limit;
end;
$$;
revoke all on function private.work_media_metadata_valid(text,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.work_media_metadata_valid(text,jsonb) to authenticated;
create policy "work media formats match immutable paths" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'work-photos' or private.work_media_metadata_valid(name, metadata));

