"use strict";
// Сайт для продажи и просмотра курса: каталог, регистрация, личный кабинет, плеер уроков, админка.
// Запуск: node server.js  (PORT=3000 по умолчанию). Без внешних зависимостей: Node.js 22.13+ (node:sqlite).
//
// Команды:
//   node server.js --make-admin email@example.com   сделать пользователя администратором
//   node server.js --seed                           создать демо-курс и администратора admin@example.com / admin12345
process.removeAllListeners("warning"); // не выводить предупреждение «SQLite is experimental»

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { one, all, run, tx, outline, flatLessons, hasAccess, grant, courseProgress } = require("./db");
const L = require("./lib");
const V = require("./views");
const A = require("./admin-views");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || undefined; // на хостинге Zone — адрес, который выдаёт панель (иначе все адреса)
const SECURE = process.env.COOKIE_SECURE === "1" || (process.env.BASE_URL || "").startsWith("https://");
const SESSION_DAYS = 30;

// ---------- Ответы ----------
function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    ...headers,
  });
  res.end(body);
}
const redirect = (res, to, cookies = []) => send(res, 303, "", { Location: to, "Set-Cookie": cookies });
function page(req, res, opts, status = 200) {
  const flash = req.flash;
  send(res, status, V.layout({ user: req.user, csrf: req.csrf, flash, ...opts }), req.setCookies.length ? { "Set-Cookie": req.setCookies } : {});
}
const notFound = (req, res) => page(req, res, { title: "Не найдено", body: V.message("Страница не найдена", "Возможно, ссылка устарела.", { href: "/", text: "На главную" }) }, 404);
// Сообщение после редиректа (одноразовая cookie).
const withFlash = (res, to, type, text) => redirect(res, to, [L.cookie("flash", JSON.stringify({ type, text }), { maxAge: 60, secure: SECURE })]);

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 1_000_000) throw new Error("too big"); }
  return Object.fromEntries(new URLSearchParams(raw));
}

// Безопасный адрес возврата после входа: только внутренние пути.
const safeNext = (n) => (typeof n === "string" && /^\/(?!\/)[\w\-/?=&.%]*$/.test(n) ? n : "");

// ---------- Сессии ----------
function startSession(userId) {
  const tok = L.token();
  run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)", L.sha(tok), userId, Date.now() + SESSION_DAYS * 864e5);
  return L.cookie("sid", tok, { maxAge: SESSION_DAYS * 86400, secure: SECURE });
}
function loadUser(cookies) {
  if (!cookies.sid) return null;
  const s = one("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?", L.sha(cookies.sid));
  if (!s || s.expires_at < Date.now()) return null;
  return one("SELECT id, email, name, is_admin FROM users WHERE id = ?", s.user_id) || null;
}

// ---------- Маршруты ----------
const routes = [];
const on = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "/?$");
  routes.push({ method, re, keys, handler, ...opts });
};
const needUser = (req, res) => { if (req.user) return true; redirect(res, `/login?next=${encodeURIComponent(req.url)}`); return false; };

// Каталог
on("GET", "/", (req, res) => {
  const list = all(`SELECT c.*, (SELECT COUNT(*) FROM lessons l JOIN modules m ON m.id = l.module_id WHERE m.course_id = c.id) lessons
                    FROM courses c WHERE c.published = 1 ORDER BY c.id`);
  for (const c of list) c.access = hasAccess(req.user, c.id) && !req.user.is_admin;
  page(req, res, { body: V.catalog({ courses: list }) });
});

function findCourse(req, slug) {
  const c = one("SELECT * FROM courses WHERE slug = ?", slug);
  if (!c) return null;
  if (!c.published && !hasAccess(req.user, c.id)) return null; // черновик видят только админ и ученики с доступом
  return c;
}

// Страница курса
on("GET", "/course/:slug", (req, res, p) => {
  const course = findCourse(req, p.slug);
  if (!course) return notFound(req, res);
  const access = hasAccess(req.user, course.id);
  const request = req.user && one("SELECT * FROM requests WHERE user_id = ? AND course_id = ? ORDER BY id DESC LIMIT 1", req.user.id, course.id);
  const progress = req.user ? courseProgress(req.user.id, course.id) : null;
  page(req, res, { title: course.title, body: V.coursePage({ course, modules: outline(course.id), user: req.user, csrf: req.csrf, access, request, progress }) });
});

