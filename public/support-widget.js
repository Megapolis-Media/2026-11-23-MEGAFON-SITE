const widget = document.querySelector('.footer-studio megapolis-support');

await customElements.whenDefined('megapolis-support');

const footerStyles = new CSSStyleSheet();
footerStyles.replaceSync(`
  :host {
    --green: #17111d;
    --footer-accent: #f9edf4;
  }

  .widget {
    --panel-side: max(24px, env(safe-area-inset-right));
    --panel-bottom: max(24px, env(safe-area-inset-bottom));
    position: static;
    display: block;
    width: auto;
  }

  .launcher {
    display: inline-flex;
    background: var(--footer-accent);
    color: var(--green);
  }
  .launcher:hover { background: #f7e4ef; }
  .primary { color: var(--footer-accent); }
  .text-action { color: var(--green); }
  .launcher:focus-visible { outline-color: var(--footer-accent); }

  .chat-panel {
    position: fixed;
    z-index: 1000;
    inset-inline-end: var(--panel-side);
    bottom: calc(var(--panel-bottom) + 64px);
    width: min(404px, calc(100% - var(--panel-side) - 24px));
    max-height: calc(100dvh - var(--panel-bottom) - 76px);
  }

  @media (max-width: 600px) {
    .widget {
      --panel-side: max(10px, env(safe-area-inset-right));
      --panel-bottom: max(12px, env(safe-area-inset-bottom));
    }
    .chat-panel {
      width: calc(100% - var(--panel-side) - max(10px, env(safe-area-inset-left)));
    }
  }

  @media (max-height: 420px) {
    .chat-panel {
      bottom: var(--panel-bottom);
      max-height: calc(100dvh - var(--panel-bottom) - 12px);
    }
  }
`);

widget.shadowRoot.adoptedStyleSheets = [...widget.shadowRoot.adoptedStyleSheets, footerStyles];
widget.hidden = false;
