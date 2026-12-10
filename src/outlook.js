// outlook.js — Microsoft Graph API 客户端（只读）
//
// 选 Graph 而不用 IMAP 的原因：
// ① 微软已废弃 Exchange Online 的 IMAP 基础认证（账密直连），个人 Outlook 必须走 OAuth；
// ② Graph 与 Gmail 是同一套 refresh token 模式，代码结构能复用；
// ③ 只读不改邮箱状态：不标已读、不移动、不删除，轮询失败也不会弄丢邮件。
//
// 认证：Azure 应用注册（公共客户端 + PKCE，无 client_secret），
// 委托权限 Mail.Read，refresh token 换 access token。
// 注意：Graph 换 token 时可能返回一个新的 refresh token（轮换），
// 换到新的就存进 KV（outlook:refresh），下次优先用 KV 里的，旧的 Secret 只是兜底。

import { htmlToText } from "./filter.js";

const TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const GRAPH_API = "https://graph.microsoft.com/v1.0";
const GRAPH_SCOPE = "https://graph.microsoft.com/Mail.Read offline_access";

export async function getAccessToken(env) {
  const cached = await env.RELAY_KV.get("outlook:access", { type: "json" }).catch(() => null);
  if (cached && cached.access_token && cached.expires_at > Date.now() + 60_000) {
    return cached.access_token;
  }
  // 优先用 KV 里轮换下来的新 refresh token，没有才用 Secret 里的原始值。
  const storedRefresh = await env.RELAY_KV.get("outlook:refresh").catch(() => null);
  const refreshToken = storedRefresh || env.OUTLOOK_REFRESH_TOKEN;
  const body = new URLSearchParams({
    client_id: env.OUTLOOK_CLIENT_ID,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
    scope: GRAPH_SCOPE,
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`outlook token refresh failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  await env.RELAY_KV.put(
    "outlook:access",
    JSON.stringify({ access_token: data.access_token, expires_at: Date.now() + (data.expires_in - 60) * 1000 }),
    { expirationTtl: 3600 }
  );
  if (data.refresh_token) {
    await env.RELAY_KV.put("outlook:refresh", data.refresh_token, { expirationTtl: 90 * 24 * 3600 });
  }
  return data.access_token;
}

export async function graphFetch(env, path, init = {}) {
  const token = await getAccessToken(env);
  const res = await fetch(`${GRAPH_API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`Graph API ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

// 只列未读（isRead eq false），按收到时间倒序，最多取 MAX_RESULTS 封。
export async function listUnread(env) {
  const maxResults = parseInt(env.MAX_RESULTS || "10", 10);
  const params = new URLSearchParams({
    $filter: "isRead eq false",
    $orderby: "receivedDateTime desc",
    $top: String(maxResults),
    $select: "id,subject,from,receivedDateTime,bodyPreview",
  });
  const data = await graphFetch(env, `/me/messages?${params.toString()}`);
  return data.value || [];
}

// 取全文：body 可能是 HTML，getTextBody 会剥标签。
export async function getFull(env, id) {
  const params = new URLSearchParams({ $select: "id,subject,from,receivedDateTime,body" });
  return graphFetch(env, `/me/messages/${id}?${params.toString()}`);
}

export function getFrom(msg) {
  const addr = msg?.from?.emailAddress || {};
  if (addr.name && addr.address) return `${addr.name} <${addr.address}>`;
  return addr.address || "";
}

export function getSubject(msg) {
  return msg?.subject || "(无主题)";
}

export function getDate(msg) {
  return msg?.receivedDateTime || "";
}

export function getTextBody(msg) {
  const body = msg?.body || {};
  if (!body.content) return msg?.bodyPreview || "";
  if (body.contentType === "text") return body.content;
  return htmlToText(body.content);
}
