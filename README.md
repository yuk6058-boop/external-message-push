# gmail-outlook-to-qq-connector

把 **Gmail / Outlook 的重要邮件自动转发到 QQ 邮箱**，跑在 Cloudflare Workers 免费版上。

**不用服务器，不用常开电脑，不用开梯子收邮件。** 部署一次，Worker 每 5 分钟自己轮询，重要邮件到了就推到 QQ 邮箱，手机 QQ 邮箱 App 直接弹通知。

> 懒得用 git？直接去 [Releases](https://github.com/yuk6058-boop/gmail-outlook-to-qq-connector/releases) 下压缩包，解开丢给你的 AI Agent 就能配。

## 为什么做这个

在国内用 Gmail / Outlook 最难受的一点：验证码、安全提醒、Steam 通知来了，手机不开梯子就收不到。QQ 邮箱是国内推送，能收到，但 Gmail 原生转发到 QQ 邮箱会报“邮件转发地址无效”（实测 QQ 和 Outlook 都加不上），全量转发还吵。

这个连接器只做一件事：**默认推所有通知，只跳过营销和中转站自己的副本。**

| 转发 ✅ | 跳过 ❌ |
|---|---|
| 所有通知：验证码、Steam、银行、学校、快递等 | 促销、营销、订阅简报、广告 |
| Microsoft / Google / Instagram / Meta / TMGM 安全提醒 | 普通 newsletters |
| 异常登录、异地登录等安全类标题 | 中转站自己的副本（防循环） |

> 想只推选定类型？改 `src/filter.js` 顶部的两行，重新部署就行：
> ```js
> export const FORWARD_MODE = "selected";
> export const SELECTED_REASONS = ["verification-code", "steam"]; // 只推验证码和 Steam
> ```
> 可填的类型：`verification-code`（验证码）、`steam`、`microsoft`、`google`、`instagram`、`meta`、`tmgm`、`security`（安全提醒）、`notification`（除此之外的其他通知）。原来默认只推验证码 / Steam 等几种类型，那是作者个人的要求，公开版已改成默认推所有通知。

## 功能

- **Gmail 轮询**：Gmail API，OAuth refresh token 换 access token（KV 缓存 1 小时），每 5 分钟查未读。
- **Outlook 轮询**：Microsoft Graph API（委托权限 Mail.Read），同样 refresh token 模式，只读不改邮箱状态（不标已读、不移动、不删除）。
- **智能筛选**：见上表。验证码放标题最前面（`[验证码 123456] 原主题`），锁屏一眼看到。
- **发到 QQ 邮箱**：默认走 Gmail API 自己发（发件人就是你的 Gmail，QQ 接收最稳）；备用 Resend。Workers 里没有 raw TCP，直连 SMTP 不可用，见下方说明。
- **KV 去重**：`seen:gmail:<id>` / `seen:outlook:<id>`，7 天 TTL；只有发成功才记 seen，失败下轮重试。
- **/push 直推**：`POST /push {token, subject, text}`，token 对上才发，不走收件箱，直接推到 QQ 邮箱，适合其他程序调用。
- **/health 健康检查**：`GET /health`，返回最近一次运行摘要（查了几封、转了几封、跳过几封、报错）。
- **可选第二收件人**：`OUTLOOK_TO`，Gmail / Outlook 的转发都抄一份到你的 Outlook 邮箱。

## 费用：0 元/月

| 项目 | 免费额度 | 本项目用量 |
|---|---|---|
| Cloudflare Workers | 100,000 请求/天，10 ms CPU/次 | Cron 288 次/天，每次 1–3 ms |
| Cloudflare KV | 100,000 读/天，1,000 写/天 | 每天 < 100 读、< 310 写 |
| Gmail API | Google 免费配额内 | 每天约 300–3,000 次调用 |
| Microsoft Graph | 免费 | 每天约 300 次调用 |
| **合计** | | **0 元** |

超了是直接报错，不是悄悄扣费。不要主动升级 Paid。

## 架构

```
Gmail API ──┐
            ├─→ Cloudflare Worker (Cron */5) ── Gmail API 发信 ──→ QQ 邮箱 App
Outlook ────┘   (Graph API)          │  KV 去重 (7 天 TTL)
                                     └─→ 可选：Outlook 第二收件人
                                     └─→ POST /push 直推
```

## 部署步骤

> 懒得一步步配？把这个仓库（或压缩包）直接丢给你的 AI Agent，它会按 `AGENTS.md` 一步步帮你配好；缺凭证它会停下来问你要，不要自己编。

### 前置

- 一个 Cloudflare 账号（免费注册，不用绑卡）。
- 一台能跑 `node` / `npx` 的电脑（只部署时用一次，部署完电脑可以关）。
- 常用 Gmail、Outlook、QQ 邮箱能正常登录。
- 部署时需要开梯子访问 Google Cloud Console / Azure 门户，部署完手机不用开梯子。

### 1. 装 wrangler，建 KV

```bash
npm install -g wrangler
npx wrangler login

# 建 KV（去重用），把返回的 id 填进 wrangler.toml 的 [[kv_namespaces]] id 字段
npx wrangler kv namespace create RELAY_KV

# 装依赖（只需要 nodemailer，本地 SMTP 测试脚本用）
npm install
```

### 2. Google Cloud 侧：Gmail 授权（最容易出错的一步，慢慢来）

1. 打开 [Google Cloud Console](https://console.cloud.google.com/)，新建一个 Project（名字随意，例如 `gmail-outlook-to-qq`）。
2. APIs & Services → Library → 搜 `Gmail API` → Enable。
3. APIs & Services → OAuth consent screen：
   - User Type 选 External。
   - 填 App name、User support email、Developer contact。
   - Scopes 加两项：`.../auth/gmail.readonly`、`.../auth/gmail.send`。
   - **关键：Audience → Publish app → 点到 In production。** 不做这步，refresh token 7 天过期（第 8 天报 `invalid_grant`，转发全断）。
   - 如果看到 Personal mode 选项且只给自己用，也可以选 Personal mode，同样没有 7 天限制。
4. APIs & Services → Credentials → Create Credentials → OAuth client ID → Application type 选 **Desktop app** → Create，记下 Client ID / Client Secret。
5. 把这两个值填进 `scripts/get-gmail-refresh-token.mjs` 顶部的 `CLIENT_ID` / `CLIENT_SECRET`，本地跑一次：
   ```bash
   npm run token:gmail
   ```
   按提示打开授权链接登录你的 Gmail，复制 code 粘贴回来，拿到 `refresh_token`。

### 3. Azure 侧：Outlook 授权（只用 Gmail 可以跳过这步，把 `OUTLOOK_ENABLED` 改成 `false`）

1. 打开 [Azure 门户应用注册](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade)，新注册：
   - 账户类型选 **“任何组织目录中的账户和个人 Microsoft 账户”**（个人 Outlook 邮箱必须选这个，只选“仅限此组织”会登不上个人账号）。
   - API 权限 → 添加 **Microsoft Graph 委托权限 `Mail.Read`**。
   - 身份验证 → 勾选 **“允许公共客户端流”**，重定向 URI 加 `http://localhost`。
   - 记下应用（客户端）ID。
2. 把客户端 ID 填进 `scripts/get-outlook-refresh-token.mjs` 顶部的 `CLIENT_ID`，本地跑一次：
   ```bash
   npm run token:outlook
   ```
   按提示打开授权链接（PKCE 流程，不需要 client_secret）登录你的 Outlook 账号，复制 code 粘贴回来，拿到 `refresh_token`。

### 4. 放 Secrets（不要写进任何文件，一行行粘贴）

```bash
npx wrangler secret put GMAIL_CLIENT_ID
npx wrangler secret put GMAIL_CLIENT_SECRET
npx wrangler secret put GMAIL_REFRESH_TOKEN
npx wrangler secret put GMAIL_ADDRESS        # 你的 Gmail 地址
npx wrangler secret put QQ_TO                # 你的 QQ 邮箱（主收件人）
npx wrangler secret put OUTLOOK_CLIENT_ID    # 只用 Gmail 可跳过
npx wrangler secret put OUTLOOK_REFRESH_TOKEN
npx wrangler secret put PUSH_TOKEN           # /push 的口令，自己编一串随机字符
# 可选：
npx wrangler secret put OUTLOOK_TO           # 第二收件人（你的 Outlook 邮箱）
# 只有 SENDER_MODE=resend 时才需要：
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put RESEND_DOMAIN
```

| 名称 | 哪里来 | 敏感？ |
|---|---|---|
| `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` | Google Cloud → Credentials → OAuth 客户端 | 是 |
| `GMAIL_REFRESH_TOKEN` | `npm run token:gmail` 跑一次得到 | 是，最重要，泄露 = 别人能读你的 Gmail |
| `GMAIL_ADDRESS` | 你的 Gmail | 一般 |
| `QQ_TO` | 你的 QQ 邮箱 | 一般 |
| `OUTLOOK_CLIENT_ID` | Azure 应用注册 | 否 |
| `OUTLOOK_REFRESH_TOKEN` | `npm run token:outlook` 跑一次得到 | 是 |
| `PUSH_TOKEN` | 自己编一串随机字符 | 是 |
| `OUTLOOK_TO` | 你的 Outlook 邮箱（可选） | 一般 |

### 5. 部署

```bash
npx wrangler deploy
```

### 6. 验证

- 访问 `https://gmail-outlook-to-qq-connector.<你的子域名>.workers.dev/health`，应返回 `{"ok":true,"last_run":...}`。
- Dashboard → Workers & Pages → 本项目 → Triggers，确认 Cron 是 `*/5 * * * *`。
- 看实时日志：`npx wrangler tail`。

## 测试方法

### 测试 1：端到端（Gmail）

1. 给 Gmail 发一封测试邮件，主题 `Test verification code 123456`，正文 `Your verification code is 123456`。
2. 等 5 分钟（一个 Cron 周期），QQ 邮箱应收到标题为 `[验证码 123456] Test verification code 123456` 的转发。
3. 再等 5 分钟，确认没有重复收到第二封（去重生效）。
4. 发一封普通通知邮件（主题 `Hello`，正文无数字、无验证码词），等 5 分钟，QQ 邮箱应收到标题为 `[转发] Hello` 的转发（默认推所有通知）。再发一封促销邮件（主题含“限时优惠”或“订阅简报”），等 5 分钟，确认 QQ 邮箱**没有**收到（营销跳过生效）。

### 测试 2：端到端（Outlook）

给 Outlook 发一封带验证码或安全提醒的测试邮件，等 5 分钟，QQ 邮箱应收到 `[验证码 ...]` 或 `[Outlook]` 开头的转发。

### 测试 3：/push 直推

```bash
curl -X POST https://gmail-outlook-to-qq-connector.<你的子域名>.workers.dev/push \
  -H "Content-Type: application/json" \
  -d '{"token":"<你的PUSH_TOKEN>","subject":"[测试] 直推","text":"直推测试"}'
```

应返回 `{"ok":true}`，QQ 邮箱收到直推邮件。token 写错返回 401。

### 测试 4：QQ SMTP 授权码（可选，只验证 QQ 邮箱本身）

```bash
QQ_ADDRESS=你的QQ邮箱 QQ_SMTP_CODE=你的16位授权码 npm run test:smtp
```

授权码获取：QQ 邮箱网页版 → 设置 → 账户 → POP3/IMAP/SMTP 服务 → 生成授权码（需要先绑定密保手机）。**Worker 部署本身不需要这个授权码**，这个脚本只是帮你验证 QQ 邮箱收发没问题。

## 常见问题

| 现象 | 原因 / 办法 |
|---|---|
| `invalid_grant` / token refresh failed 400 | refresh token 过期或被撤销。Gmail：检查 OAuth 同意屏幕是否 Publish 到 Production，重新跑 `npm run token:gmail` 换 token。Outlook：重新跑 `npm run token:outlook`。 |
| `Gmail API not enabled` 403 | 回 Google Cloud Console 确认 Gmail API 已 Enable。 |
| Graph 401 / 403 | Azure 应用注册：确认账户类型含个人账户、权限里有 Mail.Read、勾了公共客户端流，重新跑 `npm run token:outlook`。 |
| QQ 邮箱没收到 | 先看垃圾箱 / 广告邮件，Gmail 发来的有时会被 QQ 判推广；把发件 Gmail 加到 QQ 通讯录 / 白名单；确认 QQ 邮箱 App 新邮件提醒已开。 |
| 收到了重复的转发 | 检查 `run:last` 的 errors；正常情况下只有发成功才记 seen，不会重复。重复一般是因为 KV 写入失败，看 `wrangler tail`。 |
| 某类验证码没转过来 | 过滤是启发式（正则 + 关键词），极个别格式特殊的会漏。改 `src/filter.js` 的关键词，加一条自己的规则，重新部署。 |
| 延迟 5 分钟 | 正常。Cron 最小 1 分钟，本项目用 5 分钟，验证码平均延迟 2–3 分钟。急用的验证码先走 Gmail 原生转发（秒级）。 |

## 为什么发信不走 QQ SMTP

Workers 里没有 raw TCP socket，直连 `smtp.qq.com` 不可用。所以 Worker 内发信走 HTTPS 通道：

- **默认 Gmail API**：Worker 调 Gmail API 发信，发件人是你的 Gmail，Gmail 服务器再经 SMTP 投递到 QQ 邮箱。QQ 对 Gmail 来信接收最稳，不容易进垃圾箱。
- **备用 Resend**：需要一个已验证的发信域名，`SENDER_MODE=resend` 时用。
- **QQ SMTP 授权码**只在本地测试脚本里用，验证 QQ 邮箱本身没问题，不参与 Worker 部署。

## 为什么 Outlook 不用 IMAP

微软已废弃 Exchange Online 的 IMAP 基础认证（账密直连），个人 Outlook 必须走 OAuth。Graph API 与 Gmail 是同一套 refresh token 模式，代码能复用，而且只读不改邮箱状态，更安全。

## 隐私与限制

- Worker 会短暂看到验证码内容（内存里，不存盘，只存 message id 到 KV）。Cloudflare、Google、微软、腾讯在链路上都能看到。比公开的第三方推送平台私密，但不是端到端加密。验证码本身一次性、短时有效，风险可控；不要用这条链路转身份证、银行卡、密码重置链接以外的敏感全文。
- **不要把 Secrets 写进 git / 发给别人。** `refresh_token` 泄露 = 别人能读你的邮箱。只用 `wrangler secret put`。
- 不是实时的，平均延迟 2–3 分钟，最长 5 分钟。
- 验证码识别是启发式的，可能漏掉极个别格式特殊的（比如图片验证码）。正文摘要会带上原文，漏判时 QQ 邮箱里仍能看到原文，不会丢码，只是标题不会带码。

## 目录结构

```
gmail-outlook-to-qq-connector/
├── LICENSE                              MIT
├── README.md                            本文件
├── AGENTS.md                            给 AI Agent 的部署说明：丢给 agent 就能配
├── package.json                         wrangler + nodemailer（仅本地测试用）
├── wrangler.toml                        Worker 配置模板（KV id、变量留占位符）
├── .gitignore
├── src/
│   ├── index.js                         入口：/health、/push、Cron 调度
│   ├── gmail.js                         Gmail API：换 token、列未读、取全文
│   ├── outlook.js                       Graph API：换 token、列未读、取全文
│   ├── filter.js                        筛选规则：默认推所有通知，营销跳过；可改只推选定类型
│   └── mail.js                          发信：RFC 2047 标题编码、Gmail/Resend 通道
└── scripts/
    ├── get-gmail-refresh-token.mjs      本地跑一次，换 Gmail refresh token
    ├── get-outlook-refresh-token.mjs    本地跑一次，换 Outlook refresh token（PKCE）
    └── send-test-via-qq-smtp.mjs        本地测试 QQ SMTP 授权码是否可用
```

## 致谢 / 来源

本项目由个人已跑通的 Cloudflare Worker（gmail-to-qq-relay）整理成通用开源版：去掉个人定制规则，加上 Outlook Graph 轮询、第二收件人、更完整的筛选。部署中踩过的坑（标题中文乱码、定时任务漏传 `env` 参数、refresh token 7 天过期）都已在代码和文档里处理掉。

官方文档：

- Cloudflare Workers 限额 — https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare KV 定价 — https://developers.cloudflare.com/kv/platform/pricing/
- Gmail API OAuth — https://developers.google.com/workspace/gmail/api/auth/web-server
- Microsoft Graph 邮件 API — https://learn.microsoft.com/graph/api/resources/message
- Microsoft 标识平台 PKCE — https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow

## License

MIT，见 LICENSE。
