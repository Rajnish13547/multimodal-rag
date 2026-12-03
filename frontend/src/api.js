const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

async function request(path, options) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, options);
  } catch {
    throw new Error("Can't reach the server. Is the backend running?");
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Request failed (${res.status})`);
  return body;
}

export const listFiles = () => request("/api/files").then((b) => b.files);

export function uploadFiles(files) {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  return request("/api/upload", { method: "POST", body: form }).then((b) => b.results);
}

export function chat(message, file) {
  const form = new FormData();
  form.append("message", message || "");
  if (file) form.append("file", file);
  return request("/api/chat", { method: "POST", body: form });
}
