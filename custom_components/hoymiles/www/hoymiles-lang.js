/**
 * The language switch.
 *
 * One `<select>` in the Home Assistant toolbar, shared by every card, instead of
 * one per card header.
 *
 * The choice belongs to the reader, not to a card: it lives in a single
 * `localStorage` key and is announced with a single `window` event, so picking a
 * language anywhere switches every card of this integration at once and survives
 * a reload.  Until something is picked, the cards follow the Home Assistant UI
 * language, so a Chinese dashboard does not get English cards; the last resort
 * is English.
 *
 * The toolbar is Home Assistant's own element, several shadow roots away from
 * anything a card may touch, so this file reaches into it by hand:
 *
 *   home-assistant > home-assistant-main > ha-panel-lovelace > hui-root
 *     .header .toolbar .action-items
 *
 * That is the row holding the tabs on the left and the add / search / assist /
 * edit buttons on the right; the switch sits at its left edge, i.e. immediately
 * before the add button.  Lit re-renders that row whenever the view changes, so
 * the switch is re-inserted from a `MutationObserver` and from Home Assistant's
 * `location-changed` event rather than being placed once.
 *
 * **Only on views that use our cards.**  The switch exists to switch *our* cards,
 * so a view that holds none of them gets no switch: users who own no Hoymiles
 * hardware would otherwise see a language dropdown on every dashboard they own.
 * The answer comes from the view's own configuration (`lovelace.config.views`),
 * which is readable synchronously, so the question is asked **before** inserting
 * and nothing is ever added only to be taken out again - that is what keeps the
 * switch from flickering.  A view it cannot judge (a strategy view, an older
 * frontend) keeps the switch, so the control is never lost by accident.
 *
 * **One switch per toolbar.**  The micro-inverter package (`hoymiles_g2`) injects
 * its own `hm-g2-lang-switch` for the same slot, because it also runs where no
 * storage entry exists.  Both use the same `localStorage` key and the same
 * `hoymiles-language` event, so `place()` steps aside when one is already there
 * and only adds ours on an installation that has none - two identical dropdowns
 * were the visible symptom.
 */

