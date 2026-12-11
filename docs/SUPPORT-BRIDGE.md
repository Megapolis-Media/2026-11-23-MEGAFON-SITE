# Megapolis Support для МегаФон Радио

Страница загружает штатный виджет с `https://help.megapolis.media/websites/widget/v1.js`. Nginx сервиса `web` передаёт `/support-api/*` и `/.well-known/support-bridge.json` в отдельный контейнер `support-adapter`. Порт адаптера доступен только в сети Compose. В `support/src/app.js` используется официальный Fastify-адаптер из `products/websites/examples/site-adapter` платформы. Сайт работает в гостевом режиме, браузер хранит сессию в HttpOnly cookie. На HTTPS действуют флаги Secure и SameSite=Lax. Origin и ключ берутся из серверной конфигурации.

Кнопка штатного виджета находится в `#footer` рядом с логотипом «Мегаполис Медиа». `public/support-widget.js` меняет только расположение и тему штатного Shadow DOM. Окно чата и его поля, история и восстановление остаются частью виджета платформы.

## Локальная проверка

```sh
docker compose up --build -d
```

Откройте `http://127.0.0.1:4173`. Без ключа главная и `/experience` работают, а API поддержки возвращает `503 SUPPORT_NOT_CONFIGURED`. Чтобы проверить регистрацию, гостевую переписку и восстановление, запустите отдельный Compose-проект с mock. Остановите предыдущий Compose-проект или задайте другой `WEB_PORT` перед запуском. Открывайте именно `127.0.0.1`, поскольку `localhost` — другой origin.

```sh
docker compose -p megafonradio-support-test -f compose.yaml -f support/test/compose.yaml up --build -d --wait
docker compose -p megafonradio-support-test -f compose.yaml -f support/test/compose.yaml exec -T support-adapter npm run register
docker compose -p megafonradio-support-test -f compose.yaml -f support/test/compose.yaml down
```

В чате можно отправить обращение с вымышленным email, получить ответ mock-оператора, перезагрузить страницу и восстановить историю по коду из другого профиля браузера. Тестовый Compose передаёт запросы только локальному mock. Штатный JS-виджет загружается с платформы.

Для проверки без Docker установите зависимости командой `npm --prefix support ci` и запустите три блока в отдельных сеансах PowerShell из корня проекта.

```powershell
# Изолированный mock
$env:SITE_ORIGIN='http://127.0.0.1:4186'
$env:PROBE_URL=$env:SITE_ORIGIN
$env:MOCK_HOST='127.0.0.1'
$env:MOCK_PORT='4318'
node support/test/mock-platform.mjs

# Адаптер с тестовой конфигурацией
$env:SUPPORT_SITE_ORIGIN='http://127.0.0.1:4186'
$env:SUPPORT_API_URL='http://127.0.0.1:4318/websites'
$env:SUPPORT_API_KEY='megafonradio-local-fixture-key'
$env:SITE_HOST='127.0.0.1'
$env:SITE_PORT='4418'
node support/src/start.js

# Статический сайт и прокси на одном origin
$env:PORT='4186'
$env:LOCAL_SUPPORT_PORT='4418'
node scripts/serve.mjs public
```

Для регистрации в mock после запуска всех трёх процессов выполните `node support/src/register.js` с теми же переменными `SUPPORT_*`, что у адаптера.

```sh
npm test
npm run build
npm --prefix support ci
npm --prefix support test
```

## Параметры выпуска

Храните конфигурацию только в серверном окружении или закрытом env-файле. В коммит идёт [пустой пример](../.env.example).

| Переменная | Значение при выпуске |
|---|---|
| `SUPPORT_API_URL` | `https://help.megapolis.media/websites` |
| `SUPPORT_SITE_ORIGIN` | `https://megafonradio.ru` |
| `SUPPORT_SITE_NAME` | `МегаФон Радио` |
| `SUPPORT_API_KEY` | Отдельный ключ для этого сайта, выданный администратором платформы |
| `WEB_PORT` | Loopback-порт, на который настроен внешний Nginx. Для текущей схемы `18177` |

После одобренной выкладки коммита из `master` внешний Nginx должен передавать исходный `Host`, оба маршрута поддержки и запросы к статическим страницам на `web`. На каноническом origin проверочный маршрут должен быть доступен платформе по HTTPS без перенаправления. Прежний поддомен может отдельно обслуживать страницы, но его origin не зарегистрирован для этой конфигурации моста.

```sh
docker compose up --build -d --wait
docker compose exec -T support-adapter npm run register
```

Регистрация выполняет идемпотентный `POST https://help.megapolis.media/websites/api/v1/register`. Команда подтверждает точный origin, `status: healthy` и заполненный `verifiedAt`. После регистрации проверьте реальное гостевое обращение, ответ оператора и восстановление истории в новом профиле браузера.
