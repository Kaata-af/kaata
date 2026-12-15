import type { FrameRequest, FrameResult } from "./sponsor-video.worker";

export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_SECONDS = 10;
export const MAX_CLIP_BYTES = 80 * 1024 * 1024;
export const MAX_CLIP_SECONDS = 180;
const MAX_FRAME_PIXELS = 12_000_000;
const DECODE_ERROR = "Couldn’t read this video. Try an H.264 MP4 supported by your browser.";
const ENCODE_ERROR = "Couldn’t prepare the animation. Try a shorter clip or a GIF.";

// Keep the entire clip, reducing the resolution and frame rate only if a
// higher-quality pass exceeds the GIF upload budget.
const profiles = [
  { width: 640, fps: 12, colors: 256 },
  { width: 480, fps: 10, colors: 128 },
  { width: 360, fps: 8, colors: 96 },
  { width: 240, fps: 6, colors: 64 },
];
// Reserve part of the progress bar for each possible size retry.
const progressStops = [0, 70, 85, 95, 99];

export function bannerVideoPlans(width: number, height: number, seconds: number) {
  if (!width || !height || !Number.isFinite(seconds) || seconds <= 0) throw new Error(DECODE_ERROR);
  if (seconds > MAX_VIDEO_SECONDS) throw new Error("Choose a video up to 10 seconds long.");
  if (width <= height) throw new Error("Choose a landscape video that’s wider than it is tall.");

  // Preserve all of a landscape clip, including text near the edges. Pad
  // narrower clips to the banner's minimum 2:1 aspect, without upscaling.
  const canvasWidth = Math.max(width, 2 * height);
  const ratio = canvasWidth / height;
  return profiles.map((profile) => {
    const count = Math.max(2, Math.ceil(seconds * profile.fps));
    const budget = MAX_FRAME_PIXELS / count;
    const w = Math.min(canvasWidth, profile.width, Math.floor(Math.sqrt(budget * ratio)));
    const h = Math.max(
      1,
      Math.min(Math.round(w / ratio), Math.floor(w / 2), Math.floor(budget / w)),
    );
    // GIF delays are in centiseconds. Round boundaries instead of each
    // interval so a 10 second clip stays 10 seconds even at 12 fps.
    const ticks = Math.max(count * 5, Math.round(seconds * 100));
    const frames = Array.from({ length: count }, (_, i) => ({
      time: (i * seconds) / count,
      delay: 10 * (Math.round(((i + 1) * ticks) / count) - Math.round((i * ticks) / count)),
    }));
    const pictureWidth = width < canvasWidth ? Math.round((width * h) / height) : w;
    const left = Math.floor((w - pictureWidth) / 2);
    return { width: w, height: h, pictureWidth, left, colors: profile.colors, frames };
  });
}

// Install listeners before triggering a seek or posting a frame. Only one
// frame is outstanding, so cancellation never leaves a backlog of bitmaps.
function waitFor(
  target: HTMLVideoElement | Worker,
  event: "loadedmetadata" | "seeked" | "message",
  signal: AbortSignal,
  start: () => void,
) {
  return new Promise<Event>((resolve, reject) => {
    signal.throwIfAborted();
    const cleanup = () => {
      clearTimeout(timeout);
      target.removeEventListener(event, ready);
      target.removeEventListener("error", fail);
      signal.removeEventListener("abort", fail);
    };
    const ready = (value: Event) => {
      cleanup();
      resolve(value);
    };
    const fail = () => {
      cleanup();
      reject(
        signal.aborted
          ? signal.reason
          : new Error(event === "message" ? ENCODE_ERROR : DECODE_ERROR),
      );
    };
    const timeout = setTimeout(fail, 12_000);
    target.addEventListener(event, ready);
    target.addEventListener("error", fail);
    signal.addEventListener("abort", fail);
    try {
      start();
    } catch {
      fail();
    }
  });
}

