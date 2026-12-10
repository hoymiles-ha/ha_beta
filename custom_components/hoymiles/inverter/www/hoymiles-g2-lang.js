/**
 * The language switch of the micro-inverter dashboards.
 *
 * A second `<select>` in the Home Assistant toolbar, next to - and deliberately
 * *separate from* - the region switch in `hoymiles-g2-region.js`.
 *
 * Why a duplicate of the storage package's `hoymiles-lang.js`: that file is only
 * injected when a *storage* entry is set up, so on an installation that runs
 * micro inverters alone the toolbar got the region dropdown and nothing else,
 * which reads as one combined "language & time zone" control.  The two settings
 * also mean genuinely different things - the language is a per-browser reading
 * preference, the region is a per-device fact stored in the config entry - so
 * they should never share a widget.
 *
 * When the storage package *is* present its switch is reused instead of adding a
 * second identical control, and this module simply steps aside.
 *
 * The choice is not stored here: `window.HoymilesG2I18n` owns the
 * `localStorage` key and the `hoymiles-language` event, so this file only builds
 * the control and calls into that module.  See `hoymiles-g2-i18n.js`.
 */

(() => {
  const SELECT_CLASS = "hm-g2-lang-switch";
  /* The storage package's switch.  Present means the reader already has a
     language control, and two of them would just be confusing. */
  const FOREIGN_SELECT_CLASS = "hm-lang-switch";
  const STYLE_ID = "hm-g2-lang-switch-style";
  const LANG_EVENT = "hoymiles-language";

  /** The i18n module, or `null` while it has not been evaluated yet. */
  function i18n() {
    const api = window.HoymilesG2I18n;
    return api && typeof api.setLang === "function" ? api : null;
  }

  /** Current language, resolved exactly the way the cards resolve it. */
  function currentLang(hass) {
    const api = i18n();
    if (api && typeof api.lang === "function") {
      try {
        return api.lang(hass, null) || "en";
      } catch (err) {
        /* fall through to the storage default */
      }
    }
    return "en";
  }

  /** The `<select>`. Labels are the language's own name, so they never translate. */
  function buildSelect(hass) {
    const select = document.createElement("select");
    select.className = SELECT_CLASS;
    select.setAttribute("aria-label", "Language");
    select.title = "Language / 语言 / Sprache";

    const api = i18n();
    const choices = (api && api.LANG_CHOICES) || [["en", "English"]];
    for (const [code, label] of choices) {
      const option = document.createElement("option");
      option.value = code;
      option.textContent = label;
      select.append(option);
    }
    select.value = currentLang(hass);

    select.addEventListener("change", () => {
      const module = i18n();
      if (module) module.setLang(select.value);
    });

    /* A change made elsewhere - the storage switch, another tab, the console -
       has to move this control too.  The listener detaches itself once the
       element is gone, so re-renders cannot leak one per view. */
    const onLang = (event) => {
      if (!select.isConnected) {
        window.removeEventListener(LANG_EVENT, onLang);
        return;
      }
      const next = (event && event.detail) || currentLang(hass);
      if (next && select.value !== next) select.value = next;
    };
    window.addEventListener(LANG_EVENT, onLang);

    return select;
  }

  /** The styles live in the toolbar's shadow root, scoped to our class. */
  function ensureStyle(shadow) {
    if (shadow.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .${SELECT_CLASS} {
        font: inherit;
        font-size: 13px;
        line-height: 1.2;
        margin-inline: 2px;
        padding: 3px 2px;
        max-width: 104px;
        border: none;
        border-radius: 8px;
        background: transparent;
        color: var(--app-header-text-color, var(--primary-text-color));
        cursor: pointer;
      }
      .${SELECT_CLASS}:hover {
        background: var(--secondary-background-color, rgba(0, 0, 0, 0.06));
      }
      .${SELECT_CLASS}:focus-visible {
        outline: 2px solid var(--primary-color);
        outline-offset: 1px;
      }
    `;
    shadow.append(style);
  }

  /** The row of toolbar buttons, or `null` while no Lovelace view is showing. */
  function findActionItems() {
    const app = document.querySelector("home-assistant");
    const main = app && app.shadowRoot && app.shadowRoot.querySelector("home-assistant-main");
    const panel = main && main.shadowRoot
      && main.shadowRoot.querySelector("ha-panel-lovelace");
    const hui = panel && panel.shadowRoot && panel.shadowRoot.querySelector("hui-root");
    const shadow = hui && hui.shadowRoot;
    if (!shadow) return null;
    const items = shadow.querySelector(".header .toolbar .action-items");
    return items ? { shadow, items, hass: app.hass, hui } : null;
  }

  /* ------------------------------------------------------------------ *
   * Which views the switch belongs to
   * ------------------------------------------------------------------ */

  /**
   * Is the switch useful on the view that is open right now?
   *
   * It is only useful to a reader looking at micro-inverter content, and a
   * permanent language dropdown beside the Edit button on **every** dashboard -
   * including those of users with no Hoymiles hardware - is clutter, and worse
   * on a phone.
   *
   * `hui-root` keeps the view configuration in memory (`lovelace.config.views`),
   * so the answer is available synchronously and **before** anything is
   * inserted: nothing is ever added only to be taken out again, which is what
   * keeps the switch from flickering.
   */
  const CARD_PREFIX = "hoymiles-";

  /** Is `card` one of ours? Wrapper cards and stacked cards are followed. */
  function cardIsOurs(card, depth) {
    if (!card || typeof card !== "object" || depth > 6) return false;
    const type = typeof card.type === "string" ? card.type : "";
    if (type.indexOf(CARD_PREFIX) === 0) return true;
    if (type.indexOf("custom:" + CARD_PREFIX) === 0) return true;
    if (cardIsOurs(card.card, depth + 1)) return true;
    if (Array.isArray(card.cards)) {
      for (let i = 0; i < card.cards.length; i += 1) {
        if (cardIsOurs(card.cards[i], depth + 1)) return true;
      }
    }
    return false;
  }

  /**
   * Does this view configuration contain one of our cards?
   *
   * `undefined` means "cannot tell" - a strategy view builds its cards at
   * runtime, so its configuration holds no card list at all.
   */
  function viewHasOurCards(view) {
    if (!view || typeof view !== "object") return false;
    if (view.strategy) return undefined;
    if (Array.isArray(view.cards)) {
      for (let i = 0; i < view.cards.length; i += 1) {
        if (cardIsOurs(view.cards[i], 0)) return true;
      }
    }
    /* A view may also be a grid of `sections`, each holding the cards - in that
       case `view.cards` is simply absent. */
    if (Array.isArray(view.sections)) {
      for (let i = 0; i < view.sections.length; i += 1) {
        const section = view.sections[i];
        if (!section || !Array.isArray(section.cards)) continue;
        for (let j = 0; j < section.cards.length; j += 1) {
          if (cardIsOurs(section.cards[j], 0)) return true;
        }
      }
    }
    return false;
  }

  /** The open view's configuration, `undefined` when it cannot be read. */
  function currentView(hui) {
    const lovelace = hui && hui.lovelace;
    const views = lovelace && lovelace.config && lovelace.config.views;
    if (!Array.isArray(views)) return undefined;
    let index = hui._curView;
    if (!Number.isInteger(index) || index < 0 || index >= views.length) {
      /* The index is an implementation detail; the URL is the public hint. */
      const tail = String(location.pathname || "").replace(/\/+$/, "").split("/").pop();
      index = -1;
      for (let i = 0; i < views.length; i += 1) {
        if (views[i] && views[i].path === tail) { index = i; break; }
      }
    }
    if (!Number.isInteger(index) || index < 0 || index >= views.length) {
      return undefined;
    }
    return views[index] || undefined;
  }

  /* The answer is recomputed only when the view configuration object or the
     open view changes: the cards push values every second, and their DOM
     mutations reach `place()` on every animation frame. */
  let answerConfig = null;
  let answerView = null;
  let answerValue = true;

  /**
   * May the switch be shown on the open view?
   *
   * `true` when it cannot be decided - an older frontend without `lovelace` on
   * `hui-root`, a strategy view, or a moment before the configuration arrives.
   * Erring towards showing keeps the control available instead of silently
   * losing it.
   */
  function wanted(hui) {
    const lovelace = hui && hui.lovelace;
    const config = (lovelace && lovelace.config) || null;
    const view = currentView(hui);
    if (view === undefined) return true;
    if (config === answerConfig && view === answerView) return answerValue;
    const answer = viewHasOurCards(view);
    answerConfig = config;
    answerView = view;
    answerValue = answer === undefined ? true : answer;
    return answerValue;
  }

  /**
   * An identity for "the view that is open right now".
   *
   * Used to hold the decision back for one frame after a navigation: on that
   * first frame the panel may still be showing the previous view, and deciding
   * then could insert a switch the next frame has to take out again.
   */
  function viewIdentity(hui) {
    const lovelace = hui && hui.lovelace;
    const index = hui && Number.isInteger(hui._curView) ? hui._curView : -1;
    return [
      (lovelace && lovelace.urlPath) || "",
      String(location.pathname || ""),
      index,
    ].join("|");
  }

  /** Put the switch in the toolbar. Idempotent: safe to call as often as we like. */
  function place() {
    const found = findActionItems();
    if (!found || !found.hass) return false;
    ensureStyle(found.shadow);

    const own = found.items.querySelector(`.${SELECT_CLASS}`);
    const foreign = found.items.querySelector(`.${FOREIGN_SELECT_CLASS}`);

    /* The storage package's own language control takes precedence, because it
       is the one the user's other dashboards already show.  Two switches appear
       when both scripts are loaded and ours won the race: on a cold load this
       one can run before the other has inserted its <select>, so the guard
       below sees nothing and prepends; afterwards `own` is truthy and used to
       return early, leaving the duplicate in place for ever.  So when both are
       present ours steps aside.  Nothing is lost: both controls read and write
       the same `localStorage["hoymiles.language"]` and announce on the same
       `hoymiles-language` event, so the surviving one is the same setting. */
    if (own) {
      if (foreign) own.remove();
      return true;
    }
    if (foreign) return true;

    /* Hold the decision back for one frame after a navigation.  The header is
       rebuilt before the panel has swapped its content, so on that first frame
       the configuration read here can still be the *previous* view's. */
    const identity = viewIdentity(found.hui);
    if (identity !== settledFor) {
      settledFor = identity;
      schedule();
      return true;
    }

    /* Ask before inserting.  On a dashboard that carries none of our cards the
       switch has no reason to be there, and deciding first is what keeps it from
       flickering: nothing is ever added and then removed. */
    if (!wanted(found.hui)) {
      if (own) own.remove();
      return true;
    }

    /* Left edge, which is where the language switch belongs: the region switch
       inserts itself to the right of whichever language control it finds. */
    found.items.prepend(buildSelect(found.hass));
    return true;
  }

  const hooked = new WeakSet();
  let queued = false;
  let retryTimer = 0;
  /* The view identity the last decision was made for; see `place()`. */
  let settledFor = "";

  /** Coalesce a burst of mutations into one placement per frame. */
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      place();
    });
  }

  /** Watch one shadow root. Re-observing the same root is a no-op. */
  function hook(root) {
    if (!root || hooked.has(root)) return;
    hooked.add(root);
    new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
  }

  function hookKnownRoots() {
    const app = document.querySelector("home-assistant");
    hook(app && app.shadowRoot);
    const main = app && app.shadowRoot && app.shadowRoot.querySelector("home-assistant-main");
    hook(main && main.shadowRoot);
    const panel = main && main.shadowRoot
      && main.shadowRoot.querySelector("ha-panel-lovelace");
    hook(panel && panel.shadowRoot);
    const hui = panel && panel.shadowRoot && panel.shadowRoot.querySelector("hui-root");
    hook(hui && hui.shadowRoot);
  }

  /**
   * Place the switch, retrying while the frontend is still starting up.
   *
   * Loaded from `index.html`, before Home Assistant has built its interface: the
   * element chain does not exist yet on a cold load, and the delay is not fixed.
   */
  function retry() {
    if (retryTimer) return; // a run is already in flight
    let tries = 0;
    const step = () => {
      retryTimer = 0;
      if (place()) return;
      tries += 1;
      if (tries >= 240) return; // give up after a minute; navigations re-arm
      retryTimer = setTimeout(step, 250);
    };
    step();
  }

  function boot() {
    /* The i18n module defines the choice list; if it has not been evaluated
       yet, wait for it rather than defaulting to English only. */
    hookKnownRoots();
    retry();

    window.addEventListener("location-changed", () => {
      hookKnownRoots();
      retry();
    });
    window.addEventListener("popstate", () => {
      hookKnownRoots();
      retry();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