// Покупка: бесплатный курс открывается сразу, платный — заявка (онлайн-оплата подключается позже, см. README).
on("POST", "/course/:slug/buy", (req, res, p) => {
  if (!needUser(req, res)) return;
  const course = findCourse(req, p.slug);
  if (!course) return notFound(req, res);
  if (hasAccess(req.user, course.id)) return redirect(res, `/learn/${course.slug}`);
  if (!course.price) { grant(req.user.id, course.id, "free"); return withFlash(res, `/learn/${course.slug}`, "ok", "Вы записаны на курс. Приятного обучения!"); }
  const pending = one("SELECT id FROM requests WHERE user_id = ? AND course_id = ? AND status = 'new'", req.user.id, course.id);
  if (!pending) run("INSERT INTO requests (user_id, course_id, contact) VALUES (?, ?, ?)", req.user.id, course.id, String(req.body.contact || "").slice(0, 200));
  withFlash(res, `/course/${course.slug}`, "ok", "Заявка отправлена! Автор свяжется с вами и откроет доступ после оплаты.");
});

// Регистрация и вход
on("GET", "/register", (req, res, p, q) => req.user ? redirect(res, "/cabinet") : page(req, res, { title: "Регистрация", body: V.authForm({ mode: "register", csrf: req.csrf, next: safeNext(q.get("next")) }) }));
on("GET", "/login", (req, res, p, q) => req.user ? redirect(res, "/cabinet") : page(req, res, { title: "Вход", body: V.authForm({ mode: "login", csrf: req.csrf, next: safeNext(q.get("next")) }) }));

on("POST", "/register", (req, res) => {
  const b = req.body, email = L.normEmail(b.email), name = String(b.name || "").trim().slice(0, 80), next = safeNext(b.next);
  const again = (text) => { req.flash = { type: "bad", text }; page(req, res, { title: "Регистрация", body: V.authForm({ mode: "register", csrf: req.csrf, next, email, name }) }, 400); };
  if (L.tooMany(`reg:${req.ip}`, 20, 3600e3)) return again("Слишком много регистраций, попробуйте позже.");
  if (!L.EMAIL.test(email)) return again("Проверьте email.");
  const pw = String(b.password || "");
  if (pw.length < 8 || pw.length > 200) return again("Пароль должен быть не короче 8 символов.");
  if (one("SELECT 1 FROM users WHERE email = ?", email)) return again("Такой email уже зарегистрирован. Войдите или сбросьте пароль.");
  const { lastInsertRowid: id } = run("INSERT INTO users (email, name, pass) VALUES (?, ?, ?)", email, name, L.hashPassword(pw));
  redirect(res, next || "/cabinet", [startSession(id)]);
});

on("POST", "/login", (req, res) => {
  const b = req.body, email = L.normEmail(b.email), next = safeNext(b.next);
  const again = (text) => { req.flash = { type: "bad", text }; page(req, res, { title: "Вход", body: V.authForm({ mode: "login", csrf: req.csrf, next, email }) }, 400); };
  if (L.tooMany(`login:${req.ip}`, 30, 900e3) || L.tooMany(`login:${email}`, 10, 900e3)) return again("Слишком много попыток. Подождите 15 минут.");
  const u = one("SELECT id, pass FROM users WHERE email = ?", email);
  if (!u || !L.checkPassword(String(b.password || ""), u.pass)) return again("Неверный email или пароль.");
  redirect(res, next || "/cabinet", [startSession(u.id)]);
});

on("POST", "/logout", (req, res) => {
  if (req.cookies.sid) run("DELETE FROM sessions WHERE token_hash = ?", L.sha(req.cookies.sid));
  redirect(res, "/", [L.cookie("sid", "", { maxAge: 0, secure: SECURE })]);
});

// Сброс пароля по ссылке из админки
function resetUser(tok) {
  const r = one("SELECT user_id, expires_at FROM resets WHERE token_hash = ?", L.sha(tok));
  return r && r.expires_at > Date.now() ? r.user_id : null;
}
on("GET", "/reset/:tok", (req, res, p) => resetUser(p.tok)
  ? page(req, res, { title: "Новый пароль", body: V.resetForm({ csrf: req.csrf, tok: p.tok }) })
  : page(req, res, { title: "Ссылка устарела", body: V.message("Ссылка устарела", "Попросите автора курса прислать новую ссылку для сброса пароля.") }, 410));
