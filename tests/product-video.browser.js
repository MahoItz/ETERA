// Start Vite, open its URL using playwright-cli, then:
// playwright-cli run-code --filename=tests/product-video.browser.js
// Every external request is mocked. No production files or accounts are changed.
async page => {
  const origin = new URL(page.url()).origin;
  const check = (value, message) => { if (!value) throw new Error(message); };
  const errors = [], savedPayloads = [], uploads = [];
  page.on('pageerror', error => errors.push(error.message));
  // Generate a small, genuinely decodable clip without downloading a fixture.
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 200;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ead3df'; ctx.fillRect(0, 0, 160, 200);
    ctx.fillStyle = '#84576f'; ctx.fillRect(40, 40, 80, 120);
    const stream = canvas.captureStream(10), chunks = [];
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const finished = new Promise(resolve => recorder.onstop = resolve);
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.start();
    let frame = 0;
    const drawing = setInterval(() => {
      ctx.fillStyle = '#ead3df'; ctx.fillRect(0, 0, 160, 200);
      ctx.fillStyle = '#84576f'; ctx.fillRect(20 + frame++ % 50, 40, 80, 120);
    }, 100);
    await new Promise(resolve => setTimeout(resolve, 1800));
    clearInterval(drawing);
    recorder.stop(); await finished;
    stream.getTracks().forEach(track => track.stop());
    return btoa(String.fromCharCode(...new Uint8Array(await new Blob(chunks).arrayBuffer())));
  });
  const clip = Buffer.from(base64, 'base64');
  const storageBase = 'https://bznkcwgklcodoseeqaet.supabase.co/storage/v1/object/public/work-photos/';
  const videoUrl = storageBase + 'works/browser-video.webm';
  const user = { id: '33333333-3333-4333-8333-333333333333', aud: 'authenticated', role: 'authenticated', email: 'video@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-12-07T00:00:00Z' };
  const part = value => btoa(JSON.stringify(value)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: user.id, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.test`;
  const image = { url: '/images/Master.webp', alt: 'Обложка', position: 0 };
  const video = { url: videoUrl, alt: 'Разные ракурсы', media_type: 'video', position: 1 };
  let work = { id: '11111111-1111-4111-8111-111111111111', slug: 'video-product', title: 'Товар с видео', description: 'Проверка смешанной галереи', material: 'Гипс', dimensions: '', price: 500, sold_as_set: true, availability: 'available', status: 'published', featured: false, revision: 1, updated_at: '2026-12-07T00:00:00Z', category: { name: 'Декор' }, photos: [image, video, { ...image, url: '/images/Main_logo.webp', position: 2 }], variants: [{ id: '22222222-2222-4222-8222-222222222222', slug: 'figure', name: 'Фигурка', description: '', price: 250, image_url: image.url, availability: 'available', position: 0, photos: [image, video] }] };
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url()), table = url.pathname.split('/').pop();
    if (url.origin === origin) return route.continue();
    const json = data => route.fulfill({ json: data });
    if (url.pathname.includes('/storage/v1/object/') && request.method() === 'GET') return route.fulfill({ contentType: 'video/webm', body: clip, headers: { 'Accept-Ranges': 'bytes' } });
    if (url.pathname.includes('/storage/v1/object/') && request.method() === 'POST') { uploads.push({ type: request.headers()['content-type'], path: url.pathname }); return json({ Key: url.pathname }); }
    if (table === 'begin_work_video_upload') {
      const path = `works/${request.postDataJSON().upload_id}.webm`;
      return json({ path, url: storageBase + path });
    }
    if (table === 'renew_work_photo_upload') return json(true);
    if (table === 'record_site_diagnostic' || table === 'record_site_pageview') return json(null);
    if (table === 'user') return json(user);
    if (table === 'profiles') return json({ id: user.id });
    if (table === 'catalog_cards') {
      const result = await page.evaluate(async ({ works, href }) => (await import('/tests/helpers/catalog-fixture.js')).catalogFixture(works, href), { works: [work], href: url.href });
      return route.fulfill({ json: result.rows, headers: { 'content-range': `*/${result.total}`, 'access-control-expose-headers': 'Content-Range' } });
    }
    if (table === 'works') return json(work);
    if (table === 'save_work') {
      const { payload } = request.postDataJSON(); savedPayloads.push(payload);
      const gallery = items => items.map((item, position) => ({ ...item, media_type: item.type ?? 'image', position }));
      work = { ...work, ...payload, revision: work.revision + 1, photos: gallery(payload.photos), variants: payload.variants.map((variant, position) => ({ ...variant, position, image_url: variant.imageUrl, photos: gallery(variant.photos) })) };
      return json(work);
    }
    const data = { site_settings: { name: 'Мастерская', hero_mode: 'standard', contact: '' }, categories: [{ name: 'Декор' }], category_list_state: { revision: 1 }, tree_ornaments: [], favorite_counts: {}, favorites: [], chat_inbox: { threads: [], unread_count: 0, has_more: false }, cart_list: [], dimension_suggestions: [] };
    return Object.hasOwn(data, table) ? json(data[table]) : route.abort();
  });
  await page.evaluate(({ token, user }) => {
    localStorage.clear();
    localStorage.setItem('sb-bznkcwgklcodoseeqaet-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test', expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user }));
  }, { token, user });
  const scenarios = [];
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${origin}/?work=video-product`);
    const thumbs = page.locator('.product-gallery-thumbnails button');
    await thumbs.first().waitFor();
    check(await page.locator('.product-gallery video').count() === 0, 'Video loaded before selected');
    await thumbs.nth(1).click();
    const player = page.locator('.product-gallery video');
    await player.waitFor();
    check(await player.getAttribute('controls') !== null, 'Native video controls missing');
    check(await player.getAttribute('playsinline') !== null, 'Inline playback missing');
    check(await player.getAttribute('autoplay') === null, 'Unexpected autoplay');
    await player.evaluate(video => video.play());
    check(await player.evaluate(video => !video.paused && video.readyState >= 2), 'Video does not play');
    await thumbs.nth(2).click();
    check(await page.locator('.product-gallery video').count() === 0, 'Previous video remained mounted');
    await thumbs.nth(1).click();
    await page.locator('.product-gallery video').waitFor();
    const expand = page.locator('.product-gallery-stage button').filter({ has: page.locator('svg.lucide-maximize-2') });
    await expand.click();
    const lightbox = page.locator('.photo-lightbox');
    await lightbox.waitFor();
    check(await page.locator('.product-gallery video').evaluate(video => video.paused), 'Inline video kept playing under lightbox');
    await lightbox.locator('video').evaluate(video => video.play());
    await lightbox.locator('video').focus();
    await page.keyboard.press('ArrowRight');
    check(await lightbox.locator('video').count() === 1, 'Native video arrow key changed gallery');
    await lightbox.locator('.photo-lightbox-next').click();
    check(await lightbox.locator('video').count() === 0, 'Lightbox kept previous video');
    await lightbox.locator('.photo-lightbox-header button').click();
    const picker = width <= 760 ? page.locator('.product-mobile-variant-strip button') : page.locator('.variant-options button');
    await picker.nth(1).click();
    await page.locator('.product-gallery-thumbnails button').nth(1).click();
    await page.locator('.product-gallery video').waitFor();
    check(await page.locator('.product-modal').evaluate(el => el.scrollWidth <= el.clientWidth), 'Horizontal product overflow');
    scenarios.push(`mixed gallery, actual playback, lightbox and variant at ${width}px`);
  }
  await page.goto(`${origin}/?work=video-product`);
  await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
  const panel = page.locator('.work-photo-panel').first();
  const input = panel.locator('input[type=file]');
  check((await input.getAttribute('accept')).includes('video/webm'), 'Editor does not accept video');
  await panel.locator('.work-photo-tile .work-photo-select').nth(1).click();
  check(await panel.getByRole('button', { name: 'На обложку', exact: true }).isDisabled(), 'Video can be selected as cover');
  await input.setInputFiles({ name: 'broken.webm', mimeType: 'video/webm', buffer: Buffer.from('not a video') });
  await page.locator('.work-form-error').waitFor();
  check(await panel.locator('.work-photo-tile').count() === 3, 'Invalid video was added');
  await input.setInputFiles({ name: 'view.webm', mimeType: 'video/webm', buffer: clip });
  await panel.locator('.work-photo-tile').nth(3).waitFor();
  await panel.locator('.work-photo-tile .work-photo-select').last().click();
  await panel.locator('video').waitFor();
  await page.getByRole('button', { name: 'Сохранить работу', exact: true }).click();
  await panel.waitFor({ state: 'detached' });
  check(savedPayloads.length === 1, 'Editor did not save once');
  check(savedPayloads[0].photos[3].type === 'video', 'Video type lost in save');
  check(savedPayloads[0].variants[0].photos[1].type === 'video', 'Variant video type lost');
  check(uploads.length === 1 && uploads[0].path.endsWith('.webm'), 'Video was not uploaded once with correct extension');
  await page.goto(`${origin}/?work=video-product`);
  await page.locator('.product-gallery-thumbnails button').nth(3).click();
  await page.locator('.product-gallery video').evaluate(video => video.play());
  scenarios.push('editor upload, protected registration, save, reload and playback');
  check(errors.length === 0, `Browser errors: ${errors.join(', ')}`);
  return { passed: true, scenarios, uploaded: uploads.length, browserErrors: errors };
}
