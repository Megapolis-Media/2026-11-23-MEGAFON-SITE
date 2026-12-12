import { importSnippet } from './settings.mjs';

const form = document.querySelector('#metrika-settings');
const id = document.querySelector('#counter');
const enabled = document.querySelector('#enabled');
const webvisor = document.querySelector('#webvisor');
const file = document.querySelector('#snippet');
const save = document.querySelector('#save');
const check = document.querySelector('#check');
const dashboard = document.querySelector('#dashboard');
const status = document.querySelector('#status');
const importStatus = document.querySelector('#import-status');
let saved;
let frame;
let timer;

function message(element, text, error = false) {
  element.textContent = text;
  element.toggleAttribute('data-error', error);
}

async function request(options) {
  const response = await fetch('/admin/metrika/settings', options);
  if (response.status === 401) window.location.replace('/admin/metrika/');
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

function update(settings) {
  saved = settings;
  id.value = settings.id;
  enabled.checked = settings.enabled;
  webvisor.checked = settings.webvisor;
  save.disabled = false;
  check.disabled = !settings.enabled;
  dashboard.hidden = !settings.id;
  if (settings.id) dashboard.href = 'https://metrika.yandex.ru/dashboard?id=' + settings.id;
}

file.addEventListener('change', async () => {
  const selected = file.files[0];
  if (!selected) return;
  try {
    if (selected.size > 65536) throw new Error('Файл должен быть не больше 64 КБ.');
    const result = importSnippet(await selected.text());
    if (file.files[0] !== selected) return;
    id.value = result.id;
    webvisor.checked = result.webvisor;
    message(importStatus, `Найден счётчик №${result.id}. Вебвизор: ${result.webvisor ? 'включён' : 'выключен'}.`);
  } catch (error) {
    if (file.files[0] === selected) message(importStatus, error.message, true);
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  save.disabled = true;
  try {
    update(await request({
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id.value.trim(), enabled: enabled.checked, webvisor: webvisor.checked }),
    }));
    message(status, 'Настройки сохранены.');
    message(importStatus, '');
    file.value = '';
  } catch (error) { message(status, error.message, true); }
  finally { save.disabled = false; }
});

function finishCheck(text, error) {
  clearTimeout(timer);
  frame?.remove();
  frame = undefined;
  check.disabled = !saved.enabled;
  save.disabled = false;
  message(status, text, error);
}

check.addEventListener('click', () => {
  check.disabled = true;
  save.disabled = true;
  message(status, `Проверяем сохранённый счётчик №${saved.id} без отправки визита…`);
  frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'Проверка Яндекс.Метрики';
  frame.src = '/admin/metrika/check';
  document.body.append(frame);
  timer = setTimeout(() => finishCheck(`№${saved.id} · Диагностика не ответила за 13 секунд.`, true), 13000);
});

window.addEventListener('message', (event) => {
  if (!frame || event.origin !== 'null' || event.source !== frame.contentWindow ||
      event.data?.type !== 'metrika-check' || String(event.data.id) !== saved.id) return;
  const prefix = `№${saved.id} · `;
  switch (event.data.state) {
    case 'ready': finishCheck(prefix + 'Скрипт загружен, счётчик инициализирован. Отчёты проверяются в кабинете.'); break;
    case 'loaded': message(status, prefix + 'Скрипт загружен. Ждём инициализацию…'); break;
    case 'blocked': finishCheck(prefix + 'Браузер заблокировал загрузку скрипта или Яндекс недоступен.', true); break;
    case 'load-timeout': finishCheck(prefix + 'Скрипт Яндекса не загрузился за 10 секунд.', true); break;
    case 'init-timeout': finishCheck(prefix + 'Скрипт загружен, но сигнал готовности не получен в режиме без визитов.', true); break;
  }
});

request().then(update).catch(error => message(status, error.message, true));
