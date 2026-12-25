// Small helpers for showing things in the panel.

export const $ = (id) => document.getElementById(id);

// A new element with this text.
export function element(tag, text = "", className = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = className;
  return el;
}

// One of the drawings at the end of panel.html, such as "next".
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.append(document.createElementNS(svg.namespaceURI, "use"));
  svg.firstChild.setAttribute("href", `#i-${name}`);
  return svg;
}

// Shows an error until the next click on a button. An empty text hides it.
export function say(text) {
  $("message").textContent = text;
  $("message").hidden = !text;
}

// Shows something that the user should not miss. Unlike say(), it stays.
export function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = false;
}

// Wraps a click handler, so that the user sees what went wrong, if anything.
export const guard = (action) => async (...args) => {
  say("");
  try { await action(...args); } catch (err) {
    if (err.name !== "AbortError") say(err.message); // AbortError: the user closed a file dialog, or clicked Stop
  }
};

// A row of buttons from { "text on the button": what it does }.
export function buttons(actions) {
  const row = element("div", "", "actions");
  for (const [text, action] of Object.entries(actions)) {
    const button = element("button", text, "link");
    button.onclick = guard(action);
    row.append(button);
  }
  return row;
}

const TABS = ["fill", "profile", "settings"];

// Shows one of the three tabs.
export function openTab(name) {
  for (const tab of TABS) {
    const on = tab === name;
    $(`tab-${tab}`).setAttribute("aria-selected", on);
    $(`tab-${tab}`).tabIndex = on ? 0 : -1;
    $(`${tab}-view`).hidden = !on;
  }
}

// Makes the tabs work with the mouse and the arrow keys.
export function setUpTabs() {
  for (const [i, tab] of TABS.entries()) {
    $(`tab-${tab}`).onclick = () => openTab(tab);
    $(`tab-${tab}`).onkeydown = ({ key }) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[key];
      if (!step) return;
      const next = TABS[(i + step + TABS.length) % TABS.length];
      openTab(next);
      $(`tab-${next}`).focus();
    };
  }
}
