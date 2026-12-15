"use strict";
// Демо-данные для черновика: администратор и курс-пример. Запуск: npm run seed
const { one, run, tx } = require("./db");
const { hashPassword } = require("./lib");

module.exports = function seed() {
  tx(() => {
    if (!one("SELECT 1 FROM users WHERE email = 'admin@example.com'"))
      run("INSERT INTO users (email, name, pass, is_admin) VALUES ('admin@example.com', 'Автор курса', ?, 1)", hashPassword("admin12345"));
    if (one("SELECT 1 FROM courses WHERE slug = 'demo'")) return;
    const { lastInsertRowid: cid } = run(`INSERT INTO courses (slug, title, subtitle, description, price, old_price, pay_note, published)
      VALUES ('demo', 'Название вашего курса', 'Короткое обещание: чему научится ученик за 4 недели', ?, 4990, 7990, ?, 1)`,
    `## Для кого этот курс
- для новичков, которые хотят разобраться с нуля
- для тех, кто пробовал сам, но бросил

## Что вы получите
- **12 видеоуроков** с практикой
- конспекты и чек-листы к каждому уроку
- доступ навсегда, смотрите в удобном темпе

## Об авторе
Пара слов о себе и своём опыте. Этот текст редактируется в админке.`,
    `Переведите **4 990 ₽** по номеру +7 900 000-00-00 (Т-Банк) и пришлите чек в Telegram [@username](https://t.me/username).
Доступ откроется в течение пары часов.`);
    const plan = [
      ["Введение", [["Знакомство и план курса", "5 мин", 1], ["Как проходить курс", "4 мин", 1]]],
      ["Основы", [["Первый урок по теме", "18 мин", 0], ["Второй урок по теме", "22 мин", 0], ["Практика", "15 мин", 0]]],
      ["Продвинутый уровень", [["Разбор частых ошибок", "20 мин", 0], ["Итоговый проект", "30 мин", 0]]],
    ];
    plan.forEach(([title, lessons], mi) => {
      const { lastInsertRowid: mid } = run("INSERT INTO modules (course_id, title, position) VALUES (?, ?, ?)", cid, title, mi);
      lessons.forEach(([t, d, free], li) => run(`INSERT INTO lessons (module_id, title, duration, is_free, position, video_url, body) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        mid, t, d, free, li, "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
        `Текст урока: ключевые мысли, задание и материалы.\n\n## Задание\n1. Посмотрите видео\n2. Выполните упражнение\n\n[Скачать конспект (PDF)](https://example.com/notes.pdf)`));
    });
  });
  console.log("Готово: курс /course/demo и администратор admin@example.com / admin12345 (смените пароль в кабинете!).");
};
