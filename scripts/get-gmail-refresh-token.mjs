// get-gmail-refresh-token.mjs — 本地跑一次，换 Gmail refresh token
//
// 用法（本地，Node 18+）：
// 1. Google Cloud Console 建好 OAuth 客户端（Desktop app），拿到 CLIENT_ID / CLIENT_SECRET，
//    填到下面两个常量里（不要提交到 git）。
// 2. npm run token:gmail（或 node scripts/get-gmail-refresh-token.mjs）
// 3. 按提示打开授权链接（access_type=offline & prompt=consent），登录你的 Gmail，复制 code 粘贴回来
// 4. 脚本会打印 refresh_token，存到 wrangler secret：GMAIL_REFRESH_TOKEN
//
// 注意：OAuth 同意屏幕必须是 External + 已 Publish 到 Production（或 Personal mode），
// 否则 Testing 状态的 refresh token 7 天就过期（invalid_grant）。

import readline from "node:readline";

const CLIENT_ID = "<GMAIL_CLIENT_ID>";
const CLIENT_SECRET = "<GMAIL_CLIENT_SECRET>";
const REDIRECT_URI = "http://localhost";
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send";

const authUrl =
  "https://accounts.google.com/o/oauth2/v2/auth?" +
  new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
  });

console.log("打开这个链接授权：\n" + authUrl + "\n");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question("粘贴授权后地址栏里的 code= 后面的值：", async (code) => {
  rl.close();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: code.trim(),
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  if (data.refresh_token) {
    console.log("\nrefresh_token 就是上面这一串，存到 wrangler secret：");
    console.log("  npx wrangler secret put GMAIL_REFRESH_TOKEN");
  } else {
    console.log("\n没拿到 refresh_token：检查 CLIENT_ID / CLIENT_SECRET 是否填对，授权时是否点了同意。");
  }
});
