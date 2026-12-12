const canonical = 'https://megafonradio.ru';
const counterId = /^[1-9][0-9]{0,14}$/;
const preview = new URLSearchParams(location.search).has('preview');

if (location.origin === canonical && window.top === window && !preview) {
  void fetch('/metrika-config.json', { cache: 'no-store' }).then(async (response) => {
    if (!response.ok) return;
    const config = await response.json();
    if (config.enabled !== true || typeof config.id !== 'string' || !counterId.test(config.id)) return;
    if (window.ym || document.querySelector('script[data-radio-metrika]')) return;
    window.ym = function () { (window.ym.a ||= []).push(arguments); };
    window.ym.l = Date.now();
    window.ym(Number(config.id), 'init', {
      webvisor: config.webvisor === true,
      clickmap: true,
      trackLinks: true,
      accurateTrackBounce: true,
      disableYtm: true,
    });
    const script = document.createElement('script');
    script.src = 'https://mc.yandex.ru/metrika/tag.js';
    script.async = true;
    script.dataset.radioMetrika = '';
    document.head.append(script);
  }).catch(() => {});
}
