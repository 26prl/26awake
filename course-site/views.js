"use strict";
// HTML-страницы. Всё, что подставляется через html``, экранируется автоматически.
const { html, raw, markdown, rub, plural, ruDate } = require("./lib");

const SITE = process.env.SITE_NAME || "Школа";

function layout({ title, user, csrf, flash, body, wide }) {
  return html`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title ? `${title} — ${SITE}` : SITE}</title>
  <link rel="stylesheet" href="/static/style.css">
</head>
<body>
  <header class="top">
    <div class="wrap top-in">
      <a class="brand" href="/">${SITE}</a>
      <nav class="nav">
        <a href="/">Курсы</a>
        ${user ? html`
          <a href="/cabinet">Личный кабинет</a>
          ${user.is_admin ? html`<a href="/admin">Админка</a>` : ""}
          <form method="post" action="/logout" class="inline">${csrfField(csrf)}<button class="link">Выйти</button></form>`
        : html`<a href="/login">Войти</a><a class="btn btn-sm" href="/register">Регистрация</a>`}
      </nav>
    </div>
  </header>
  <main class="${wide ? "wrap-wide" : "wrap"} main">
    ${flash ? html`<div class="flash flash-${flash.type}">${flash.text}</div>` : ""}
    ${body}
  </main>
  <footer class="foot wrap">© ${new Date().getFullYear()} ${SITE}</footer>
</body>
</html>`.toString();
}

const csrfField = (csrf) => html`<input type="hidden" name="_csrf" value="${csrf}">`;

function cover(c) {
  return c.cover
    ? html`<img class="cover" src="${c.cover}" alt="">`
    : html`<div class="cover cover-gen"><span>${c.title}</span></div>`;
}

function price(c) {
  if (!c.price) return html`<span class="price">Бесплатно</span>`;
  return html`<span class="price">${rub(c.price)}</span>${c.old_price > c.price ? html` <s class="old">${rub(c.old_price)}</s>` : ""}`;
}

const lessonCount = (n) => `${n} ${plural(n, "урок", "урока", "уроков")}`;

// ---------- Каталог ----------
function catalog({ courses }) {
  if (!courses.length) return html`<div class="empty">Курсы скоро появятся.</div>`;
  return html`
    <h1>Курсы</h1>
    <div class="grid">
      ${courses.map((c) => html`
        <a class="card" href="/course/${c.slug}">
          ${cover(c)}
          <div class="card-body">
            <h3>${c.title}</h3>
            <p class="muted">${c.subtitle}</p>
            <div class="card-foot">${price(c)}<span class="muted small">${lessonCount(c.lessons)}</span></div>
            ${c.access ? html`<span class="badge">Куплен</span>` : ""}
          </div>
        </a>`)}
    </div>`;
}

// ---------- Страница курса (витрина) ----------
function coursePage({ course, modules, user, csrf, access, request, progress }) {
  const total = modules.reduce((n, m) => n + m.lessons.length, 0);
  let action;
  if (access) {
    action = html`
      <div class="progress"><div style="width:${progress.percent}%"></div></div>
      <p class="muted small">Пройдено ${progress.done} из ${progress.total}</p>
      <a class="btn btn-block" href="/learn/${course.slug}">${progress.done ? "Продолжить обучение" : "Начать обучение"}</a>`;
  } else if (request && request.status === "new") {
    action = html`
      <div class="note"><b>Заявка отправлена</b> ${ruDate(request.created_at)}. Доступ откроется после подтверждения оплаты.</div>
      ${course.pay_note ? html`<div class="paynote">${markdown(course.pay_note)}</div>` : ""}`;
  } else if (!user) {
    action = html`<a class="btn btn-block" href="/register?next=/course/${course.slug}">${course.price ? "Купить курс" : "Записаться бесплатно"}</a>
      <p class="muted small center">Уже есть аккаунт? <a href="/login?next=/course/${course.slug}">Войти</a></p>`;
  } else {
    action = html`
      <form method="post" action="/course/${course.slug}/buy">
        ${csrfField(csrf)}
        ${course.price ? html`
          ${request && request.status === "rejected" ? html`<div class="note note-bad">Предыдущая заявка отклонена. Можно отправить новую.</div>` : ""}
          <label>Как с вами связаться <span class="muted">(Telegram, телефон — необязательно)</span>
            <input name="contact" maxlength="200" placeholder="@username"></label>
          <button class="btn btn-block">Купить курс</button>` : html`<button class="btn btn-block">Записаться бесплатно</button>`}
      </form>`;
  }
  return html`
    <div class="hero">
      <div>
        <h1>${course.title}</h1>
        <p class="lead">${course.subtitle}</p>
        <p class="muted">${lessonCount(total)} · ${modules.length} ${plural(modules.length, "модуль", "модуля", "модулей")}</p>
        ${course.description ? html`<section class="text">${markdown(course.description)}</section>` : ""}
        <section>
          <h2>Программа курса</h2>
          ${modules.map((m, i) => html`
            <details class="module" ${i === 0 ? raw("open") : ""}>
              <summary><span>Модуль ${i + 1}. ${m.title}</span><span class="muted small">${lessonCount(m.lessons.length)}</span></summary>
              <ol class="lessons">
                ${m.lessons.map((l) => html`<li>
                  ${access || l.is_free ? html`<a href="/learn/${course.slug}/${l.id}">${l.title}</a>` : html`<span>🔒 ${l.title}</span>`}
                  ${l.is_free && !access ? html`<span class="badge badge-free">бесплатно</span>` : ""}
                  <span class="muted small">${l.duration}</span></li>`)}
              </ol>
            </details>`)}
        </section>
      </div>
      <aside class="buy">
        ${cover(course)}
        <div class="buy-in">
          <div class="buy-price">${price(course)}</div>
          ${action}
        </div>
      </aside>
    </div>`;
}