on("POST", "/reset/:tok", (req, res, p) => {
  const uid = resetUser(p.tok);
  if (!uid) return redirect(res, `/reset/${p.tok}`);
  const pw = String(req.body.password || "");
  if (pw.length < 8 || pw.length > 200) { req.flash = { type: "bad", text: "Пароль должен быть не короче 8 символов." }; return page(req, res, { body: V.resetForm({ csrf: req.csrf, tok: p.tok }) }, 400); }
  tx(() => {
    run("UPDATE users SET pass = ? WHERE id = ?", L.hashPassword(pw), uid);
    run("DELETE FROM resets WHERE user_id = ?", uid);
    run("DELETE FROM sessions WHERE user_id = ?", uid);
  });
  redirect(res, "/cabinet", [startSession(uid), L.cookie("flash", JSON.stringify({ type: "ok", text: "Пароль изменён." }), { maxAge: 60, secure: SECURE })]);
});

// Личный кабинет
on("GET", "/cabinet", (req, res) => {
  if (!needUser(req, res)) return;
  const uid = req.user.id;
  const mine = all(`SELECT c.* FROM courses c JOIN enrollments e ON e.course_id = c.id WHERE e.user_id = ? ORDER BY e.granted_at DESC`, uid);
  for (const c of mine) c.progress = courseProgress(uid, c.id);
  const requests = all(`SELECT r.*, c.slug, c.title FROM requests r JOIN courses c ON c.id = r.course_id WHERE r.user_id = ? ORDER BY r.id DESC LIMIT 20`, uid);
  const others = all(`SELECT * FROM courses WHERE published = 1 AND id NOT IN (SELECT course_id FROM enrollments WHERE user_id = ?)`, uid);
  page(req, res, { title: "Личный кабинет", body: V.cabinet({ user: req.user, csrf: req.csrf, mine, requests, others }) });
});
on("POST", "/cabinet/profile", (req, res) => {
  if (!needUser(req, res)) return;
  run("UPDATE users SET name = ? WHERE id = ?", String(req.body.name || "").trim().slice(0, 80), req.user.id);
  withFlash(res, "/cabinet", "ok", "Сохранено.");
});
on("POST", "/cabinet/password", (req, res) => {
  if (!needUser(req, res)) return;
  const u = one("SELECT pass FROM users WHERE id = ?", req.user.id);
  const pw = String(req.body.password || "");
  if (L.tooMany(`pw:${req.user.id}`, 10, 900e3) || !L.checkPassword(String(req.body.current || ""), u.pass)) return withFlash(res, "/cabinet", "bad", "Текущий пароль неверный.");
  if (pw.length < 8 || pw.length > 200) return withFlash(res, "/cabinet", "bad", "Новый пароль должен быть не короче 8 символов.");
  run("UPDATE users SET pass = ? WHERE id = ?", L.hashPassword(pw), req.user.id);
  run("DELETE FROM sessions WHERE user_id = ?", req.user.id);
  redirect(res, "/cabinet", [startSession(req.user.id), L.cookie("flash", JSON.stringify({ type: "ok", text: "Пароль изменён." }), { maxAge: 60, secure: SECURE })]);
});