(() => {
  const LANG_KEY = "hoymiles.language";
  const LANG_EVENT = "hoymiles-language";
  const LANG_CHOICES = [["en", "English"], ["zh", "\u4e2d\u6587"], ["de", "Deutsch"]];
  const SELECT_CLASS = "hm-lang-switch";
  const STYLE_ID = "hm-lang-switch-style";

  /* ------------------------------------------------------------------ *
   * The shared language protocol
   * ------------------------------------------------------------------ */

  /** Map any Home Assistant language tag to one of the three card languages. */
  function hmNormalise(value) {
    const raw = String(value == null ? "" : value).toLowerCase();
    if (raw.startsWith("zh")) return "zh";
    if (raw.startsWith("de")) return "de";
    if (raw.startsWith("en")) return "en";
    return "";
  }

  /** The stored choice, or "" when nothing has been picked (or no storage). */
  function hmStored() {
    try {
      return hmNormalise(window.localStorage.getItem(LANG_KEY));
    } catch (err) {
      return ""; // private mode / storage disabled: fall back to the default
    }
  }

  /** Remember a choice and tell every card about it. */
  function hmSetLang(value) {
    const lang = hmNormalise(value) || "en";
    try {
      window.localStorage.setItem(LANG_KEY, lang);
    } catch (err) {
      /* nothing to remember it with; the event still switches this page */
    }
    window.dispatchEvent(new CustomEvent(LANG_EVENT, { detail: lang }));
  }

  /* ------------------------------------------------------------------ *
   * The switch itself
   * ------------------------------------------------------------------ */

  /**
   * A plain `<select>`: one control with three fixed options. The native one
   * keeps the keyboard, the screen reader and the mobile picker working without
   * any code, and it inherits the toolbar's colours from the header variables.
   */
  function buildSelect() {
    const select = document.createElement("select");
    select.className = SELECT_CLASS;
    select.setAttribute("aria-label", "Language");
    select.title = "Language / \u8bed\u8a00 / Sprache";
    for (const [code, label] of LANG_CHOICES) {
      const option = document.createElement("option");
      option.value = code;
      option.textContent = label;
      select.append(option);
    }
    /* Show the language in force. Nothing picked yet means the cards follow the
       UI language, so the switch has to say that - showing "English" while
       every card renders Chinese was the confusing part. */
    select.value = hmStored()
      || hmNormalise(document.documentElement.lang)
      || "en";
    select.addEventListener("change", () => hmSetLang(select.value));

    /* A change made somewhere else - another tab, the console, a future card
       control - has to move this switch too.  The listener detaches itself once
       the element is gone, so a re-render cannot leak one listener per view. */
    const onLangChange = (event) => {
      if (!select.isConnected) {
        window.removeEventListener(LANG_EVENT, onLangChange);
        return;
      }
      if (event.detail && select.value !== event.detail) select.value = event.detail;
    };
    window.addEventListener(LANG_EVENT, onLangChange);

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
        margin-inline-end: 2px;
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
    return items ? { shadow, items, hui } : null;
  }

  /* ------------------------------------------------------------------ *
   * Which views the switch belongs to
   * ------------------------------------------------------------------ */

  /**
   * Is the switch useful on the view that is open right now?
   *
   * It is only useful to a reader looking at Hoymiles content, but it used to be
   * injected into **every** Lovelace view - including the dashboards of users
   * who own no Hoymiles hardware at all, where a permanent language dropdown
   * beside the Edit button is clutter, and worse on a phone.
   *
   * The fix is to ask the view's own configuration first.  `hui-root` keeps it
   * in memory (`lovelace.config.views`), so the answer is available
   * synchronously and **before** anything is inserted - which is what keeps a
   * view without our cards from ever seeing the switch appear and disappear.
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
    if (!found) return false;
    ensureStyle(found.shadow);

    const ours = found.items.querySelector(`.${SELECT_CLASS}`);
    /* Another Hoymiles package may already have put a language switch here - the
       micro-inverter integration (``hoymiles_g2``) injects its own
       ``hm-g2-lang-switch`` because it also runs on installations that have no
       storage entry at all.  Both write the *same* ``localStorage`` key and fire
       the same ``hoymiles-language`` event, so one control is enough: two
       identical dropdowns side by side read as a bug.
       Which one wins is decided by whoever got there first; if that was the other
       package we withdraw, and if it is ever uninstalled the mutation observer
       brings ours straight back. */
    const foreign = found.items.querySelector(
      'select[aria-label="Language"]:not(.' + SELECT_CLASS + ')',
    );

    /* Hold the decision back for one frame after a navigation.  The header is
       rebuilt before the panel has swapped its content, so on that first frame
       the configuration read here can still be the *previous* view's - and a
       switch inserted on that reading would have to come straight back out. */
    const identity = viewIdentity(found.hui);
    if (identity !== settledFor) {
      settledFor = identity;
      schedule();
      return true;
    }

    /* Ask before inserting.  On a dashboard that carries none of our cards the
       switch has no reason to be there, and deciding first is what keeps it
       from flickering: nothing is ever added and then removed. */
    if (!wanted(found.hui)) {
      if (ours) ours.remove();
      return true;
    }

    if (foreign) {
      if (ours) ours.remove();
      return true;
    }

    if (ours) return true;
    found.items.prepend(buildSelect());
    return true;
  }

  /* ------------------------------------------------------------------ *
   * Keeping it there
   * ------------------------------------------------------------------ */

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
   * Place the switch, and keep trying for a while if the frontend is not ready.
   *
   * This module is loaded from `index.html` and runs before Home Assistant has
   * built its interface - the element chain simply is not there yet on a cold
   * load, and the delay is not fixed (a slow start on a Raspberry Pi takes
   * seconds).  Retrying beats a fixed `setTimeout`: it also covers the moment a
   * panel is swapped while the tab was in the background.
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
    hookKnownRoots();
    retry();

    /* Navigating between dashboards (or into another panel and back) rebuilds
       hui-root; the observers catch most of it, this catches the rest. */
    window.addEventListener("location-changed", () => {
      hookKnownRoots();
      retry();
    });
    window.addEventListener("popstate", () => {
      hookKnownRoots();
      retry();
    });

    /* Another tab of this browser picked a language: follow it here too. */
    window.addEventListener("storage", (event) => {
      if (event.key !== LANG_KEY) return;
      window.dispatchEvent(
        new CustomEvent(LANG_EVENT, { detail: hmNormalise(event.newValue) || "en" }),
      );
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
