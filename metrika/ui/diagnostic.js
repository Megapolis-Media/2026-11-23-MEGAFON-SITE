function report(state) {
  parent.postMessage({ type: 'metrika-check', state, id }, '*');
}
window.ym = function () { (window.ym.a ||= []).push(arguments); };
window.ym.l = Date.now();
const script = document.createElement('script');
script.src = 'https://mc.yandex.ru/metrika/tag.js';
script.async = true;
let ready = false;
let loaded = false;
document.addEventListener(`yacounter${id}inited`, () => {
  ready = true;
  report('ready');
}, { once: true });
script.onload = () => { loaded = true; if (!ready) report('loaded'); };
script.onerror = () => report('blocked');
window.ym(id, 'init', {
  defer: true, triggerEvent: true, disableYtm: true, webvisor: false,
  accurateTrackBounce: false, clickmap: false, trackLinks: false,
});
document.head.append(script);
setTimeout(() => { if (!ready) report(loaded ? 'init-timeout' : 'load-timeout'); }, 10000);