// Плеер уроков
function learnPage(req, res, p) {
  const course = findCourse(req, p.slug);
  if (!course) return notFound(req, res);
  const modules = outline(course.id);
  const lessons = flatLessons(modules);
  const access = hasAccess(req.user, course.id);
  let lesson;
  if (p.lesson) lesson = lessons.find((l) => String(l.id) === p.lesson);
  else {
    const last = req.user && one("SELECT lesson_id FROM last_seen WHERE user_id = ? AND course_id = ?", req.user.id, course.id);
    lesson = (last && lessons.find((l) => l.id === last.lesson_id)) || lessons.find((l) => access || l.is_free);
  }
  if (!lesson) return lessons.length ? notFound(req, res) : page(req, res, { title: course.title, body: V.message(course.title, "Уроки скоро появятся.") });
  if (!access && !lesson.is_free) {
    if (!req.user) return redirect(res, `/login?next=${encodeURIComponent(req.url)}`);
    return withFlash(res, `/course/${course.slug}`, "bad", "Этот урок доступен после покупки курса.");
  }
  const done = new Set(req.user ? all(`SELECT p.lesson_id FROM progress p JOIN lessons l ON l.id = p.lesson_id JOIN modules m ON m.id = l.module_id
                                        WHERE p.user_id = ? AND m.course_id = ?`, req.user.id, course.id).map((r) => r.lesson_id) : []);
  if (req.user && access) run("INSERT OR REPLACE INTO last_seen (user_id, course_id, lesson_id) VALUES (?, ?, ?)", req.user.id, course.id, lesson.id);
  const i = lessons.indexOf(lesson);
  const visible = (l) => l && (access || l.is_free) ? l : null;
  page(req, res, {
    title: lesson.title, wide: true,
    body: V.learn({ course, modules, lesson, embed: L.videoEmbed(lesson.video_url), done, access, csrf: req.csrf, user: req.user,
      prev: visible(lessons[i - 1]), next: visible(lessons[i + 1]), progress: req.user ? courseProgress(req.user.id, course.id) : null }),
  });
}
on("GET", "/learn/:slug", learnPage);
on("GET", "/learn/:slug/:lesson", learnPage);
on("POST", "/learn/:slug/:lesson/done", (req, res, p) => {
  if (!needUser(req, res)) return;
  const course = findCourse(req, p.slug);
  if (!course || !hasAccess(req.user, course.id)) return notFound(req, res);
  const lesson = one("SELECT l.id FROM lessons l JOIN modules m ON m.id = l.module_id WHERE l.id = ? AND m.course_id = ?", Number(p.lesson), course.id);
  if (!lesson) return notFound(req, res);
  if (req.body.done === "1") run("INSERT OR IGNORE INTO progress (user_id, lesson_id) VALUES (?, ?)", req.user.id, lesson.id);
  else run("DELETE FROM progress WHERE user_id = ? AND lesson_id = ?", req.user.id, lesson.id);
  const go = Number(req.body.go) || lesson.id;
  redirect(res, `/learn/${course.slug}/${go}`);
});

// ---------- Админка ----------
const admin = { admin: true };
on("GET", "/admin", (req, res) => {
  const stats = {
    users: one("SELECT COUNT(*) n FROM users").n, enrollments: one("SELECT COUNT(*) n FROM enrollments").n,
    pending: one("SELECT COUNT(*) n FROM requests WHERE status = 'new'").n, courses: one("SELECT COUNT(*) n FROM courses").n,
  };
  const requests = all(`SELECT r.*, u.email, u.name, c.title, c.price FROM requests r JOIN users u ON u.id = r.user_id
                        JOIN courses c ON c.id = r.course_id WHERE r.status = 'new' ORDER BY r.id`);
  page(req, res, { title: "Админка", body: A.dashboard({ csrf: req.csrf, stats, requests }) });
}, admin);
on("POST", "/admin/requests/:id/:act", (req, res, p) => {
  const r = one("SELECT * FROM requests WHERE id = ?", Number(p.id));
  if (!r) return notFound(req, res);
  if (p.act === "approve") grant(r.user_id, r.course_id, "request");
  else if (p.act === "reject") run("UPDATE requests SET status = 'rejected' WHERE id = ?", r.id);
  withFlash(res, "/admin", "ok", p.act === "approve" ? "Доступ открыт." : "Заявка отклонена.");
}, admin);