// ---------- Вход / регистрация ----------
function authForm({ mode, csrf, next, email = "", name = "" }) {
  const reg = mode === "register";
  return html`
    <div class="auth">
      <h1>${reg ? "Регистрация" : "Вход"}</h1>
      <form method="post" action="/${mode}" class="form">
        ${csrfField(csrf)}
        <input type="hidden" name="next" value="${next || ""}">
        ${reg ? html`<label>Имя<input name="name" value="${name}" maxlength="80" autocomplete="name"></label>` : ""}
        <label>Email<input name="email" type="email" value="${email}" required autocomplete="email"></label>
        <label>Пароль${reg ? html` <span class="muted">(не короче 8 символов)</span>` : ""}
          <input name="password" type="password" required minlength="${reg ? 8 : 1}" autocomplete="${reg ? "new-password" : "current-password"}"></label>
        <button class="btn btn-block">${reg ? "Создать аккаунт" : "Войти"}</button>
      </form>
      <p class="center muted">${reg
        ? html`Уже есть аккаунт? <a href="/login${next ? `?next=${encodeURIComponent(next)}` : ""}">Войти</a>`
        : html`Нет аккаунта? <a href="/register${next ? `?next=${encodeURIComponent(next)}` : ""}">Зарегистрироваться</a><br>
               <span class="small">Забыли пароль? Напишите автору курса — он пришлёт ссылку для сброса.</span>`}</p>
    </div>`;
}

function resetForm({ csrf, tok }) {
  return html`
    <div class="auth">
      <h1>Новый пароль</h1>
      <form method="post" action="/reset/${tok}" class="form">
        ${csrfField(csrf)}
        <label>Новый пароль <span class="muted">(не короче 8 символов)</span><input name="password" type="password" minlength="8" required autocomplete="new-password"></label>
        <button class="btn btn-block">Сохранить и войти</button>
      </form>
    </div>`;
}

