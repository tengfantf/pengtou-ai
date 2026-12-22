// PengTou AI. Deploy as the owner. Only signed, short-lived requests may send.
function doPost(e) {
  function reply(body) {
    return ContentService.createTextOutput(JSON.stringify(body))
      .setMimeType(ContentService.MimeType.JSON);
  }
  const denied = {failure: "auth"};
  try {
    if (!e || !e.postData || e.postData.contents.length > 1600) return reply(denied);
    const {payload, signature} = JSON.parse(e.postData.contents);
    if (typeof payload !== "string" || typeof signature !== "string" || signature.length !== 44) return reply(denied);
    const props = PropertiesService.getScriptProperties();
    const secret = props.getProperty("MAIL_SCRIPT_SECRET");
    if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return reply(denied);
    const mac = Utilities.base64Encode(Utilities.computeHmacSha256Signature(payload, secret));
    let diff = 0;
    for (let i = 0; i < 44; ++i) diff |= mac.charCodeAt(i) ^ signature.charCodeAt(i);
    if (diff) return reply(denied);
    const {id, ts, op, to, code} = JSON.parse(payload);
    const now = Date.now();
    if (!Number.isSafeInteger(ts) || Math.abs(now - ts) > 90000 ||
        typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)) return reply(denied);
    if (op === "check") return reply({id, remaining:MailApp.getRemainingDailyQuota()});
    if (op !== "otp" || typeof code !== "string" || !/^[0-9]{6}$/.test(code) ||
        typeof to !== "string" || to.length > 254 ||
        !/^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(to)) {
      return reply({failure:"invalid"});
    }
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(4000)) return reply({failure:"rate"});
    try {
      const seen = JSON.parse(props.getProperty("recent") || "{}");
      for (const k in seen) if (seen[k] < now - 200000) delete seen[k];
      if (seen[id]) return reply(denied);
      if (MailApp.getRemainingDailyQuota() < 1) return reply({failure:"credit"});
      if (Object.keys(seen).length >= 120) return reply({failure:"rate"});
      seen[id] = now;
      props.setProperty("recent", JSON.stringify(seen));
      MailApp.sendEmail({
        to: to, name: "碰头 AI", subject: "碰头 AI · 邮箱验证码",
        body: "你的碰头 AI 邮箱验证码为 " + code + "，5 分钟内有效。\n\n请勿将验证码告诉他人。如果你没有申请注册或绑定邮箱，请忽略这封邮件。"
      });
      return reply({id, accepted:true});
    } finally {
      lock.releaseLock();
    }
  } catch (_) {
    return reply({failure:"service"});
  }
}
