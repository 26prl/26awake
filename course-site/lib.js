"use strict";
const crypto = require("node:crypto");

// ---------- HTML ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Тег-функция: подставленные значения экранируются, кроме помеченных raw().
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Raw(String(s));
function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    const part = Array.isArray(v) ? v.map((x) => (x instanceof Raw ? x.s : esc(x))).join("")
      : v instanceof Raw ? v.s : v === false || v == null ? "" : esc(v);
    out += part + strings[i + 1];
  });
  return raw(out);
}

// ---------- Пароли (scrypt) ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}
function checkPassword(pw, stored) {
  const [kind, saltHex, hashHex] = String(stored).split("$");
  if (kind !== "scrypt" || !saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, "hex");
  const got = crypto.scryptSync(String(pw), Buffer.from(saltHex, "hex"), want.length);
  return crypto.timingSafeEqual(want, got);
}

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const token = (n = 32) => crypto.randomBytes(n).toString("base64url");

// ---------- Cookies ----------
function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function cookie(name, value, { maxAge, secure } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax`;
  if (maxAge !== undefined) c += `; Max-Age=${maxAge}`;
  if (secure) c += "; Secure";
  return c;
}

// ---------- Проверки ----------
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const normEmail = (e) => String(e || "").trim().toLowerCase();
const SLUG = /^[a-z0-9-]{2,60}$/;

// Простой ограничитель попыток (в памяти процесса).
const hits = new Map();
function tooMany(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 10000) hits.clear();
  return list.length > max;
}

// ---------- Мини-Markdown (безопасный: сначала всё экранируется) ----------
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*)\)/g, (m, text, url) =>
      `<a href="${url}" target="_blank" rel="noopener">${text}</a>`);
}
function markdown(src) {
  const lines = String(src || "").replace(/\r/g, "").split("\n");
  const out = [];
  let para = [], list = null;
  const flushPara = () => { if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`); list = null; };
  for (const line of lines) {
    let m;
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { flushPara(); flushList(); const n = Math.max(2, m[1].length); out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
    if ((m = line.match(/^\s*[-*]\s+(.*)$/)) || (m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushPara();
      const tag = /^\s*\d/.test(line) ? "ol" : "ul";
      if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
      list.items.push(m[1]);
      continue;
    }
    if ((m = line.match(/^>\s?(.*)$/))) { flushPara(); flushList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return raw(out.join("\n"));
}

// ---------- Видео: ссылка → встраиваемый плеер ----------
// Поддерживаются YouTube, Vimeo, Kinescope, Rutube, VK Видео, прямые файлы .mp4/.webm и любой код <iframe>.
// Bunny Stream: ID видео (GUID) из библиотеки BUNNY_LIBRARY_ID или ссылка на плеер Bunny.
// Если задан BUNNY_TOKEN_KEY (Stream → библиотека → Security → Embed view token authentication),
// ссылка на плеер подписывается и действует BUNNY_TOKEN_HOURS часов (по умолчанию 6):
//   token = SHA256_HEX(ключ + id видео + expires), expires — unix-время в секундах.
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function bunnyEmbed(library, id, env = process.env) {
  if (!library || !GUID.test(id)) return null;
  let src = `https://iframe.mediadelivery.net/embed/${encodeURIComponent(library)}/${id}`;
  const params = new URLSearchParams({ autoplay: "false", preload: "true", responsive: "true" });
  if (env.BUNNY_TOKEN_KEY) {
    const expires = Math.floor(Date.now() / 1000) + 3600 * (Number(env.BUNNY_TOKEN_HOURS) || 6);
    params.set("token", crypto.createHash("sha256").update(env.BUNNY_TOKEN_KEY + id + expires).digest("hex"));
    params.set("expires", String(expires));
  }
  return { type: "iframe", src: `${src}?${params}` };
}

function videoEmbed(input, env = process.env) {
  let s = String(input || "").trim();
  if (!s) return null;
  if (GUID.test(s)) return bunnyEmbed(env.BUNNY_LIBRARY_ID, s.toLowerCase(), env);
  const iframe = s.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (iframe) s = iframe[1].replace(/&amp;/g, "&");
  let u;
  try { u = new URL(s.startsWith("//") ? "https:" + s : s); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.replace(/^www\.|^m\./, "");
  let m;
  if (host === "youtu.be") return { type: "iframe", src: `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}?rel=0` };
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(host)) {
    const id = u.searchParams.get("v") || (u.pathname.match(/\/(embed|shorts|live)\/([\w-]+)/) || [])[2];
    if (id) return { type: "iframe", src: `https://www.youtube-nocookie.com/embed/${id}?rel=0` };
  }
  if (host === "vimeo.com" && (m = u.pathname.match(/^\/(\d+)(?:\/(\w+))?/)))
    return { type: "iframe", src: `https://player.vimeo.com/video/${m[1]}${m[2] ? `?h=${m[2]}` : ""}` };
  if (host === "kinescope.io" && (m = u.pathname.match(/^\/(?:embed\/)?([\w-]+)/)))
    return { type: "iframe", src: `https://kinescope.io/embed/${m[1]}` };
  if (host === "rutube.ru" && (m = u.pathname.match(/\/(?:video|play\/embed)\/(?:private\/)?([\w]+)/))) {
    const p = u.searchParams.get("p");
    return { type: "iframe", src: `https://rutube.ru/play/embed/${m[1]}${p ? `?p=${encodeURIComponent(p)}` : ""}` };
  }
  if (/^(vk\.com|vkvideo\.ru)$/.test(host) && (m = (u.pathname + u.search).match(/video(-?\d+)_(\d+)/)))
    return { type: "iframe", src: `https://vk.com/video_ext.php?oid=${m[1]}&id=${m[2]}&hd=2` };
  if (/^(iframe|player|video)\.mediadelivery\.net$/.test(host) && (m = u.pathname.match(/\/(?:embed|play)\/(\d+)\/([0-9a-f-]{36})/i)))
    return bunnyEmbed(m[1], m[2].toLowerCase(), env);
  if (/\.(mp4|webm|ogg)$/i.test(u.pathname)) return { type: "file", src: u.href };
  return { type: "iframe", src: u.href };
}

const rub = (n) => `${Number(n || 0).toLocaleString("ru-RU")} ₽`;
function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}
const ruDate = (s) => new Date(String(s).replace(" ", "T") + (String(s).includes("Z") ? "" : "Z"))
  .toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });

module.exports = { esc, raw, html, Raw, hashPassword, checkPassword, sha, token, parseCookies, cookie, EMAIL, normEmail,
  SLUG, tooMany, markdown, videoEmbed, bunnyEmbed, rub, plural, ruDate };
