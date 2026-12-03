// Mirrors backend/app/config.py LIMITS. The backend re-checks everything.
const MB = 1024 * 1024;

export const MAX_FILES_PER_TYPE = 20;

export const LIMITS = {
  text: { exts: [".txt"], maxBytes: 1 * MB, label: "Text (.txt, 1 MB)" },
  pdf: { exts: [".pdf"], maxBytes: 10 * MB, maxPages: 50, label: "PDF (.pdf, 10 MB, 50 pages)" },
  image: { exts: [".png", ".jpg", ".jpeg", ".webp"], maxBytes: 5 * MB, label: "Image (PNG/JPG/WEBP, 5 MB)" },
  audio: { exts: [".mp3", ".wav"], maxBytes: 10 * MB, maxSeconds: 60, label: "Audio (MP3/WAV, 10 MB, 60 s)" },
  video: { exts: [".mp4"], maxBytes: 20 * MB, maxSeconds: 30, label: "Video (MP4, 20 MB, 30 s)" },
};

export const ACCEPT = Object.values(LIMITS).flatMap((l) => l.exts).join(",");

const extOf = (name) => {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
};

export function kindOf(name) {
  const ext = extOf(name);
  return Object.keys(LIMITS).find((k) => LIMITS[k].exts.includes(ext)) || null;
}

function mediaDuration(file, kind) {
  return new Promise((resolve) => {
    const el = document.createElement(kind === "video" ? "video" : "audio");
    const url = URL.createObjectURL(file);
    const done = (v) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    el.preload = "metadata";
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null);
    el.onerror = () => done(null);
    el.src = url;
  });
}

// Rough page count: counts "/Type /Page" objects. The backend does an exact count.
async function pdfPageCount(file) {
  const text = new TextDecoder("latin1").decode(await file.arrayBuffer());
  const m = text.match(/\/Type\s*\/Page(?![s\w])/g);
  return m ? m.length : null;
}

// Returns an error message, or null when the file is within limits.
export async function checkFile(file, counts = null) {
  const kind = kindOf(file.name);
  if (!kind) {
    return `"${file.name}": unsupported type. Allowed: ${Object.values(LIMITS).map((l) => l.label).join(", ")}.`;
  }
  const lim = LIMITS[kind];
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > lim.maxBytes) {
    return `"${file.name}" is ${(file.size / MB).toFixed(2)} MB; the limit for ${kind} files is ${lim.maxBytes / MB} MB.`;
  }
  if (counts && (counts[kind] || 0) >= MAX_FILES_PER_TYPE) {
    return `"${file.name}": you already have ${MAX_FILES_PER_TYPE} ${kind} files (the limit per type).`;
  }
  if (lim.maxSeconds) {
    const d = await mediaDuration(file, kind);
    if (d !== null && d > lim.maxSeconds) {
      return `"${file.name}" is ${Math.round(d)} s long; the limit for ${kind} is ${lim.maxSeconds} s.`;
    }
  }
  if (lim.maxPages) {
    const pages = await pdfPageCount(file);
    if (pages !== null && pages > lim.maxPages) {
      return `"${file.name}" has about ${pages} pages; the limit is ${lim.maxPages} pages.`;
    }
  }
  return null;
}
