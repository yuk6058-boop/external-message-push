# 给 WorkBuddy 的任务书：把 gmail-outlook-to-qq-connector 跑起来

> 你是本地的执行者，负责在这个 Windows 电脑上把项目跑起来、测试、部署。
> 规划和代码已经由 Muse（娅娅）在云端写好了，就在下面这个目录里，你不用重新设计，只按步骤执行、验证、汇报。
> **全程不需要老大参与中间步骤**，做完再一次性汇报结果。缺什么凭证就先记下来，最后一起问老大要，不要每步都问。

## 0. 项目位置与目标

- 项目目录：`%USERPROFILE%\workspace\connector\gmail-outlook-to-qq-connector`
  （如果这个路径不存在，先停下来汇报：项目目录没同步过来，不要自己凭空建一个。）
- 最终交付标准（全部满足才算做完）：
  1. `npm install` 成功，`node --check` 全部源码文件通过。
  2. Worker 已部署到 Cloudflare，拿到可访问的 `https://<名字>.<子域名>.workers.dev` 地址。
  3. `GET /health` 返回 `{"ok": true, ...}`。
  4. `POST /push` 测试返回 `{"ok": true}`，QQ 邮箱收到直推测试邮件。
  5. 端到端测试通过：给 Gmail 发一封带验证码的测试邮件，5 分钟内 QQ 邮箱收到 `[验证码 ...]` 转发，且没有重复。
  6. Outlook 端到端测试通过（如果老大提供了 Outlook 凭证；没提供就只做 Gmail 部分，汇报里写清楚）。

## 1. 环境检查

1. 打开终端（PowerShell 或 CMD），跑：
   ```bash
   node --version
   npm --version
   npx wrangler --version
   ```
   - Node 需要 18+。没有 Node 就先去 nodejs.org 装 LTS，装完重开终端再跑。
   - wrangler 没有就 `npm install -g wrangler`。
2. 进项目目录，跑 `npm install` 装依赖。
3. 如果 WorkBuddy 弹权限确认（写文件、执行脚本、联网），看清楚内容是本项目目录内的操作就点允许；涉及项目目录以外的敏感路径先停下来，记到汇报里，不要擅自放行。

## 2. 语法检查（不联网就能做）

```bash
cd <项目目录>
node --check src/index.js
node --check src/gmail.js
node --check src/outlook.js
node --check src/filter.js
node --check src/mail.js
node --check scripts/get-gmail-refresh-token.mjs
node --check scripts/get-outlook-refresh-token.mjs
node --check scripts/send-test-via-qq-smtp.mjs
```

全部通过才能往下走。有一个报错就停下来，把报错原文记到汇报里，不要猜着改代码。

## 3. 向老大要凭证（最后一起问，不要每步问）

先把下面这张表里缺的项收集好，一次性问老大要。**凭证只用来填 `wrangler secret`，绝不要写进代码、文档、聊天记录或 git。**

| 需要老大提供 | 用途 | 备注 |
|---|---|---|
| Cloudflare 账号登录 | `npx wrangler login` | 浏览器里登录一次即可 |
| Gmail 地址 | `GMAIL_ADDRESS` | 发件人 |
| QQ 邮箱地址 | `QQ_TO` | 主收件人 |
| Outlook 邮箱地址（可选） | `OUTLOOK_TO` 第二收件人 | 不提供就跳过这一步 |
| Google Cloud OAuth 客户端 ID / 密钥 | `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` | 老大在 Google Cloud Console 建好 Desktop app 后给，或让他按 README 第 2 节自己建 |
| Gmail refresh token | `GMAIL_REFRESH_TOKEN` | 跑 `npm run token:gmail`，按提示授权一次得到（需要老大在浏览器里点授权） |
| Azure 应用客户端 ID | `OUTLOOK_CLIENT_ID` | 老大在 Azure 门户注册好后给，或让他按 README 第 3 节自己注册；只用 Gmail 可跳过 |
| Outlook refresh token | `OUTLOOK_REFRESH_TOKEN` | 跑 `npm run token:outlook`，按提示授权一次得到；只用 Gmail 可跳过 |
| PUSH_TOKEN | `/push` 口令 | 自己编一串随机字符即可，不用问老大（编好后记到汇报里，提醒老大保存好） |
| QQ SMTP 授权码（可选） | 只用于本地测试脚本 | QQ 邮箱网页版设置里生成；不提供就跳过 SMTP 测试，不影响部署 |

