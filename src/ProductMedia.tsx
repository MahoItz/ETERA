import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import type { Photo } from "../lib/model";
import { isVideoMedia, MAX_VIDEO_BYTES } from "../lib/product-media";
import { CatalogImage } from "./CatalogImage";
import { imageUrl } from "./EditorUI";
import "./product-media.css";

export function ProductVideo({ photo, title }: { photo: Photo; title: string }) {
  return <VideoPlayer key={photo.url} src={imageUrl(photo.url)} title={title} />;
}

function VideoPlayer({ src, title }: { src: string; title: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = video.current;
    return () => { element?.pause(); };
  }, []);
  if (failed) return <div className="product-video-error" role="status">
    <Play size={28} aria-hidden="true" />
    <span>Не удалось воспроизвести видео. Попробуйте открыть карточку в другом браузере или повторить позже.</span>
  </div>;
  // Uploaded product clips do not include a supplied caption file.
  // eslint-disable-next-line jsx-a11y/media-has-caption
  return <video ref={video} className="product-video" src={src} controls playsInline preload="metadata"
    aria-label={`Видео: ${title}`} onError={() => setFailed(true)}>
    Ваш браузер не поддерживает видео.
  </video>;
}

export function MediaThumbnail({ photo }: { photo: Photo }) {
  return isVideoMedia(photo) ? <span className="product-video-thumbnail" aria-hidden="true"><Play size={21} /><span>Видео</span></span>
    : <CatalogImage src={imageUrl(photo.url)} alt="" preview sizes="80px" loading="lazy" draggable={false} />;
}

export async function prepareVideo(file: File): Promise<Blob> {
  if (!file.type && /\.(mp4|webm)$/i.test(file.name)) file = new File([file], file.name, { type: /\.mp4$/i.test(file.name) ? "video/mp4" : "video/webm" });
  if (!["video/mp4", "video/webm"].includes(file.type)) throw new Error("Поддерживаются видео MP4 и WebM.");
  if (!file.size || file.size > MAX_VIDEO_BYTES) throw new Error("Видео должно быть не больше 50 МБ и не быть пустым.");
  const video = document.createElement("video");
  if (!video.canPlayType(file.type)) throw new Error("Этот браузер не поддерживает формат видео. Используйте MP4 с кодеком H.264.");
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => finish(new Error("Не удалось прочитать видео. Попробуйте MP4 с кодеком H.264.")), 15000);
      const finish = (error?: Error) => {
        clearTimeout(timeout);
        video.onloadedmetadata = null;
        video.onerror = null;
        if (error) reject(error); else resolve();
      };
      video.preload = "metadata";
      // Some valid WebM clips do not declare a finite duration in their metadata.
      video.onloadedmetadata = () => finish(video.duration > 0 && video.videoWidth > 0 ? undefined : new Error("Не удалось прочитать видео."));
      video.onerror = () => finish(new Error("Видео повреждено или его кодек не поддерживается. Используйте MP4 с кодеком H.264."));
      video.src = url;
    });
    return file;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
