# AGENTS.md — 给拿到这个压缩包的 AI Agent

你是帮项目所有者部署这个连接器的 Agent。压缩包解开就是完整项目，不用再找别的资料。

## 这是什么

一个 Cloudflare Worker：每 5 分钟查一次 Gmail / Outlook，把重要邮件自动转发到 QQ 邮箱。
默认推所有通知（验证码、Steam、安全提醒、银行、学校、快递等），只跳过营销、订阅简报和中转站自己的副本。
想只推选定类型：改 `src/filter.js` 顶部的 `FORWARD_MODE` / `SELECTED_REASONS`。
还有个 `POST /push` 直推接口，有消息不用等邮件、直接推到 QQ 邮箱。

## 先确认，再动手

部署前先问项目所有者要下面这些，缺了就停下来一起问，不要自己编、不要跳过：

1. Cloudflare 账号（用来 `npx wrangler login` / `deploy`）
2. Gmail 地址 + Google Cloud OAuth 客户端（CLIENT_ID / CLIENT_SECRET），跑 `scripts/get-gmail-refresh-token.mjs` 拿 refresh token
3. QQ 邮箱地址（主收件人）
4. （可选）Outlook：Azure 应用注册的 CLIENT_ID，跑 `scripts/get-outlook-refresh-token.mjs`；不提供就把 `OUTLOOK_ENABLED` 设成 `false`，只用 Gmail
5. PUSH_TOKEN：让所有者自己编一串随机字符

## 部署步骤（按顺序）

1. `npm install`
2. `node --check src/index.js src/gmail.js src/outlook.js src/filter.js src/mail.js`（语法检查）
3. `npx wrangler login`（所有者配合登录 Cloudflare）
4. `npx wrangler kv namespace create RELAY_KV`，把返回的 id 填进 `wrangler.toml` 的 `id`
5. 用 `npx wrangler secret put <名字>` 逐个设置 Secrets（名字见 `wrangler.toml` 底部注释），不要写进任何文件
6. `npx wrangler deploy`
7. 验证：`GET /health` 返回 `{"ok": true}`；`POST /push` 测试 QQ 邮箱收到直推；给 Gmail 发一封带验证码的测试邮件，5 分钟内 QQ 邮箱收到 `[验证码 ...]` 转发且没有重复

## 禁忌

- 任何密钥、token、邮箱地址都不许写进文件、不许提交到 git；Secrets 只用 `wrangler secret put` 设置
- 不要改 `src/filter.js` 的默认转发规则，除非所有者明确说了要只推选定类型
- 部署遇到权限确认时，只放行本项目目录内的操作；涉及项目目录以外的敏感路径先停下来汇报
- 做完一次性汇报结果：Worker 地址、health 结果、push 测试结果、端到端测试结果

## 详细说明

部署细节、测试方法、常见问题都在 `README.md` 里，动手前先读一遍。