// ---------- Личный кабинет ----------
function cabinet({ user, csrf, mine, requests, others }) {
  return html`
    <h1>Личный кабинет</h1>
    <p class="muted">${user.name ? `${user.name} · ` : ""}${user.email}</p>
    <h2>Мои курсы</h2>
    ${mine.length ? html`<div class="grid">${mine.map((c) => html`
      <div class="card">
        ${cover(c)}
        <div class="card-body">
          <h3>${c.title}</h3>
          <div class="progress"><div style="width:${c.progress.percent}%"></div></div>
          <p class="muted small">Пройдено ${c.progress.done} из ${c.progress.total} · ${c.progress.percent}%</p>
          <a class="btn btn-block" href="/learn/${c.slug}">${c.progress.done ? "Продолжить" : "Начать"}</a>
        </div>
      </div>`)}</div>` : html`<div class="empty">У вас пока нет курсов. <a href="/">Выбрать курс</a></div>`}

    ${requests.length ? html`
      <h2>Заявки на покупку</h2>
      <table class="table">
        <tr><th>Курс</th><th>Дата</th><th>Статус</th></tr>
        ${requests.map((r) => html`<tr><td><a href="/course/${r.slug}">${r.title}</a></td><td>${ruDate(r.created_at)}</td>
          <td>${{ new: "Ожидает подтверждения", approved: "Доступ открыт", rejected: "Отклонена" }[r.status]}</td></tr>`)}
      </table>` : ""}

    ${others.length ? html`<h2>Другие курсы</h2><ul>${others.map((c) => html`<li><a href="/course/${c.slug}">${c.title}</a> — ${price(c)}</li>`)}</ul>` : ""}

    <h2>Профиль</h2>
    <div class="cols">
      <form method="post" action="/cabinet/profile" class="form box">
        ${csrfField(csrf)}
        <h3>Имя</h3>
        <label>Как к вам обращаться<input name="name" value="${user.name}" maxlength="80"></label>
        <button class="btn">Сохранить</button>
      </form>
      <form method="post" action="/cabinet/password" class="form box">
        ${csrfField(csrf)}
        <h3>Смена пароля</h3>
        <label>Текущий пароль<input name="current" type="password" required autocomplete="current-password"></label>
        <label>Новый пароль<input name="password" type="password" minlength="8" required autocomplete="new-password"></label>
        <button class="btn">Сменить пароль</button>
        <p class="muted small">После смены пароля все остальные устройства выйдут из аккаунта.</p>
      </form>
    </div>`;
}

// ---------- Плеер урока ----------
function learn({ course, modules, lesson, embed, done, access, csrf, user, prev, next, progress }) {
  return html`
    <div class="learn">
      <aside class="side">
        <a class="muted small" href="/course/${course.slug}">← ${course.title}</a>
        ${access ? html`<div class="progress"><div style="width:${progress.percent}%"></div></div>
          <p class="muted small">Пройдено ${progress.done} из ${progress.total}</p>` : ""}
        <details class="side-list" open>
          <summary>Программа курса</summary>
          ${modules.map((m, i) => html`
            <div class="side-mod">${i + 1}. ${m.title}</div>
            <ul>${m.lessons.map((l) => {
              const open = access || l.is_free;
              return html`<li class="${l.id === lesson.id ? "cur" : ""} ${done.has(l.id) ? "done" : ""}">
                ${open ? html`<a href="/learn/${course.slug}/${l.id}">${l.title}</a>` : html`<span class="muted">🔒 ${l.title}</span>`}</li>`;
            })}</ul>`)}
        </details>
      </aside>
      <article class="lesson">
        <h1>${lesson.title}</h1>
        ${embed ? html`
          <div class="player">
            ${embed.type === "file"
              ? html`<video src="${embed.src}" controls controlsList="nodownload" playsinline></video>`
              : html`<iframe src="${embed.src}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>`}
            ${user ? html`<div class="watermark" aria-hidden="true">${user.email}</div>` : ""}
          </div>` : ""}
        ${lesson.body ? html`<div class="text">${markdown(lesson.body)}</div>` : ""}
        <div class="lesson-nav">
          ${prev ? html`<a class="btn btn-ghost" href="/learn/${course.slug}/${prev.id}">← Назад</a>` : html`<span></span>`}
          ${access ? html`
            <form method="post" action="/learn/${course.slug}/${lesson.id}/done" class="inline">
              ${csrfField(csrf)}
              <input type="hidden" name="done" value="${done.has(lesson.id) ? "0" : "1"}">
              <input type="hidden" name="go" value="${next && !done.has(lesson.id) ? next.id : ""}">
              <button class="btn ${done.has(lesson.id) ? "btn-ghost" : ""}">${done.has(lesson.id) ? "✓ Пройден" : next ? "Пройден, дальше →" : "Отметить пройденным"}</button>
            </form>` : html`<a class="btn" href="/course/${course.slug}">Купить полный курс</a>`}
          ${next ? html`<a class="btn btn-ghost" href="/learn/${course.slug}/${next.id}">Далее →</a>` : html`<span></span>`}
        </div>
      </article>
    </div>`;
}

function message(title, text, link) {
  return html`<div class="auth center"><h1>${title}</h1><p>${text}</p>${link ? html`<p><a class="btn" href="${link.href}">${link.text}</a></p>` : ""}</div>`;
}

module.exports = { layout, csrfField, catalog, coursePage, authForm, resetForm, cabinet, learn, message, price, cover, lessonCount, SITE };
