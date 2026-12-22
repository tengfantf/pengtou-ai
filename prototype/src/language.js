import english from "./en.json";
const pref = "pengtou-ui-language";
export let languageSetting = (() => {
  try {
    return localStorage.getItem(pref) || "auto";
  } catch {
    return "auto";
  }
})();
const resolveLocale = () => ["zh-CN", "en-US"].includes(languageSetting)
  ? languageSetting
  : /^zh\b/i.test(navigator.language)
    ? "zh-CN"
    : "en-US";
export let locale = resolveLocale();
function updateDocument() {
  document.documentElement.lang = locale;
  document.title = locale === "en-US" ? "Pengtou AI" : "碰头 AI";
}
updateDocument();

const listeners = new Set();
export function subscribeLanguage(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function tr(value) {
  if (locale !== "en-US" || typeof value !== "string") return value;
  const key = value.trim().replace(/\s*\n\s*/g, " ");
  if (!Object.hasOwn(english, key)) return value;
  return value.match(/^\s*/)[0] + english[key] + value.match(/\s*$/)[0];
}
export function changeLanguage(next) {
  if (!["auto", "zh-CN", "en-US"].includes(next)) return;
  localStorage.setItem(pref, next);
  languageSetting = next;
  locale = resolveLocale();
  updateDocument();
  for (const listener of listeners) listener();
}
