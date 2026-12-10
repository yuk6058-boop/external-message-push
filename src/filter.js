// filter.js — 重要邮件判断（纯函数，不依赖 env，方便本地单测）
//
// 转发规则（默认）：推所有通知，只跳过两类——
//   1. 促销、营销、订阅简报、广告（MARKETING_RE / PROMO_SUBJECT_RE）
//   2. 中转站自己的副本（防循环，调用方用 isRelayCopy 判断）
// 也就是说，默认不再只限验证码 / Steam / 安全提醒那几种作者个人的类型，
// 任何非营销的通知都转。
//
// 想只推选定类型：把 FORWARD_MODE 改成 "selected"，
// 再到 SELECTED_REASONS 里填想要的类型，可填的值：
//   "verification-code"（验证码）、"steam"、"microsoft"、"google"、
//   "instagram"、"meta"、"tmgm"、"security"（安全提醒）、
//   "notification"（上面这些之外的其他通知）。
// 例如只推验证码和 Steam：
//   FORWARD_MODE = "selected"
//   SELECTED_REASONS = ["verification-code", "steam"]
export const FORWARD_MODE = "all"; // "all"：推所有通知；"selected"：只推选定类型
export const SELECTED_REASONS = ["verification-code", "steam"]; // 仅 selected 模式生效

// 验证码：4–8 位数字
export const CODE_RE = /\b\d{4,8}\b/;

// 验证码相关词（标题或正文命中其一）
export const VERIFY_KEYWORD_RE =
  /验证码|驗證碼|verification\s*code|verify\s*your|your\s*code|one[\s-]?time|OTP|passcode|安全码|动态码|安全代碼/i;

// 安全提醒类标题（发件域名没命中时，靠标题兜底）
const SECURITY_SUBJECT_RE =
  /安全提醒|安全警报|安全警告|异常登录|异地登录|登录提醒|登入提醒|验证|驗證|security\s*alert|sign[\s-]?in\s*alert|login\s*alert|suspicious|unusual\s*activity|new\s*sign[\s-]?in/i;

// 营销类（明确不转，只用于日志里写清楚跳过原因）
const MARKETING_RE =
  /促销|优惠|折扣|特价|限时|订阅|简报|newsletter|unsubscribe|退订|广告|推广|会员日|大促|满减/i;

// 中转站自己转发的邮件里带的标记（见 buildForwardBody 的落款），
// Outlook 里收到这种副本说明是 Gmail 那边已经转过的，不要再转回 QQ，避免循环。
const RELAY_MARKER_RE = /Cloudflare Worker 从 (Gmail|Outlook) 转发/;

export function extractCode(text) {
  const m = (text || "").match(CODE_RE);
  return m ? m[0] : "";
}

export function isVerificationCode(subject, text) {
  const hay = `${subject || ""}\n${text || ""}`;
  return CODE_RE.test(hay) && VERIFY_KEYWORD_RE.test(hay);
}

// 返回命中的服务名（"" 表示没命中）。
// 发件域名命中最可信；标题命中时要求同时带安全类关键词，
// 防止 "Steam 夏季特卖" 这类营销标题被误转。
export function isImportantService(from, subject, text) {
  const f = from || "";
  const s = subject || "";
  if (/steampowered\.com|steamcommunity\.com/i.test(f)) return "steam";
  if (/microsoft\.com/i.test(f)) return "microsoft";
  if (/google\.com/i.test(f)) return "google";
  if (/instagram\.com/i.test(f)) return "instagram";
  if (/meta\.com|facebookmail\.com/i.test(f)) return "meta";
  if (/tmgm\.com/i.test(f)) return "tmgm";
  if (/steam/i.test(s) && (SECURITY_SUBJECT_RE.test(s) || /guard|code/i.test(s))) return "steam";
  if (/microsoft|google|instagram|\bmeta\b|tmgm/i.test(s) && SECURITY_SUBJECT_RE.test(s)) return "security";
  if (SECURITY_SUBJECT_RE.test(s)) return "security";
  return "";
}

