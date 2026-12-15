"use strict";
// Сквозная проверка: регистрация, заявка, выдача доступа, просмотр урока, прогресс, защита уроков.
process.env.DB_PATH = ":memory:";
process.removeAllListeners("warning");
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { handle } = require("./server");
const { run } = require("./db");
const { videoEmbed, markdown } = require("./lib");

let base, srv;
test.before(() => new Promise((ok) => {
  srv = http.createServer((q, s) => handle(q, s)).listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${srv.address().port}`; ok(); });
}));
test.after(() => srv.close());

// Мини-«браузер» с cookie.
function browser() {
  const jar = {};
  const req = async (path, form) => {
    const headers = { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") };
    let body;
    if (form) { headers["content-type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams({ _csrf: decodeURIComponent(jar.csrf || ""), ...form }).toString(); }
    let r;
    try { r = await fetch(base + path, { method: form ? "POST" : "GET", headers, body, redirect: "manual" }); } catch (e) { throw e.cause || e; }
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: r.status, location: r.headers.get("location"), text: await r.text() };
  };
  return { req, jar };
}

test("полный путь ученика и админа", async () => {
  require("./seed")();
  const st = browser();
  await st.req("/");
  let r = await st.req("/register", { email: "Student@Mail.ru", password: "secret123", name: "Ученик" });
  assert.equal(r.status, 303);
  r = await st.req("/course/demo");
  assert.match(r.text, /Купить курс/);
  // платный урок закрыт
  r = await st.req("/learn/demo/3");
  assert.equal(r.status, 303);
  // бесплатный открыт
  r = await st.req("/learn/demo/1");
  assert.match(r.text, /youtube-nocookie\.com\/embed\/aqz-KE-bpKQ/);
  // заявка
  r = await st.req("/course/demo/buy", { contact: "@student" });
  r = await st.req("/course/demo");
  assert.match(r.text, /Заявка отправлена/);

  const ad = browser();
  await ad.req("/");
  r = await ad.req("/login", { email: "admin@example.com", password: "admin12345" });
  assert.equal(r.location, "/cabinet");
  r = await ad.req("/admin");
  assert.match(r.text, /@student/);
  const id = r.text.match(/\/admin\/requests\/(\d+)\/approve/)[1];
  await ad.req(`/admin/requests/${id}/approve`, {});

  r = await st.req("/learn/demo/3");
  assert.equal(r.status, 200);
  await st.req("/learn/demo/3/done", { done: "1", go: "4" });
  r = await st.req("/cabinet");
  assert.match(r.text, /Пройдено 1 из 7/);
  // ученику админка недоступна
  r = await st.req("/admin");
  assert.equal(r.status, 404);
});

test("CSRF и неверный пароль", async () => {
  const b = browser();
  await b.req("/");
  let r = await b.req("/login", { _csrf: "wrong-token-wrong-token-xx", email: "admin@example.com", password: "admin12345" });
  assert.equal(r.status, 403);
  const c = browser();
  await c.req("/");
  r = await c.req("/login", { email: "admin@example.com", password: "nope" });
  assert.match(r.text, /Неверный email или пароль/);
});

test("ссылки на видео", () => {
  assert.equal(videoEmbed("https://youtu.be/abc123").src, "https://www.youtube-nocookie.com/embed/abc123?rel=0");
  assert.equal(videoEmbed("https://vimeo.com/123/abcd").src, "https://player.vimeo.com/video/123?h=abcd");
  assert.equal(videoEmbed("https://kinescope.io/xyz").src, "https://kinescope.io/embed/xyz");
  assert.equal(videoEmbed("https://rutube.ru/video/abc/").src, "https://rutube.ru/play/embed/abc");
  assert.equal(videoEmbed("https://vk.com/video-1_2").src, "https://vk.com/video_ext.php?oid=-1&id=2&hd=2");
  assert.equal(videoEmbed("https://x.ru/a.mp4").type, "file");
  assert.equal(videoEmbed('<iframe src="https://kinescope.io/embed/q1"></iframe>').src, "https://kinescope.io/embed/q1");
  assert.equal(videoEmbed("javascript:alert(1)"), null);
  // Bunny Stream: по ID из библиотеки и по ссылке; с ключом — подписанная ссылка
  const id = "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0";
  assert.match(videoEmbed(id, { BUNNY_LIBRARY_ID: "123" }).src, /^https:\/\/iframe\.mediadelivery\.net\/embed\/123\/0b1c2d3e-[^?]+\?autoplay=false/);
  assert.equal(videoEmbed(id, {}), null);
  const signed = new URL(videoEmbed(`https://iframe.mediadelivery.net/embed/77/${id}`, { BUNNY_TOKEN_KEY: "k" }).src);
  const exp = signed.searchParams.get("expires");
  assert.equal(signed.searchParams.get("token"), require("node:crypto").createHash("sha256").update("k" + id + exp).digest("hex"));
  assert.ok(Number(exp) > Date.now() / 1000 + 3600);
  assert.doesNotMatch(String(markdown("<script>x</script> [a](javascript:x)")), /<script|href="javascript/);
});

test("резервная копия базы", () => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-"));
  const out = require("node:child_process").execFileSync(process.execPath, [path.join(__dirname, "app.js"), "--backup"],
    { env: { ...process.env, DB_PATH: path.join(dir, "course.db") } }).toString();
  assert.match(out, /Копия базы/);
  assert.equal(fs.readdirSync(path.join(dir, "backups")).length, 1);
});
