"use strict";
// Страницы админки.
const { html, raw, rub, ruDate } = require("./lib");
const { csrfField, lessonCount } = require("./views");

function tabs(active) {
  const t = [["/admin", "Заявки"], ["/admin/courses", "Курсы"], ["/admin/users", "Ученики"]];
  return html`<nav class="tabs">${t.map(([href, name]) => html`<a href="${href}" class="${active === href ? "on" : ""}">${name}</a>`)}</nav>`;
}

const post = (csrf, action, label, { cls = "btn btn-sm", confirm, fields = {} } = {}) => html`
  <form method="post" action="${action}" class="inline" ${confirm ? raw(`onsubmit="return confirm('${confirm.replace(/['"\\]/g, "")}')"`) : ""}>
    ${csrfField(csrf)}${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
    <button class="${cls}">${label}</button></form>`;

function dashboard({ csrf, stats, requests }) {
  return html`
    <h1>Админка</h1>${tabs("/admin")}
    <div class="stats">
      <div><b>${stats.users}</b><span>учеников</span></div>
      <div><b>${stats.enrollments}</b><span>доступов</span></div>
      <div><b>${stats.pending}</b><span>новых заявок</span></div>
      <div><b>${stats.courses}</b><span>курсов</span></div>
    </div>
    <h2>Новые заявки на покупку</h2>
    ${requests.length ? html`<table class="table">
      <tr><th>Дата</th><th>Ученик</th><th>Контакт</th><th>Курс</th><th>Цена</th><th></th></tr>
      ${requests.map((r) => html`<tr>
        <td>${ruDate(r.created_at)}</td>
        <td>${r.name ? html`${r.name}<br>` : ""}<span class="muted small">${r.email}</span></td>
        <td>${r.contact}</td><td>${r.title}</td><td>${rub(r.price)}</td>
        <td class="nowrap">${post(csrf, `/admin/requests/${r.id}/approve`, "Открыть доступ")}
          ${post(csrf, `/admin/requests/${r.id}/reject`, "Отклонить", { cls: "btn btn-sm btn-ghost" })}</td></tr>`)}
    </table>` : html`<div class="empty">Новых заявок нет.</div>`}
    <p class="muted small">Пока онлайн-оплата не подключена: ученик нажимает «Купить», вы получаете заявку, принимаете оплату
      (перевод, счёт) и открываете доступ кнопкой выше.</p>`;
}

function courses({ csrf, list }) {
  return html`
    <h1>Курсы</h1>${tabs("/admin/courses")}
    ${list.length ? html`<table class="table">
      <tr><th>Курс</th><th>Адрес</th><th>Цена</th><th>Уроков</th><th>Учеников</th><th>Статус</th></tr>
      ${list.map((c) => html`<tr>
        <td><a href="/admin/courses/${c.id}">${c.title}</a></td><td class="muted">/course/${c.slug}</td>
        <td>${c.price ? rub(c.price) : "бесплатно"}</td><td>${c.lessons}</td><td>${c.students}</td>
        <td>${c.published ? "Опубликован" : html`<span class="muted">Черновик</span>`}</td></tr>`)}
    </table>` : html`<div class="empty">Курсов пока нет.</div>`}
    <h2>Новый курс</h2>
    <form method="post" action="/admin/courses" class="form box narrow">
      ${csrfField(csrf)}
      <label>Название<input name="title" required maxlength="200"></label>
      <label>Адрес страницы <span class="muted">(латиница, цифры и дефис: /course/<b>my-course</b>)</span>
        <input name="slug" required pattern="[a-z0-9\\-]{2,60}"></label>
      <button class="btn">Создать</button>
    </form>`;
}

function courseEdit({ csrf, course, modules }) {
  return html`
    <p><a href="/admin/courses">← Все курсы</a></p>
    <h1>${course.title}</h1>
    <p><a href="/course/${course.slug}" target="_blank">Открыть страницу курса ↗</a></p>
    <form method="post" action="/admin/courses/${course.id}" class="form box">
      ${csrfField(csrf)}
      <div class="cols">
        <label>Название<input name="title" value="${course.title}" required maxlength="200"></label>
        <label>Адрес (slug)<input name="slug" value="${course.slug}" required pattern="[a-z0-9\\-]{2,60}"></label>
      </div>
      <label>Подзаголовок<input name="subtitle" value="${course.subtitle}" maxlength="300"></label>
      <div class="cols">
        <label>Цена, ₽ <span class="muted">(0 — бесплатный)</span><input name="price" type="number" min="0" value="${course.price}"></label>
        <label>Старая цена, ₽ <span class="muted">(зачёркнутая, необязательно)</span><input name="old_price" type="number" min="0" value="${course.old_price || ""}"></label>
      </div>
      <label>Обложка — ссылка на картинку <span class="muted">(необязательно)</span><input name="cover" value="${course.cover}" placeholder="https://…"></label>
      <label>Описание <span class="muted">(Markdown: ## заголовок, **жирный**, - список, [ссылка](https://…))</span>
        <textarea name="description" rows="10">${course.description}</textarea></label>
      <label>Как оплатить <span class="muted">(показывается ученику после заявки: реквизиты, Telegram для связи…)</span>
        <textarea name="pay_note" rows="4">${course.pay_note}</textarea></label>
      <label class="check"><input type="checkbox" name="published" value="1" ${course.published ? raw("checked") : ""}> Опубликован (виден в каталоге)</label>
      <button class="btn">Сохранить курс</button>
    </form>

    <h2>Программа</h2>
    ${modules.map((m, i) => html`
      <div class="box mod">
        <div class="mod-head">
          <form method="post" action="/admin/modules/${m.id}" class="inline grow">${csrfField(csrf)}
            <b>Модуль ${i + 1}.</b> <input name="title" value="${m.title}" required> <button class="btn btn-sm btn-ghost">Переименовать</button></form>
          ${post(csrf, `/admin/modules/${m.id}/move`, "↑", { cls: "btn btn-sm btn-ghost", fields: { dir: "up" } })}
          ${post(csrf, `/admin/modules/${m.id}/move`, "↓", { cls: "btn btn-sm btn-ghost", fields: { dir: "down" } })}
          ${post(csrf, `/admin/modules/${m.id}/delete`, "Удалить", { cls: "btn btn-sm btn-danger", confirm: "Удалить модуль вместе с уроками?" })}
        </div>
        <ol class="lessons">
          ${m.lessons.map((l) => html`<li>
            <a href="/admin/lessons/${l.id}">${l.title}</a>
            ${l.is_free ? html`<span class="badge badge-free">бесплатно</span>` : ""}
            ${l.video_url ? "" : html`<span class="badge">нет видео</span>`}
            <span class="right">
              ${post(csrf, `/admin/lessons/${l.id}/move`, "↑", { cls: "btn btn-xs btn-ghost", fields: { dir: "up" } })}
              ${post(csrf, `/admin/lessons/${l.id}/move`, "↓", { cls: "btn btn-xs btn-ghost", fields: { dir: "down" } })}
            </span></li>`)}
        </ol>
        <form method="post" action="/admin/modules/${m.id}/lessons" class="inline">${csrfField(csrf)}
          <input name="title" placeholder="Название нового урока" required> <button class="btn btn-sm">+ Урок</button></form>
      </div>`)}
    <form method="post" action="/admin/courses/${course.id}/modules" class="inline box">${csrfField(csrf)}
      <input name="title" placeholder="Название нового модуля" required> <button class="btn btn-sm">+ Модуль</button></form>

    <h2 class="danger-zone">Удаление</h2>
    ${post(csrf, `/admin/courses/${course.id}/delete`, "Удалить курс целиком", { cls: "btn btn-danger", confirm: "Удалить курс, все уроки, доступы и прогресс учеников? Это нельзя отменить." })}`;
}

function lessonEdit({ csrf, lesson, course }) {
  return html`
    <p><a href="/admin/courses/${course.id}">← ${course.title}</a></p>
    <h1>Урок: ${lesson.title}</h1>
    <p><a href="/learn/${course.slug}/${lesson.id}" target="_blank">Посмотреть как ученик ↗</a></p>
    <form method="post" action="/admin/lessons/${lesson.id}" class="form box">
      ${csrfField(csrf)}
      <div class="cols">
        <label>Название<input name="title" value="${lesson.title}" required maxlength="200"></label>
        <label>Длительность <span class="muted">(например «12 мин»)</span><input name="duration" value="${lesson.duration}" maxlength="40"></label>
      </div>
      <label>Видео — ссылка или код вставки
        <span class="muted">(ID видео из Bunny Stream, ссылка на плеер Bunny, YouTube, Vimeo, Kinescope, Rutube, VK Видео, .mp4 или &lt;iframe&gt;)</span>
        <input name="video_url" value="${lesson.video_url}" placeholder="ID видео в Bunny Stream, например 0b1c2d3e-…"></label>
      <label>Текст урока, задания, материалы <span class="muted">(Markdown; ссылки на файлы: [Конспект](https://…))</span>
        <textarea name="body" rows="14">${lesson.body}</textarea></label>
      <label class="check"><input type="checkbox" name="is_free" value="1" ${lesson.is_free ? raw("checked") : ""}> Бесплатный урок (открыт всем, для знакомства с курсом)</label>
      <button class="btn">Сохранить урок</button>
    </form>
    ${post(csrf, `/admin/lessons/${lesson.id}/delete`, "Удалить урок", { cls: "btn btn-danger", confirm: "Удалить урок?" })}`;
}

function users({ csrf, list, courses, q, resetLink }) {
  return html`
    <h1>Ученики</h1>${tabs("/admin/users")}
    ${resetLink ? html`<div class="flash flash-ok">Ссылка для сброса пароля (действует 24 часа), отправьте её ученику:
      <code class="copy">${resetLink}</code></div>` : ""}
    <form method="get" action="/admin/users" class="inline"><input name="q" value="${q}" placeholder="Поиск по email или имени"> <button class="btn btn-sm">Найти</button></form>
    <table class="table">
      <tr><th>Ученик</th><th>Регистрация</th><th>Курсы</th><th>Выдать доступ</th><th></th></tr>
      ${list.map((u) => html`<tr>
        <td>${u.name}${u.is_admin ? html` <span class="badge">админ</span>` : ""}<br><span class="muted small">${u.email}</span></td>
        <td class="nowrap">${ruDate(u.created_at)}</td>
        <td>${u.courses.length ? u.courses.map((c) => html`<div class="nowrap">${c.title}
          ${post(csrf, `/admin/users/${u.id}/revoke`, "×", { cls: "btn btn-xs btn-ghost", fields: { course_id: c.id }, confirm: "Забрать доступ к курсу?" })}</div>`) : html`<span class="muted">—</span>`}</td>
        <td>${courses.filter((c) => !u.courses.some((x) => x.id === c.id)).length ? html`
          <form method="post" action="/admin/users/${u.id}/grant" class="inline">${csrfField(csrf)}
            <select name="course_id">${courses.filter((c) => !u.courses.some((x) => x.id === c.id)).map((c) => html`<option value="${c.id}">${c.title}</option>`)}</select>
            <button class="btn btn-xs">Выдать</button></form>` : ""}</td>
        <td>${post(csrf, `/admin/users/${u.id}/reset`, "Сброс пароля", { cls: "btn btn-xs btn-ghost" })}</td></tr>`)}
    </table>
    ${list.length ? "" : html`<div class="empty">Никого не найдено.</div>`}`;
}

module.exports = { dashboard, courses, courseEdit, lessonEdit, users, lessonCount };
