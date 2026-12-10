// send-test-via-qq-smtp.mjs — 本地测试 QQ 邮箱 SMTP 授权码是否可用
//
// 只在自己电脑上跑，不部署。Worker 本身不需要 QQ SMTP 授权码
// （Worker 发信走 Gmail API，Gmail 服务器再经 SMTP 投递到 QQ 邮箱），
// 这个脚本只是帮你在部署前验证：QQ 邮箱的 SMTP 授权码有没有配对、
// QQ 邮箱能不能正常收信。
//
// 用法：
//   QQ_ADDRESS=你的QQ邮箱 QQ_SMTP_CODE=你的16位授权码 npm run test:smtp
//   或 QQ_ADDRESS=你的QQ邮箱 QQ_SMTP_CODE=你的16位授权码 node scripts/send-test-via-qq-smtp.mjs
//
// 授权码获取：QQ 邮箱网页版 → 设置 → 账户 → POP3/IMAP/SMTP/Exchange/CardDAV 服务 →
// 生成授权码（需要先绑定密保手机）。授权码不是 QQ 密码，不要发给别人。

import nodemailer from "nodemailer";

const address = process.env.QQ_ADDRESS;
const code = process.env.QQ_SMTP_CODE;

if (!address || !code) {
  console.error("用法：QQ_ADDRESS=你的QQ邮箱 QQ_SMTP_CODE=你的16位授权码 node scripts/send-test-via-qq-smtp.mjs");
  process.exit(1);
}

const transporter = nodemailer.createTransport({
  host: "smtp.qq.com",
  port: 465,
  secure: true,
  auth: { user: address, pass: code },
});

const info = await transporter.sendMail({
  from: address,
  to: address,
  subject: "[测试] QQ SMTP 授权码可用",
  text: "这是一封测试邮件，说明你的 QQ 邮箱 SMTP 授权码是好的，QQ 邮箱能正常收信。",
});

console.log("发送成功，messageId：", info.messageId);
console.log("去 QQ 邮箱收件箱看一眼，收到这封就说明 SMTP 没问题。");