on("GET", "/admin/courses", (req, res) => {
  const list = all(`SELECT c.*, (SELECT COUNT(*) FROM lessons l JOIN modules m ON m.id = l.module_id WHERE m.course_id = c.id) lessons,
                    (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) students FROM courses c ORDER BY c.id`);
  page(req, res, { title: "Курсы", body: A.courses({ csrf: req.csrf, list }) });
}, admin);
on("POST", "/admin/courses", (req, res) => {
  const title = String(req.body.title || "").trim().slice(0, 200), slug = String(req.body.slug || "").trim().toLowerCase();
  if (!title || !L.SLUG.test(slug)) return withFlash(res, "/admin/courses", "bad", "Укажите название и адрес (латиница, цифры, дефис).");
  if (one("SELECT 1 FROM courses WHERE slug = ?", slug)) return withFlash(res, "/admin/courses", "bad", "Такой адрес уже занят.");
  const { lastInsertRowid: id } = run("INSERT INTO courses (title, slug) VALUES (?, ?)", title, slug);
  run("INSERT INTO modules (course_id, title, position) VALUES (?, 'Введение', 0)", id);
  withFlash(res, `/admin/courses/${id}`, "ok", "Курс создан. Заполните описание, цену и уроки, затем опубликуйте.");
}, admin);
on("GET", "/admin/courses/:id", (req, res, p) => {
  const course = one("SELECT * FROM courses WHERE id = ?", Number(p.id));
  if (!course) return notFound(req, res);
  page(req, res, { title: course.title, body: A.courseEdit({ csrf: req.csrf, course, modules: outline(course.id) }) });
}, admin);
on("POST", "/admin/courses/:id", (req, res, p) => {
  const b = req.body, id = Number(p.id), slug = String(b.slug || "").trim().toLowerCase();
  if (!one("SELECT 1 FROM courses WHERE id = ?", id)) return notFound(req, res);
  if (!L.SLUG.test(slug) || one("SELECT 1 FROM courses WHERE slug = ? AND id != ?", slug, id)) return withFlash(res, `/admin/courses/${id}`, "bad", "Адрес занят или некорректен.");
  const num = (v) => Math.max(0, Math.min(10_000_000, Math.round(Number(v) || 0)));
  run(`UPDATE courses SET title = ?, slug = ?, subtitle = ?, price = ?, old_price = ?, cover = ?, description = ?, pay_note = ?, published = ? WHERE id = ?`,
    String(b.title || "Без названия").slice(0, 200), slug, String(b.subtitle || "").slice(0, 300), num(b.price), num(b.old_price),
    /^https?:\/\//.test(b.cover || "") ? b.cover.slice(0, 1000) : "", String(b.description || "").slice(0, 50000),
    String(b.pay_note || "").slice(0, 5000), b.published === "1" ? 1 : 0, id);
  withFlash(res, `/admin/courses/${id}`, "ok", "Курс сохранён.");
}, admin);
on("POST", "/admin/courses/:id/delete", (req, res, p) => { run("DELETE FROM courses WHERE id = ?", Number(p.id)); withFlash(res, "/admin/courses", "ok", "Курс удалён."); }, admin);
on("POST", "/admin/courses/:id/modules", (req, res, p) => {
  const id = Number(p.id);
  const pos = one("SELECT COALESCE(MAX(position), -1) + 1 n FROM modules WHERE course_id = ?", id).n;
  run("INSERT INTO modules (course_id, title, position) VALUES (?, ?, ?)", id, String(req.body.title || "Модуль").slice(0, 200), pos);
  redirect(res, `/admin/courses/${id}`);
}, admin);

// Перестановка вверх/вниз внутри списка (модули курса или уроки модуля).
function move(table, parentCol, id, dir) {
  const item = one(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!item) return null;
  const list = all(`SELECT id FROM ${table} WHERE ${parentCol} = ? ORDER BY position, id`, item[parentCol]).map((r) => r.id);
  const i = list.indexOf(id), j = dir === "up" ? i - 1 : i + 1;
  if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
  tx(() => list.forEach((x, k) => run(`UPDATE ${table} SET position = ? WHERE id = ?`, k, x)));
  return item;
}
const courseOfModule = (moduleId) => (one("SELECT course_id FROM modules WHERE id = ?", moduleId) || {}).course_id;

on("POST", "/admin/modules/:id", (req, res, p) => {
  run("UPDATE modules SET title = ? WHERE id = ?", String(req.body.title || "Модуль").slice(0, 200), Number(p.id));
  redirect(res, `/admin/courses/${courseOfModule(Number(p.id))}`);
}, admin);
on("POST", "/admin/modules/:id/move", (req, res, p) => {
  const m = move("modules", "course_id", Number(p.id), req.body.dir);
  m ? redirect(res, `/admin/courses/${m.course_id}`) : notFound(req, res);
}, admin);
on("POST", "/admin/modules/:id/delete", (req, res, p) => {
  const cid = courseOfModule(Number(p.id));
  run("DELETE FROM modules WHERE id = ?", Number(p.id));
  redirect(res, `/admin/courses/${cid}`);
}, admin);
on("POST", "/admin/modules/:id/lessons", (req, res, p) => {
  const mid = Number(p.id), cid = courseOfModule(mid);
  if (!cid) return notFound(req, res);
  const pos = one("SELECT COALESCE(MAX(position), -1) + 1 n FROM lessons WHERE module_id = ?", mid).n;
  const { lastInsertRowid: id } = run("INSERT INTO lessons (module_id, title, position) VALUES (?, ?, ?)", mid, String(req.body.title || "Урок").slice(0, 200), pos);
  redirect(res, `/admin/lessons/${id}`);
}, admin);