**注意**：如果老大还没建 Google Cloud 项目 / Azure 应用，不要替他注册账号。按 README 第 2、3 节把步骤发给他，等他建好把凭证给你。注册账号、点授权这种事必须他本人做。

## 4. 部署

1. 建 KV，把返回的 id 填进 `wrangler.toml`：
   ```bash
   npx wrangler kv namespace create RELAY_KV
   ```
2. 放 Secrets（一个一个粘贴，不要写进文件）：
   ```bash
   npx wrangler secret put GMAIL_CLIENT_ID
   npx wrangler secret put GMAIL_CLIENT_SECRET
   npx wrangler secret put GMAIL_REFRESH_TOKEN
   npx wrangler secret put GMAIL_ADDRESS
   npx wrangler secret put QQ_TO
   npx wrangler secret put OUTLOOK_CLIENT_ID
   npx wrangler secret put OUTLOOK_REFRESH_TOKEN
   npx wrangler secret put PUSH_TOKEN
   # 可选：
   npx wrangler secret put OUTLOOK_TO
   ```
   只用 Gmail 时跳过 Outlook 相关的两项，并把 `wrangler.toml` 里的 `OUTLOOK_ENABLED` 改成 `"false"`。
3. 部署：
   ```bash
   npx wrangler deploy
   ```
   记下部署成功后打印的 Worker 地址和版本。

## 5. 验证（按顺序做，缺一不可）

1. 健康检查：浏览器或 curl 打开 `https://<Worker 地址>/health`，确认返回 `{"ok":true,...}`。
2. 直推测试：
   ```bash
   curl -X POST https://<Worker 地址>/push -H "Content-Type: application/json" -d "{\"token\":\"<PUSH_TOKEN>\",\"subject\":\"[测试] 直推\",\"text\":\"直推测试\"}"
   ```
   应返回 `{"ok":true}`，QQ 邮箱收到直推邮件。token 写错应返回 401（顺手验证一次，确认口令校验在工作）。
3. 端到端测试（Gmail）：给 Gmail 发一封测试邮件（主题 `Test verification code 123456`，正文 `Your verification code is 123456`），等 5 分钟，QQ 邮箱应收到 `[验证码 123456]` 转发；再等 5 分钟，确认没有重复第二封。
4. 端到端测试（Outlook）：有 Outlook 凭证时同样测一封；没有就跳过，汇报里写清楚。
5. 看日志排错：`npx wrangler tail`，有报错把原文记下来。
6. 可选：QQ SMTP 测试（老大给了授权码才做）：
   ```bash
   QQ_ADDRESS=<QQ邮箱> QQ_SMTP_CODE=<16位授权码> npm run test:smtp
   ```

## 6. 汇报（做完再说，格式如下）

向老大汇报时包含：

- Worker 地址、部署版本、`/health` 返回内容。
- `/push` 测试结果（ok / 失败原因）。
- 端到端测试结果：Gmail（通过/失败）、Outlook（通过/失败/未测及原因）。
- `wrangler tail` 里看到的报错原文（没有就写“无报错”）。
- 还缺什么（比如 Outlook 凭证没给、某步卡住），以及下一步建议。
- PUSH_TOKEN 的值**不要**写进汇报正文，提醒老大自己保存好就行。

## 7. 禁忌

- 不要把任何密钥、token、授权码写进代码、文档、git 提交。
- 不要替老大注册 Google / Azure / Cloudflare 账号，不要替他点 OAuth 授权。
- 不要改 `src/filter.js` 之外的筛选逻辑；如果测试发现某类邮件没转过来，记下来汇报，不要自己改规则。
- 部署失败不要反复重试超过 3 次，记下报错汇报。
