import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from './helpers/supabase-test-db.mjs';

let db;
const admin = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const visitor = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const base = 'https://test.supabase.co/storage/v1/object/public/work-photos/works/';
const photo = { url: base + 'cover.webp', alt: 'Обложка' };
const video = (format = 'mp4') => ({ url: base + 'turntable.' + format, alt: 'Видео', type: 'video' });
const draft = () => ({ title: 'Фото и видео', description: '', category: 'Тест', material: '', dimensions: '',
  soldAsSet: false, price: null, availability: 'available', status: 'published', featured: false,
  photos: [photo, video()], variants: [{ id: crypto.randomUUID(), name: 'Фигурка', availability: 'available', price: null, photos: [photo, video('webm')] }] });
const save = async (payload, id = null, revision = null, request = crypto.randomUUID()) =>
  (await db.query('select public.save_work($1,$2,$3,$4) as result', [request, id, revision, JSON.stringify(payload)])).rows[0].result;
async function isolated(fn) { await db.exec('begin'); try { await fn(); } finally { await db.exec('rollback'); } }
async function rejectsSql(fn, code) {
  await db.exec('savepoint expected_error');
  try { await assert.rejects(fn, error => error.code === code); }
  finally { await db.exec('rollback to savepoint expected_error; release savepoint expected_error'); }
}
before(async () => {
  db = await createTestDatabase();
  await db.exec(`insert into auth.users values ('${admin}'), ('${visitor}'); update public.profiles set role='admin' where id='${admin}';
    select set_config('request.jwt.claim.sub','${admin}',false);`);
});
after(() => db.close());

test('mixed galleries preserve order, cover and idempotent replay in both work and figure', () => isolated(async () => {
  const input = draft(), request = crypto.randomUUID();
  const created = await save(input, null, null, request);
  assert.deepEqual(created.photos.map(item => item.media_type), ['image', 'video']);
  assert.deepEqual(created.photos.map(item => item.url), input.photos.map(item => item.url));
  assert.equal(created.variants[0].photos[1].media_type, 'video');
  assert.equal(created.variants[0].image_url, photo.url);
  assert.deepEqual(await save(input, null, null, request), created);
  input.photos.push({ ...photo, url: base + 'other.webp' });
  input.photos = [input.photos[0], input.photos[2], input.photos[1]];
  delete input.photos[2].type; // old clients only know URL and alt.
  const updated = await save(input, created.id, 1);
  assert.deepEqual(updated.photos.map(item => item.media_type), ['image', 'image', 'video']);
  assert.equal(updated.photos[2].url, video().url);
}));

test('video covers, mismatched types and foreign video URLs roll back the entire save', () => isolated(async () => {
  const input = draft(), created = await save(input);
  const invalid = [
    [video(), photo],
    [photo, { ...video(), type: 'image' }],
    [photo, { ...video(), type: 'script' }],
    [photo, { ...video(), url: 'https://external.test/movie.mp4' }],
    [video().url.replace('.mp4', '%2Emp4')].map(url => ({ url, alt: '' })),
    [photo, { ...video(), url: base + 'unseen.mp4', storage_path: 'works/foreign.mp4' }],
  ];
  for (const gallery of invalid) for (const target of ['work', 'variant']) {
    const changed = structuredClone(input);
    if (target === 'work') changed.photos = gallery; else changed.variants[0].photos = gallery;
    await rejectsSql(() => save(changed, created.id, 1), '22023');
    assert.equal((await db.query('select revision from public.works where id=$1', [created.id])).rows[0].revision, 1);
    assert.equal((await db.query('select count(*)::int as count from public.work_save_requests where request->>\'work_id\'=$1', [created.id])).rows[0].count, 0);
  }
}));

test('encoded video URLs are normalized and cannot become image covers through legacy writes', () => isolated(async () => {
  const input = draft();
  input.photos[1] = { ...video(), url: video().url.replace('.mp4', '%2Emp4') };
  const created = await save(input);
  assert.equal(created.photos[1].url, video().url);
  assert.equal(created.photos[1].media_type, 'video');
  const legacy = structuredClone(input);
  delete legacy.variants[0].photos;
  legacy.variants[0].imageUrl = video().url.replace('.mp4', '%2Emp4');
  await rejectsSql(() => save(legacy, created.id, 1), '22023');
  await rejectsSql(() => db.query('insert into public.photos(work_id,url,position) values ($1,$2,0)', [created.id, video().url.replace('.mp4', '%2Emp4')]), '22023');
}));