on("GET", "/admin/lessons/:id", (req, res, p) => {
  const lesson = one("SELECT * FROM lessons WHERE id = ?", Number(p.id));
  if (!lesson) return notFound(req, res);
  const course = one("SELECT * FROM courses WHERE id = ?", courseOfModule(lesson.module_id));
  page(req, res, { title: lesson.title, body: A.lessonEdit({ csrf: req.csrf, lesson, course }) });
}, admin);
on("POST", "/admin/lessons/:id", (req, res, p) => {
  const b = req.body, id = Number(p.id);
  if (!one("SELECT 1 FROM lessons WHERE id = ?", id)) return notFound(req, res);
  run("UPDATE lessons SET title = ?, duration = ?, video_url = ?, body = ?, is_free = ? WHERE id = ?",
    String(b.title || "Урок").slice(0, 200), String(b.duration || "").slice(0, 40), String(b.video_url || "").trim().slice(0, 3000),
    String(b.body || "").slice(0, 100000), b.is_free === "1" ? 1 : 0, id);
  withFlash(res, `/admin/lessons/${id}`, "ok", "Урок сохранён.");
}, admin);
on("POST", "/admin/lessons/:id/move", (req, res, p) => {
  const l = move("lessons", "module_id", Number(p.id), req.body.dir);
  l ? redirect(res, `/admin/courses/${courseOfModule(l.module_id)}`) : notFound(req, res);
}, admin);
on("POST", "/admin/lessons/:id/delete", (req, res, p) => {
  const l = one("SELECT module_id FROM lessons WHERE id = ?", Number(p.id));
  if (!l) return notFound(req, res);
  run("DELETE FROM lessons WHERE id = ?", Number(p.id));
  withFlash(res, `/admin/courses/${courseOfModule(l.module_id)}`, "ok", "Урок удалён.");
}, admin);

function usersPage(req, res, q, resetLink = "") {
  const like = `%${q}%`;
  const list = all("SELECT id, email, name, is_admin, created_at FROM users WHERE email LIKE ? OR name LIKE ? ORDER BY id DESC LIMIT 200", like, like);
  for (const u of list) u.courses = all("SELECT c.id, c.title FROM courses c JOIN enrollments e ON e.course_id = c.id WHERE e.user_id = ?", u.id);
  page(req, res, { title: "Ученики", body: A.users({ csrf: req.csrf, list, courses: all("SELECT id, title FROM courses ORDER BY id"), q, resetLink }) });
}
on("GET", "/admin/users", (req, res, p, q) => usersPage(req, res, (q.get("q") || "").trim()), admin);
on("POST", "/admin/users/:id/grant", (req, res, p) => {
  if (one("SELECT 1 FROM users WHERE id = ?", Number(p.id)) && one("SELECT 1 FROM courses WHERE id = ?", Number(req.body.course_id)))
    grant(Number(p.id), Number(req.body.course_id), "admin");
  withFlash(res, "/admin/users", "ok", "Доступ выдан.");
}, admin);
on("POST", "/admin/users/:id/revoke", (req, res, p) => {
  run("DELETE FROM enrollments WHERE user_id = ? AND course_id = ?", Number(p.id), Number(req.body.course_id));
  withFlash(res, "/admin/users", "ok", "Доступ закрыт.");
}, admin);
on("POST", "/admin/users/:id/reset", (req, res, p) => {
  const uid = Number(p.id);
  if (!one("SELECT 1 FROM users WHERE id = ?", uid)) return notFound(req, res);
  const tok = L.token();
  run("INSERT INTO resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)", L.sha(tok), uid, Date.now() + 864e5);
  const base = process.env.BASE_URL || `http://${req.headers.host}`;
  usersPage(req, res, "", `${base.replace(/\/$/, "")}/reset/${tok}`);
}, admin);

