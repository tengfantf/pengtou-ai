// Send only signed OTP requests to our fixed Apps Script deployment.
export function mailConfig(env = {}) {
  const sender = /^[a-z0-9._+-]+@gmail\.com$/i.test(env.MAIL_FROM || "")
    ? env.MAIL_FROM
    : "";
  return {
    sender: sender.replace(/^(.).*@/, "$1***@"),
    deployed: /^[a-zA-Z0-9_-]{30,256}$/.test(env.MAIL_SCRIPT_ID || ""),
    credentials: /^[a-f0-9]{64}$/.test(env.MAIL_SCRIPT_SECRET || ""),
    signing: (env.EMAIL_CODE_SECRET?.length || 0) >= 32,
    simulated: false,
  };
}

async function submit(env, fields) {
  const { sender, deployed, credentials } = mailConfig(env);
  if (!sender || !credentials || !deployed) return null;
  const id = crypto.randomUUID().replaceAll("-", "");
  const payload = JSON.stringify({ id, ts: Date.now(), ...fields });
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.MAIL_SCRIPT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.sign("HMAC", key, encoder.encode(payload)),
      ),
    ),
  );
  const signal = AbortSignal.timeout(18000);
  try {
    let res = await fetch(
      "https://script.google.com/macros/s/" + env.MAIL_SCRIPT_ID + "/exec",
      {
        method: "POST",
        redirect: "manual",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ payload, signature }),
      },
    );
    // ContentService replies via a single-use GET. Never forward the signed body.
    if (res.status === 302 || res.status === 303) {
      const next = new URL(res.headers.get("location"));
      if (
        next.origin !== "https://script.googleusercontent.com" ||
        next.username ||
        next.password
      )
        return { failure: "forbidden" };
      res = await fetch(next.href, { redirect: "manual", signal });
    }
    if (res.status === 401 || res.status === 403)
      return { failure: "forbidden" };
    if (res.status === 429) return { failure: "rate" };
    if (!res.ok) return { failure: "response" };
    const result = await res.json().catch(() => null);
    if (
      ["auth", "service", "rate", "invalid", "credit"].includes(result?.failure)
    )
      return { failure: result.failure };
    if (result?.id !== id) return { failure: "response" };
    if (fields.op === "check")
      return Number.isInteger(result.remaining) && result.remaining >= 0
        ? { remaining: result.remaining }
        : { failure: "response" };
    return result.accepted === true ? {} : { failure: "response" };
  } catch {
    return { failure: "network" };
  }
}

export function checkMail(env) {
  return submit(env, { op: "check" });
}

export function deliver(env, to, code) {
  if (typeof code !== "string" || !/^[0-9]{6}$/.test(code))
    return { failure: "invalid" };
  return submit(env, { op: "otp", to, code });
}
