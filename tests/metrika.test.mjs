import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { importSnippet, validateSettings } from '../metrika/settings.mjs';

test('standard snippets agree across init, tag.js and noscript; only allowlisted data is read', () => {
  const snippet = `<script src="https://mc.yandex.ru/metrika/tag.js?id=12345678&amp;x=2"></script>
    <script>ym(12345678, 'init', {ssr:true, webvisor:true, trackLinks:true});</script>
    <noscript><img src="https://mc.yandex.ru/watch/12345678"></noscript>`;
  assert.deepEqual(importSnippet(snippet), { id: '12345678', webvisor: true });
  assert.deepEqual(importSnippet('/watch/12345678'), { id: '12345678', webvisor: false });
  assert.deepEqual(importSnippet('https://mc.yandex.ru/metrika/tag.js?id=12345678'), { id: '12345678', webvisor: false });
  assert.deepEqual(importSnippet(`ym(12345678, 'init', {params: {webvisor: true}, webvisor: false});`), { id: '12345678', webvisor: false });
  assert.throws(() => importSnippet(' '), /непустой/);
  assert.throws(() => importSnippet('not a snippet'), /не найден/);
  assert.throws(() => importSnippet('ym(12345678, "init", {webvisor: true'), /повреждены/);
  assert.throws(() => importSnippet('ym(12345678, "init", {webvisor: what()});'), /true или false/);
  assert.throws(() => importSnippet(snippet + ' https://mc.yandex.ru/watch/12345679'), /разные номера/);
  assert.throws(() => importSnippet(snippet + ` ym(12345678, 'init', {webvisor:false});`), /разные настройки/);
});

test('configuration requires a safe number when enabled', () => {
  assert.throws(() => validateSettings({ id: '', enabled: true, webvisor: false }));
  assert.throws(() => validateSettings({ id: '123evil', enabled: false, webvisor: false }));
  assert.deepEqual(validateSettings({ id: '12345678', enabled: false, webvisor: true, script: 'ignored' }),
    { id: '12345678', enabled: false, webvisor: true });
});

test('public loader only initializes once on production and skips disabled and preview', async () => {
  const script = await readFile(new URL('../public/metrika.js', import.meta.url), 'utf8');
  async function simulate(origin, search, enabled) {
    const scripts = [];
    let fetches = 0;
    const window = {};
    window.top = window;
    const env = {
      window, URLSearchParams, location: { origin, search },
      fetch: async () => {
        fetches++;
        return {ok:true, json:async () => ({ id: '12345678', enabled, webvisor: true })};
      },
      document: {
        head: { append: element => scripts.push(element) },
        createElement: () => ({ dataset: {} }),
        querySelector: () => scripts[0],
      },
    };
    runInNewContext(`{ ${script} }`, env);
    runInNewContext(`{ ${script} }`, env);
    await new Promise(resolve => setImmediate(resolve));
    return { scripts, fetches, ym: window.ym };
  }
  const live = await simulate('https://megafonradio.ru', '', true);
  assert.equal(live.scripts.length, 1);
  assert.equal(live.scripts[0].src, 'https://mc.yandex.ru/metrika/tag.js');
  assert.equal(live.ym.a.length, 1);
  assert.equal(live.ym.a[0][0], 12345678);
  assert.equal(live.ym.a[0][2].webvisor, true);
  assert.equal((await simulate('https://megafonradio.ru', '', false)).scripts.length, 0);
  assert.equal((await simulate('http://127.0.0.1:4173', '', true)).fetches, 0);
  assert.equal((await simulate('https://megafonradio.ru', '?preview', true)).fetches, 0);
});