// ---------- Статика ----------
const STATIC = path.join(__dirname, "assets");
const TYPES = { ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp" };
function serveStatic(req, res, rel) {
  const file = path.join(STATIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ""));
  if (!file.startsWith(STATIC + path.sep)) return false;
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, "not found", { "Content-Type": "text/plain" });
    send(res, 200, data, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "public, max-age=3600" });
  });
  return true;
}

// ---------- Обработчик запросов ----------
async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  if (req.method === "GET" && url.pathname.startsWith("/static/")) return serveStatic(req, res, url.pathname.slice(8));
  if (req.method === "GET" && url.pathname === "/favicon.ico") return send(res, 204, "");

  req.ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  req.cookies = L.parseCookies(req.headers.cookie);
  req.setCookies = [];
  // CSRF: токен в cookie + скрытое поле в каждой форме (double submit) — плюс SameSite=Lax у cookie сессии.
  req.csrf = /^[\w-]{20,}$/.test(req.cookies.csrf || "") ? req.cookies.csrf : L.token(24);
  if (req.csrf !== req.cookies.csrf) req.setCookies.push(L.cookie("csrf", req.csrf, { maxAge: 365 * 86400, secure: SECURE }));
  if (req.cookies.flash) {
    try { req.flash = JSON.parse(req.cookies.flash); } catch { /* ignore */ }
    req.setCookies.push(L.cookie("flash", "", { maxAge: 0, secure: SECURE }));
  }
  req.user = loadUser(req.cookies);

  if (req.method === "POST") {
    req.body = await readBody(req);
    if (!req.cookies.csrf || req.body._csrf !== req.cookies.csrf)
      return send(res, 403, V.layout({ user: req.user, csrf: req.csrf, body: V.message("Форма устарела", "Обновите страницу и попробуйте ещё раз.") }), { "Set-Cookie": req.setCookies });
  }

  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = url.pathname.match(r.re);
    if (!m) continue;
    const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    if (r.admin) {
      if (!req.user) return redirect(res, `/login?next=${encodeURIComponent(url.pathname)}`);
      if (!req.user.is_admin) return notFound(req, res);
    }
    return r.handler(req, res, params, url.searchParams);
  }
  notFound(req, res);
}

// ---------- Командная строка ----------
function cli(args) {
  if (args[0] === "--make-admin") {
    const r = run("UPDATE users SET is_admin = 1 WHERE email = ?", L.normEmail(args[1]));
    console.log(r.changes ? `${args[1]} теперь администратор.` : `Пользователь ${args[1]} не найден — сначала зарегистрируйтесь на сайте.`);
    return true;
  }
  if (args[0] === "--seed") { require("./seed")(); return true; }
  if (args[0] === "--backup") { console.log(backup(Number(args[1]) || 14)); return true; }
  return false;
}

// Резервная копия базы: data/backups/course-ГГГГ-ММ-ДД.db, хранятся последние keep копий. Для cron: node app.js --backup
function backup(keep = 14) {
  const dbFile = process.env.DB_PATH || path.join(__dirname, "data", "course.db");
  const dir = path.join(path.dirname(dbFile), "backups");
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `course-${new Date().toISOString().slice(0, 10)}.db`);
  fs.rmSync(out, { force: true });
  run("VACUUM INTO ?", out); // целостная копия даже во время работы сайта
  const old = fs.readdirSync(dir).filter((f) => /^course-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -keep);
  for (const f of old) fs.rmSync(path.join(dir, f));
  return `Копия базы: ${out}`;
}

function start() {
  run("DELETE FROM sessions WHERE expires_at < ?", Date.now());
  // На хостинге с Passenger (cPanel «Setup Node.js App») порт выбирает сам Passenger, listen() он перехватывает.
  return http.createServer((req, res) => handle(req, res).catch((e) => {
    console.error(e);
    if (!res.headersSent) send(res, 500, "Ошибка сервера", { "Content-Type": "text/plain; charset=utf-8" });
  })).listen(PORT, HOST, () => console.log(`Сайт курса: http://${HOST || "localhost"}:${PORT}`));
}

if (require.main === module && !cli(process.argv.slice(2))) start();

module.exports = { handle, start, cli };
