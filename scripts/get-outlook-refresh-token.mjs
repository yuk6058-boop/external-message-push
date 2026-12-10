// get-outlook-refresh-token.mjs — 本地跑一次，换 Outlook refresh token
//
// 用法（本地，Node 18+）：
// 1. Azure 门户（entra.microsoft.com）→ 应用注册 → 新注册：
//    - 账户类型选“任何组织目录中的账户和个人 Microsoft 账户”（个人 Outlook 邮箱必须选这个，
//      只选“仅限此组织”会登不上个人账号）
//    - API 权限 → 添加 Microsoft Graph 委托权限 Mail.Read
//    - 身份验证 → 勾选“允许公共客户端流”，重定向 URI 加 http://localhost
// 2. 把应用（客户端）ID 填到下面 CLIENT_ID 里（不要提交到 git）。
// 3. npm run token:outlook（或 node scripts/get-outlook-refresh-token.mjs）
// 4. 按提示打开授权链接（带 PKCE，不需要 client_secret），登录你的 Outlook 账号，
//    复制 code 粘贴回来
// 5. 脚本会打印 refresh_token，存到 wrangler secret：OUTLOOK_REFRESH_TOKEN

import { randomBytes, createHash } from "node:crypto";
import readline from "node:readline";

const CLIENT_ID = "<OUTLOOK_CLIENT_ID>";
const REDIRECT_URI = "http://localhost";
// offline_access 是拿 refresh token 的关键，别漏。
const SCOPE = "https://graph.microsoft.com/Mail.Read offline_access";

function base64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// PKCE：公共客户端没有 client_secret，靠 code_verifier / code_challenge 证明身份。
const verifier = base64url(randomBytes(32));
const challenge = base64url(createHash("sha256").update(verifier).digest());

const authUrl =
  "https://login.microsoftonline.com/common/oauth2/v2/auth?" +
  new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: SCOPE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "consent",
  });

console.log("打开这个链接授权：\n" + authUrl + "\n");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question("粘贴授权后地址栏里的 code= 后面的值：", async (code) => {
  rl.close();
  const res = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: code.trim(),
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  if (data.refresh_token) {
    console.log("\nrefresh_token 就是上面这一串，存到 wrangler secret：");
    console.log("  npx wrangler secret put OUTLOOK_REFRESH_TOKEN");
  } else {
    console.log("\n没拿到 refresh_token：检查 CLIENT_ID 是否填对、应用注册是否勾了公共客户端流、权限里有没有 Mail.Read。");
  }
});
