import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bannerVideoPlans,
  MAX_CLIP_BYTES,
  MAX_VIDEO_BYTES,
  prepareSponsorClip,
  videoToBannerGif,
} from "./sponsor-video";

test("video banners keep the entire duration at every compression level", () => {
  for (const [w, h, seconds] of [
    [1920, 320, 6.25],
    [3840, 1920, 10],
    [320, 50, 0.12],
  ]) {
    const plans = bannerVideoPlans(w, h, seconds);
    assert.ok(plans.length > 1);
    for (const { width, height, frames, pictureWidth, left } of plans) {
      assert.equal(width, pictureWidth);
      assert.equal(left, 0);
      assert.ok(width <= Math.min(640, w) && width >= 2 * height);
      assert.ok(Math.abs(height - (width * h) / w) <= 1, "aspect ratio preserved");
      assert.ok(frames.length >= 2 && frames.length <= 120);
      assert.ok(width * height * frames.length <= 12_000_000);
      assert.equal(frames[0].time, 0);
      assert.ok(
        frames.every(({ time, delay }) => time < seconds && delay >= 50 && delay % 10 === 0),
      );
      assert.equal(
        frames.reduce((total, frame) => total + frame.delay, 0),
        seconds * 1000,
      );
      assert.ok(frames.at(-1)!.time >= seconds - seconds / frames.length - 1e-6);
    }
  }
  const [initial] = bannerVideoPlans(1280, 200, 10);
  assert.deepEqual([initial.width, initial.height, initial.frames.length], [640, 100, 120]);
});

test("16:9 and other landscape clips get centered padding without cropping or stretching", () => {
  for (const [w, h] of [
    [1280, 720],
    [320, 180],
    [101, 100],
  ]) {
    for (const { width, height, pictureWidth, left } of bannerVideoPlans(w, h, 10)) {
      assert.ok(width >= 2 * height);
      assert.ok(pictureWidth <= w && height <= h);
      assert.ok(Math.abs(pictureWidth - (w * height) / h) <= 0.5);
      assert.ok(left > 0);
      assert.ok(Math.abs(left - (width - left - pictureWidth)) <= 1);
    }
  }
});

test("invalid dimensions, missing duration and long videos cannot be silently cropped", () => {
  assert.throws(() => bannerVideoPlans(720, 1280, 5), /landscape/);
  assert.throws(() => bannerVideoPlans(720, 720, 5), /landscape/);
  assert.throws(() => bannerVideoPlans(640, 100, 10.01), /10 seconds/);
  assert.throws(() => bannerVideoPlans(0, 0, 5), /read this video/);
  for (const duration of [0, NaN, Infinity]) {
    assert.throws(() => bannerVideoPlans(640, 100, duration), /read this video/);
  }
});

test("oversized files, unsupported formats and canceled imports never start decoding", async () => {
  const controller = new AbortController();
  const convert = (file: File) => videoToBannerGif(file, controller.signal, () => assert.fail());
  await assert.rejects(convert({ size: MAX_VIDEO_BYTES + 1 } as File), /20 MB/);
  await assert.rejects(convert(new File(["x"], "bad.mp4", { type: "text/plain" })), /MP4 or WebM/);
  await assert.rejects(convert(new File([], "empty.webm")), /read this video/);
  controller.abort();
  await assert.rejects(convert(new File(["x"], "banner.mp4")), { name: "AbortError" });
});

test("full clips enforce their own upload budget and require MP4 even with a custom cover", async () => {
  const controller = new AbortController();
  const prepare = (file: File) => prepareSponsorClip(file, controller.signal, false);
  await assert.rejects(prepare({ size: MAX_CLIP_BYTES + 1 } as File), /80 MB/);
  await assert.rejects(prepare(new File([], "empty.mp4")), /non-empty/);
  await assert.rejects(prepare(new File(["x"], "clip.webm", { type: "video/webm" })), /MP4/);
  controller.abort();
  await assert.rejects(prepare(new File(["x"], "ad.mp4")), { name: "AbortError" });
});
