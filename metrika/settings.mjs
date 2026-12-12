export const counterId = /^[1-9][0-9]{0,14}$/;
export const emptySettings = { id: '', enabled: false, webvisor: false };

export function validateSettings(value) {
  const { id, enabled, webvisor } = value ?? {};
  if (typeof id !== 'string' || (id ? !counterId.test(id) : enabled !== false)) {
    throw new Error('Укажите номер счётчика цифрами.');
  }
  if (typeof enabled !== 'boolean' || typeof webvisor !== 'boolean') {
    throw new Error('Некорректные параметры счётчика.');
  }
  return { id, enabled, webvisor };
}

function webvisorOptions(options) {
  const body = options.match(/^,\s*\{([^]*)\}\s*\)$/)?.[1];
  if (options === ')') return [];
  if (body === undefined) throw new Error('В файле повреждены параметры init.');
  const stack = [];
  const opening = { '}': '{', ')': '(', ']': '[' };
  const entries = [];
  let start = 0;
  for (const token of body.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}()[\],'"\x60]/g)) {
    const symbol = token[0];
    if (symbol.length > 1) continue;
    if ('{(['.includes(symbol)) stack.push(symbol);
    else if ('})]'.includes(symbol)) {
      if (stack.pop() !== opening[symbol]) throw new Error('В файле повреждены параметры init.');
    } else if (symbol === ',' && !stack.length) {
      entries.push(body.slice(start, token.index));
      start = token.index + 1;
    } else if (symbol !== ',') throw new Error('В файле повреждены параметры init.');
  }
  if (stack.length) throw new Error('В файле повреждены параметры init.');
  entries.push(body.slice(start));
  return entries.flatMap((entry) => {
    const match = entry.match(/^\s*(?:webvisor|"webvisor"|'webvisor')\s*:\s*([^]*)$/);
    if (!match) return [];
    const value = match[1].trim();
    if (value !== 'true' && value !== 'false') throw new Error('Вебвизор должен быть задан как true или false.');
    return [value === 'true'];
  });
}

export function importSnippet(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 65536) {
    throw new Error('Выберите непустой TXT-файл размером до 64 КБ.');
  }
  const ids = new Set();
  const flags = new Set();
  const addId = (id) => {
    if (!counterId.test(id ?? '')) throw new Error('В файле повреждён номер счётчика.');
    ids.add(id);
  };
  for (const match of text.matchAll(/\bym\s*\(\s*([^,\r\n]+)\s*,\s*(['"])init\2([^]*?)(?=;|<\/script\s*>|$)/gi)) {
    addId(match[1].trim());
    for (const value of webvisorOptions(match[3].trim())) flags.add(value);
  }
  for (const match of text.matchAll(/(?:https?:)?\/\/mc\.yandex\.(?:ru|com)\/(?:metrika\/tag\.js\?[^\s"'<>]+|watch\/[^\s"'<>]*)/gi)) {
    const url = new URL(match[0].replace(/^\/\//, 'https://').replaceAll('&amp;', '&'));
    if (url.pathname === '/metrika/tag.js') {
      for (const id of url.searchParams.getAll('id')) addId(id);
    } else addId(url.pathname.slice('/watch/'.length));
  }
  for (const match of text.matchAll(/(?:^|[\s"'])\/watch\/([^\s"'<>?#]*)/gi)) addId(match[1]);
  if (!ids.size) throw new Error('Номер не найден. Загрузите стандартный сниппет Яндекс.Метрики.');
  if (ids.size !== 1) throw new Error('В файле указаны разные номера счётчиков.');
  if (flags.size > 1) throw new Error('В файле указаны разные настройки Вебвизора.');
  return { id: ids.values().next().value, webvisor: flags.values().next().value ?? false };
}