test('video registration requires an administrator and a permitted format', () => isolated(async () => {
  await db.exec('set local role authenticated');
  for (const format of ['mp4', 'webm']) {
    const registered = (await db.query('select public.begin_work_video_upload($1,$2) as data', [crypto.randomUUID(), format])).rows[0].data;
    assert.ok(registered.path.endsWith('.' + format));
    const entry = (await db.query('select state, protected_until from public.work_photo_cleanup where url=$1', [registered.url])).rows[0];
    assert.equal(entry.state, 'queued');
    assert.ok(Date.parse(entry.protected_until) > Date.now());
  }
  await rejectsSql(() => db.query('select public.begin_work_video_upload($1,$2)', [crypto.randomUUID(), 'mov']), '22023');
  await db.query("select set_config('request.jwt.claim.sub',$1,true)", [visitor]);
  await rejectsSql(() => db.query('select public.begin_work_video_upload($1,$2)', [crypto.randomUUID(), 'mp4']), '42501');
  await rejectsSql(() => db.query("insert into storage.objects(bucket_id,name) values ('work-photos','works/visitor.mp4')"), '42501');
  await db.exec('set local role anon');
  await rejectsSql(() => db.query('select public.begin_work_video_upload($1,$2)', [crypto.randomUUID(), 'mp4']), '42501');
}));

test('attached videos remain protected and removed videos are eligible for server cleanup', () => isolated(async () => {
  const input = draft(), created = await save(input);
  await db.exec("update private.photo_cleanup_config set enabled=true, worker_secret='video-worker'; update public.work_photo_cleanup set available_at=now()-interval '1 day', protected_until=null");
  assert.equal((await db.query("select private.photo_is_used('works/turntable.mp4') as used")).rows[0].used, true);
  const claims = (await db.query("select * from public.claim_work_photo_cleanup('video-worker')")).rows;
  assert.ok(!claims.some(claim => claim.object_path === 'works/turntable.mp4'));
  input.photos = [photo];
  await save(input, created.id, 1);
  await db.exec("update public.work_photo_cleanup set available_at=now()-interval '1 day', protected_until=null, claim_until=null");
  const removedClaims = (await db.query("select * from public.claim_work_photo_cleanup('video-worker')")).rows;
  const removed = removedClaims.find(claim => claim.object_path === 'works/turntable.mp4');
  assert.ok(removed);
  assert.equal((await db.query('select public.confirm_work_photo_cleanup($1,$2,$3) as valid', ['video-worker', removed.object_path, removed.claim_token])).rows[0].valid, true);
  assert.equal((await db.query("select private.photo_is_used('works/turntable.webm') as used")).rows[0].used, true);
}));

test('bucket accepts only WebP images and supported videos up to 50 MiB', async () => {
  const bucket = (await db.query("select * from storage.buckets where id='work-photos'")).rows[0];
  assert.equal(Number(bucket.file_size_limit), 52428800);
  assert.deepEqual(bucket.allowed_mime_types, ['image/webp', 'video/mp4', 'video/webm']);
});

test('Storage rejects video disguised as an image, mismatched MIME and oversized images', () => isolated(async () => {
  await db.exec('set local role authenticated');
  const insert = (name, mime, size) => db.query("insert into storage.objects(bucket_id,name,metadata) values ('work-photos',$1,$2)", [name, JSON.stringify({ mimetype: mime, size })]);
  await insert('works/valid.mp4', 'video/mp4', 5000000);
  await insert('works/valid.webm', 'video/webm', 5000000);
  await insert('works/valid.webp', 'image/webp', 100000);
  await rejectsSql(() => insert('works/pretend.webp', 'video/mp4', 5000), '42501');
  await rejectsSql(() => insert('works/pretend.mp4', 'image/webp', 5000), '42501');
  await rejectsSql(() => insert('works/large.webp', 'image/webp', 1572865), '42501');
  await rejectsSql(() => insert('works/large.mp4', 'video/mp4', 52428801), '42501');
}));
