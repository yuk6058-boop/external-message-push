// index.js — 入口：HTTP 路由 + 定时轮询
//
// 每 5 分钟 Cron：
//   Gmail 未读 → 分类 → 重要邮件经 Gmail API 发到 QQ 邮箱（可选 Outlook 第二收件人）
//   Outlook 未读 → 同样流程（Graph API 只读，不标已读、不改邮箱）
//   KV 去重：seen:gmail:<id> / seen:outlook:<id>，7 天 TTL；只有发成功才记 seen。
//
// HTTP：
//   GET  /health          最近一次运行摘要
//   POST /push            {token, subject, text}，token 对上才发，
//                         不走收件箱，直接用 Worker 存的 Gmail 密钥发到 QQ 邮箱。
//
// 定时任务里绝不抛错：Cron 失败重试会重复发，宁可记日志也不重复发。

import {
  listUnread as listGmail,
  getFull as getGmailFull,
  getFrom as getGmailFrom,
  getSubject as getGmailSubject,
  getDate as getGmailDate,
  extractText as extractGmailText,
} from "./gmail.js";
import {
  listUnread as listOutlook,
  getFull as getOutlookFull,
  getFrom as getOutlookFrom,
  getSubject as getOutlookSubject,
  getDate as getOutlookDate,
  getTextBody as getOutlookText,
} from "./outlook.js";
import { classify, isRelayCopy, buildForwardSubject, buildForwardBody } from "./filter.js";
import { sendToDestinations, sendViaGmail } from "./mail.js";

const VERSION = "0.1.0";
const SEEN_TTL_SECONDS = 7 * 24 * 3600;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      const last = await env.RELAY_KV.get("run:last", { type: "json" }).catch(() => null);
      return Response.json({ ok: true, version: VERSION, last_run: last });
    }

    // 直推：POST /push {token, subject, text}，不用走 Gmail / Outlook 收件箱。
    if (url.pathname === "/push" && request.method === "POST") {
      try {
        const body = await request.json().catch(() => ({}));
        if (!env.PUSH_TOKEN || body.token !== env.PUSH_TOKEN) {
          return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
        }
        const subject = body.subject || "[消息] 直推";
        const text = body.text || "";
        if (!text) return Response.json({ ok: false, error: "empty text" }, { status: 400 });
        await sendViaGmail(
          env,
          env.QQ_TO,
          subject,
          `${text}\n\n（本消息由你自己的 Cloudflare Worker 直接推送，仅作提醒，请勿直接回复。）`
        );
        return Response.json({ ok: true });
      } catch (e) {
        return Response.json({ ok: false, error: e.message }, { status: 500 });
      }
    }

    return new Response(
      "gmail-outlook-to-qq-connector is running.\n" +
        "GET /health — 最近一次运行摘要\n" +
        "POST /push {token, subject, text} — 直推到 QQ 邮箱\n",
      { status: 200 }
    );
  },

  async scheduled(event, env, ctx) {
    const started = Date.now();
    const summary = {
      version: VERSION,
      at: new Date().toISOString(),
      gmail: { checked: 0, forwarded: 0, skipped: 0, errors: [] },
      outlook: { checked: 0, forwarded: 0, skipped: 0, errors: [] },
    };
    await processGmail(env, summary.gmail);
    if ((env.OUTLOOK_ENABLED || "true") === "true") {
      await processOutlook(env, summary.outlook);
    } else {
      summary.outlook.errors.push("outlook disabled (OUTLOOK_ENABLED is not true)");
    }
    summary.ms = Date.now() - started;
    await env.RELAY_KV.put("run:last", JSON.stringify(summary)).catch(() => {});
    return;
  },
};

async function processGmail(env, sum) {
  try {
    const messages = await listGmail(env);
    sum.checked = messages.length;
    for (const m of messages) {
      try {
        // 去重：已处理过的直接跳过，不重复发。
        if (await env.RELAY_KV.get(`seen:gmail:${m.id}`)) {
          sum.skipped++;
          continue;
        }
        const full = await getGmailFull(env, m.id);
        const from = getGmailFrom(full);
        const subject = getGmailSubject(full);
        const date = getGmailDate(full);
        const text = extractGmailText(full);
        // 中转站自己的副本不转，防循环。
        if (isRelayCopy(from, text, env.GMAIL_ADDRESS)) {
          sum.skipped++;
          continue;
        }
        const result = classify({ from, subject, text });
        if (!result.forward) {
          sum.skipped++;
          continue;
        }
        const fwdSubject = buildForwardSubject({
          source: "gmail",
          subject,
          code: result.code,
          service: result.service,
        });
        const fwdBody = buildForwardBody({ source: "gmail", from, subject, date, text, code: result.code });
        const sent = await sendToDestinations(env, fwdSubject, fwdBody);
        // QQ 主收件人失败不记 seen，下轮重试；Outlook 副本失败只记错误。
        if (!sent.qq.ok) {
          sum.errors.push(`gmail:${m.id}: qq send failed: ${sent.qq.error}`);
          continue;
        }
        if (sent.outlook && !sent.outlook.ok) {
          sum.errors.push(`gmail:${m.id}: outlook copy failed: ${sent.outlook.error}`);
        }
        await env.RELAY_KV.put(`seen:gmail:${m.id}`, "1", { expirationTtl: SEEN_TTL_SECONDS });
        sum.forwarded++;
      } catch (e) {
        sum.errors.push(`gmail:${m.id}: ${e.message}`);
      }
    }
  } catch (e) {
    sum.errors.push(`gmail run failed: ${e.message}`);
  }
}

async function processOutlook(env, sum) {
  try {
    const messages = await listOutlook(env);
    sum.checked = messages.length;
    for (const m of messages) {
      try {
        if (await env.RELAY_KV.get(`seen:outlook:${m.id}`)) {
          sum.skipped++;
          continue;
        }
        const full = await getOutlookFull(env, m.id);
        const from = getOutlookFrom(full);
        const subject = getOutlookSubject(full);
        const date = getOutlookDate(full);
        const text = getOutlookText(full) || full.bodyPreview || "";
        // 跳过 Gmail 中转站转过来的副本（发件人是你自己的 Gmail，或正文带中转标记），防重复。
        if (isRelayCopy(from, text, env.GMAIL_ADDRESS)) {
          sum.skipped++;
          continue;
        }
        const result = classify({ from, subject, text });
        if (!result.forward) {
          sum.skipped++;
          continue;
        }
        const fwdSubject = buildForwardSubject({
          source: "outlook",
          subject,
          code: result.code,
          service: result.service,
        });
        const fwdBody = buildForwardBody({ source: "outlook", from, subject, date, text, code: result.code });
        const sent = await sendToDestinations(env, fwdSubject, fwdBody);
        if (!sent.qq.ok) {
          sum.errors.push(`outlook:${m.id}: qq send failed: ${sent.qq.error}`);
          continue;
        }
        if (sent.outlook && !sent.outlook.ok) {
          sum.errors.push(`outlook:${m.id}: outlook copy failed: ${sent.outlook.error}`);
        }
        await env.RELAY_KV.put(`seen:outlook:${m.id}`, "1", { expirationTtl: SEEN_TTL_SECONDS });
        sum.forwarded++;
      } catch (e) {
        sum.errors.push(`outlook:${m.id}: ${e.message}`);
      }
    }
  } catch (e) {
    sum.errors.push(`outlook run failed: ${e.message}`);
  }
}
