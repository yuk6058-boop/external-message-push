// gmail.js — Gmail API 客户端（读 + 发）
//
// 认证：OAuth refresh token 换 access token，access token 缓存到 KV（1 小时有效），
// 避免每封邮件都换一次 token。
// 权限最小化：gmail.readonly + gmail.send，不要用 gmail.modify / 全量权限。

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

export async function getAccessToken(env) {
  // 先看 KV 里有没有未过期的 access token，有就直接用，省一次换 token。
  const cached = await env.RELAY_KV.get("gmail:access", { type: "json" }).catch(() => null);
  if (cached && cached.access_token && cached.expires_at > Date.now() + 60_000) {
    return cached.access_token;
  }
  const body = new URLSearchParams({
    client_id: env.GMAIL_CLIENT_ID,
    client_secret: env.GMAIL_CLIENT_SECRET,
    refresh_token: env.GMAIL_REFRESH_TOKEN,
    grant_type: "refresh_token",
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`gmail token refresh failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  // access token 1 小时过期，提前 60 秒视为过期，存 KV 备用。
  await env.RELAY_KV.put(
    "gmail:access",
    JSON.stringify({ access_token: data.access_token, expires_at: Date.now() + (data.expires_in - 60) * 1000 }),
    { expirationTtl: 3600 }
  );
  return data.access_token;
}

export async function gmailFetch(env, path, init = {}) {
  const token = await getAccessToken(env);
  const res = await fetch(`${GMAIL_API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Gmail API ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

// 只列未读 id，不拉正文；候选邮件再单独取全文，省 CPU、省 subrequest。
export async function listUnread(env) {
  const q = encodeURIComponent(env.GMAIL_QUERY || "is:unread newer_than:2d");
  const maxResults = parseInt(env.MAX_RESULTS || "10", 10);
  const list = await gmailFetch(env, `/messages?q=${q}&maxResults=${maxResults}`);
  return list.messages || [];
}

export async function getFull(env, id) {
  return gmailFetch(env, `/messages/${id}?format=full`);
}

export function getHeader(msg, name) {
  const headers = msg?.payload?.headers || [];
  const h = headers.find((x) => x.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : "";
}

export function getFrom(msg) {
  return getHeader(msg, "From");
}

export function getSubject(msg) {
  return getHeader(msg, "Subject") || "(无主题)";
}

export function getDate(msg) {
  return getHeader(msg, "Date") || "";
}

export function extractText(msg) {
  // 只取 text/plain，够提取验证码；不要拉附件。
  const parts = msg?.payload?.parts || [];
  const findText = (node) => {
    if (!node) return "";
    if (node.mimeType === "text/plain" && node.body?.data) return b64urlDecode(node.body.data);
    if (node.parts) {
      for (const p of node.parts) {
        const t = findText(p);
        if (t) return t;
      }
    }
    return "";
  };
  let text = findText(msg.payload);
  if (!text && msg.payload?.body?.data) text = b64urlDecode(msg.payload.body.data);
  return (msg.snippet ? msg.snippet + "\n" : "") + text;
}

function b64urlDecode(data) {
  if (!data) return "";
  const s = data.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "=".repeat((4 - (s.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
