import { ImageOff } from "lucide-react";
import { useState } from "react";
import { api } from "../services/api";
import type { ImageItem } from "../types";

export function Thumb({ item, px, fit = "contain", className = "" }: { item: ImageItem; px: number; fit?: "contain" | "cover"; className?: string }) {
  const [bad, setBad] = useState(false);
  const [ready, setReady] = useState(false);
  if (bad || item.error) {
    return (
      <div className={`flex flex-col items-center justify-center gap-1 text-ink-faint ${className}`} title={item.error ?? "This image cannot be decoded"}>
        <ImageOff size={22} aria-hidden="true" /><span className="text-[13px]">Can’t preview</span>
      </div>
    );
  }
  return (
    <img src={api.thumbUrl(item.path, px, item.mtime_ns)} alt={item.name} width={item.width ?? px} height={item.height ?? px} loading="lazy" decoding="async" draggable={false}
      onLoad={() => setReady(true)} onError={() => setBad(true)}
      style={{ opacity: ready ? 1 : 0, transition: "opacity 180ms cubic-bezier(0.25,1,0.5,1)" }}
      className={`${fit === "cover" ? "object-cover" : "object-contain"} ${className}`} />
  );
}
