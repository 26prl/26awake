"use strict";
// Точка входа для хостинга (cPanel «Setup Node.js App» / Passenger и любой другой): читает настройки из файла .env
// рядом с сайтом (если он есть) и запускает сервер. Локально можно запускать и так: node app.js
const fs = require("node:fs");
const path = require("node:path");

const envFile = path.join(__dirname, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
}
if (process.env.DOMAIN && !process.env.BASE_URL) process.env.BASE_URL = `https://${process.env.DOMAIN}`;

const server = require("./server");
if (!server.cli(process.argv.slice(2))) server.start();