// 标题明显是营销（特卖/折扣/大促）时，即使发件域名命中重要服务也不转，
// 比如 Steam 发来的“夏季特卖”就不要推到 QQ 邮箱。
const PROMO_SUBJECT_RE = /特卖|大促|折扣|促销|限时优惠|夏季特卖|冬季特卖|春季特卖|秋季特卖|黑五|black\s*friday/i;

// 分类一封邮件：{ forward, reason, code, service }
// reason 取值：verification-code / steam / microsoft / google / instagram / meta / tmgm / security / notification / marketing / not-selected / relay-copy
export function classify({ from, subject, text }) {
  if (isVerificationCode(subject, text)) {
    return decide({ forward: true, reason: "verification-code", code: extractCode(`${subject}\n${text}`), service: "" });
  }
  const service = isImportantService(from, subject, text);
  if (service) {
    if (PROMO_SUBJECT_RE.test(subject || "")) {
      return { forward: false, reason: "marketing", code: "", service: "" };
    }
    return decide({ forward: true, reason: service, code: extractCode(`${subject}\n${text}`), service });
  }
  if (MARKETING_RE.test(`${subject || ""}\n${text || ""}`)) {
    return { forward: false, reason: "marketing", code: "", service: "" };
  }
  // 默认：推所有通知。不是验证码、不是上述服务、也不是营销的邮件也转，
  // 比如银行通知、学校通知、快递通知等，不再只限作者个人的那几种类型。
  return decide({ forward: true, reason: "notification", code: extractCode(`${subject}\n${text}`), service: "" });
}

// selected 模式：只放行 SELECTED_REASONS 里的类型，其他一律不推。
// all 模式下原样返回。
function decide(result) {
  if (FORWARD_MODE === "selected" && result.forward && !SELECTED_REASONS.includes(result.reason)) {
    return { forward: false, reason: "not-selected", code: "", service: "" };
  }
  return result;
}

// 是不是中转站自己的副本：发件人就是你自己的 Gmail，或正文带中转标记。
export function isRelayCopy(from, text, gmailAddress) {
  if (gmailAddress && from && from.toLowerCase().includes(gmailAddress.toLowerCase())) return true;
  if (RELAY_MARKER_RE.test(text || "")) return true;
  return false;
}

// Outlook 的 body 常常是 HTML，先剥标签再做关键词匹配。
export function htmlToText(html) {
  if (!html) return "";
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|p|div|tr|li|h\d)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const SERVICE_LABEL = {
  steam: "Steam",
  microsoft: "Microsoft",
  google: "Google",
  instagram: "Instagram",
  meta: "Meta",
  tmgm: "TMGM",
  security: "安全提醒",
};

// 验证码放标题最前面，手机锁屏一眼看到，不用点开。
export function buildForwardSubject({ source, subject, code, service }) {
  const s = subject || "(无主题)";
  if (code) return `[验证码 ${code}] ${s}`;
  if (service && SERVICE_LABEL[service]) return `[${SERVICE_LABEL[service]}] ${s}`;
  if (source === "outlook") return `[Outlook] ${s}`;
  return `[转发] ${s}`;
}

export function buildForwardBody({ source, from, subject, date, text, code }) {
  const head = code ? `验证码：${code}` : "重要邮件：见下方原文";
  const origin = source === "outlook" ? "Outlook" : "Gmail";
  return [
    head,
    "",
    `来源：${origin}`,
    `原发件人：${from || "(未知)"}`,
    `原主题：${subject || "(无主题)"}`,
    `原时间：${date || ""}`,
    "",
    "—— 原文摘要 ——",
    (text || "").slice(0, 2000),
    "",
    `（本邮件由你自己的 Cloudflare Worker 从 ${origin} 转发，仅作提醒，请勿直接回复此转发邮件。）`,
  ].join("\n");
}
