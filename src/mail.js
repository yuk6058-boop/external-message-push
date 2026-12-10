// mail.js — 发信：编码 + 发送通道
//
// Workers 里没有 raw TCP，所以直连 SMTP 不可用。发信走两条 HTTPS 通道：
// ① Gmail API 自己发（默认）：发件人就是你自己的 Gmail，Gmail 服务器再经 SMTP
//    投递到 QQ 邮箱，QQ 对 Gmail 来信的接收最稳。
// ② Resend（备用）：SENDER_MODE=resend 时用，需要域名与 RESEND_API_KEY。
// QQ SMTP 授权码只在本地测试脚本 scripts/send-test-via-qq-smtp.mjs 里用，
// Worker 部署本身不需要它。

import { gmailFetch } from "./gmail.js";

export function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// 邮件头 Subject 不能直接放中文裸 UTF-8，QQ 邮箱会按 Latin-1 解码成乱码。
// 用 RFC 2047 encoded-word 编码：=?UTF-8?B?<base64>?=，纯 ASCII 主题不用编。
export function encodeSubject(subject) {
  if (/^[\x00-\x7F]*$/.test(subject)) return subject;
  const bytes = new TextEncoder().encode(subject);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `=?UTF-8?B?${btoa(bin)}?=`;
}

// 注意：第一个参数永远是 env。之前线上出过 bug：定时任务里调用时漏传 env，
// 导致 send 函数里 env 变成收件地址字符串，读 env.RELAY_KV 直接报错，
// 而 /push 因为传对了所以一直正常。以后改调用处务必保持这个签名。
export async function sendViaGmail(env, to, subject, bodyText) {
  const raw = [
    `From: ${env.GMAIL_ADDRESS}`,
    `To: ${to}`,
    `Subject: ${encodeSubject(subject)}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    bodyText,
  ].join("\r\n");
  return gmailFetch(env, "/messages/send", {
    method: "POST",
    body: JSON.stringify({ raw: b64urlEncode(raw) }),
  });
}

export async function sendViaResend(env, to, subject, bodyText) {
  // 备用通道：Resend 免费版 3,000 封/月、100 封/天。默认不走这条。
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `Mail Relay <relay@${env.RESEND_DOMAIN || "example.com"}>`,
      to: [to],
      subject,
      text: bodyText,
    }),
  });
  if (!res.ok) throw new Error(`Resend failed: ${res.status} ${await res.text()}`);
  return res.json();
}

async function trySend(fn) {
  try {
    await fn();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// 发给所有收件人：QQ_TO 是主收件人，OUTLOOK_TO 是可选的第二收件人。
// 各收件人独立 try/catch：QQ 失败不记 seen（下轮重试），
// Outlook 副本失败只记错误，不影响 QQ 发送与 seen 标记。
export async function sendToDestinations(env, subject, bodyText) {
  const mode = env.SENDER_MODE || "gmail";
  const sendOne = (to) =>
    mode === "resend"
      ? sendViaResend(env, to, subject, bodyText)
      : sendViaGmail(env, to, subject, bodyText);
  const results = { qq: await trySend(() => sendOne(env.QQ_TO)) };
  if (env.OUTLOOK_TO) {
    results.outlook = await trySend(() => sendOne(env.OUTLOOK_TO));
  }
  return results;
}