async function readLocalVideo<T>(
  file: File,
  signal: AbortSignal,
  read: (video: HTMLVideoElement) => Promise<T>,
): Promise<T> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const url = URL.createObjectURL(file);
  try {
    await waitFor(video, "loadedmetadata", signal, () => {
      video.src = url;
    });
    // Some WebM recorders omit duration metadata. Seeking past the end lets
    // the browser resolve the true duration before enforcing the limit.
    if (video.duration === Infinity) {
      await waitFor(video, "seeked", signal, () => {
        video.currentTime = Number.MAX_SAFE_INTEGER;
      });
    }
    return await read(video);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

// The full video retains its original aspect and sound. Make a separate,
// wide Home banner with the whole frame visible over a soft backdrop.
export async function prepareSponsorClip(file: File, signal: AbortSignal, makeCover: boolean) {
  signal.throwIfAborted();
  if (!file.size || file.size > MAX_CLIP_BYTES)
    throw new Error("Choose a non-empty MP4 up to 80 MB.");
  if (!(file.type ? file.type === "video/mp4" : /\.mp4$/i.test(file.name))) {
    throw new Error("Choose an H.264 MP4 video.");
  }
  return readLocalVideo(file, signal, async (video) => {
    const { videoWidth: w, videoHeight: h, duration } = video;
    if (!w || !h || duration <= 0 || !Number.isFinite(duration)) throw new Error(DECODE_ERROR);
    if (duration > MAX_CLIP_SECONDS) throw new Error("Choose a video up to 3 minutes long.");
    if (!makeCover) return;
    await waitFor(video, "seeked", signal, () => {
      video.currentTime = Math.min(1, duration / 5);
    });
    const canvas = document.createElement("canvas");
    const width = (canvas.width = 1080);
    const height = (canvas.height = 420);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Couldn’t create a cover. Choose a cover image first.");
    const draw = (scale: number) =>
      ctx.drawImage(video, (width - w * scale) / 2, (height - h * scale) / 2, w * scale, h * scale);
    ctx.filter = "blur(24px)";
    draw(Math.max(width / w, height / h) * 1.2);
    ctx.filter = "none";
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(0, 0, width, height);
    draw(Math.min(width / w, height / h));
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9),
    );
    signal.throwIfAborted();
    if (!blob) throw new Error("Couldn’t create a cover. Choose a cover image first.");
    return new File([blob], "cover.jpg", { type: "image/jpeg" });
  });
}

/** Decode a local clip to a silent looping banner. Only the resulting GIF is uploaded. */
export async function videoToBannerGif(
  file: File,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<File> {
  signal.throwIfAborted();
  if (!file.size) throw new Error(DECODE_ERROR);
  if (file.size > MAX_VIDEO_BYTES) throw new Error("Choose a video up to 20 MB.");
  if (!(file.type ? /^video\/(mp4|webm)$/i.test(file.type) : /\.(mp4|webm)$/i.test(file.name))) {
    throw new Error("Choose an MP4 or WebM video.");
  }
  progress(0);
  return readLocalVideo(file, signal, async (video) => {
    const plans = bannerVideoPlans(video.videoWidth, video.videoHeight, video.duration);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    if (!context) throw new Error(ENCODE_ERROR);
    const worker = new Worker(new URL("./sponsor-video.worker.ts", import.meta.url), {
      type: "module",
    });
    try {
      for (const [pass, plan] of plans.entries()) {
        const { width, height, pictureWidth, left, colors, frames } = plan;
        canvas.width = width;
        canvas.height = height;
        context.imageSmoothingQuality = "high";
        context.fillStyle = "#171717";
        for (const [i, { time, delay }] of frames.entries()) {
          await waitFor(video, "seeked", signal, () => {
            video.currentTime = time;
          });
          context.fillRect(0, 0, width, height);
          context.drawImage(video, left, 0, pictureWidth, height);
          const pixels = context.getImageData(0, 0, width, height).data;
          const frame: FrameRequest = {
            pixels,
            width,
            height,
            colors,
            delay,
            last: i === frames.length - 1,
          };
          const reply = await waitFor(worker, "message", signal, () =>
            worker.postMessage(frame, [pixels.buffer]),
          );
          const result = (reply as MessageEvent<FrameResult>).data;
          if (result === "too-large") break;
          if (result !== "next") {
            progress(100);
            return new File([result], file.name.replace(/\.[^.]*$/, "") + ".gif", {
              type: "image/gif",
            });
          }
          const from = progressStops[pass];
          progress(Math.floor(from + (progressStops[pass + 1] - from) * ((i + 1) / frames.length)));
        }
      }
      throw new Error(ENCODE_ERROR);
    } finally {
      worker.terminate();
    }
  });
}
