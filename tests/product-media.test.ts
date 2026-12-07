import { test } from "node:test";
import assert from "node:assert/strict";
import { isVideoMedia, MAX_VIDEO_BYTES } from "../lib/product-media.ts";
import { seed, validateWork } from "../lib/model.ts";

test("media types are backward compatible with saved URLs and staged blobs", () => {
  assert.equal(isVideoMedia({ url: "blob:staged", type: "video" }), true);
  assert.equal(isVideoMedia({ url: "https://example.test/turntable.mp4?download=1" }), true);
  assert.equal(isVideoMedia({ url: "https://example.test/turntable.webm" }), true);
  assert.equal(isVideoMedia({ url: "https://example.test/photo.webp" }), false);
  assert.equal(MAX_VIDEO_BYTES, 52428800);
});

test("validation preserves video type and requires a photograph as cover", () => {
  const video = { url: seed[0].photos[0].url.replace(/\.webp$/, ".mp4"), alt: "Со всех сторон", type: "video" as const };
  const result = validateWork({ ...seed[0], photos: [seed[0].photos[0], video] });
  assert.equal(result.photos[1].type, "video");
  assert.throws(() => validateWork({ ...seed[0], photos: [video] }), /обложки/);
  assert.throws(() => validateWork({ ...seed[0], photos: [seed[0].photos[0], { ...video, type: "image" }] }), /тип/);
});
