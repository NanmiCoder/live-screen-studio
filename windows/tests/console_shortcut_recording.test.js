const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HTML_PATH = path.join(__dirname, '..', 'assets', 'console.html');
const CONSOLE_HTML = fs.readFileSync(HTML_PATH, 'utf8');

class ClassList {
  constructor(el) {
    this.el = el;
  }
  _classes() {
    return new Set((this.el.className || '').split(/\s+/).filter(Boolean));
  }
  _write(classes) {
    this.el.className = [...classes].join(' ');
  }
  add(...names) {
    const classes = this._classes();
    names.forEach(n => classes.add(n));
    this._write(classes);
  }
  remove(...names) {
    const classes = this._classes();
    names.forEach(n => classes.delete(n));
    this._write(classes);
  }
  contains(name) {
    return this._classes().has(name);
  }
  toggle(name, force) {
    const classes = this._classes();
    const shouldAdd = force === undefined ? !classes.has(name) : Boolean(force);
    if (shouldAdd) classes.add(name);
    else classes.delete(name);
    this._write(classes);
    return shouldAdd;
  }
}

class MockElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.id = '';
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.classList = new ClassList(this);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    const evt = { target: this, preventDefault() {}, ...event };
    for (const fn of this.listeners.get(type) || []) fn(evt);
    return evt;
  }
  click() {
    return this.dispatch('click');
  }
}

function parseAttributes(raw) {
  const attrs = {};
  const attrRe = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*"([^"]*)")?/g;
  let match;
  while ((match = attrRe.exec(raw))) {
    attrs[match[1]] = match[2] === undefined ? '' : match[2];
  }
  return attrs;
}

function applyAttributes(el, attrs) {
  for (const [name, value] of Object.entries(attrs)) {
    if (name === 'id') el.id = value;
    else if (name === 'class') el.className = value;
    else if (name.startsWith('data-')) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[key] = value;
    }
  }
}

function parseBody(html) {
  const bodyStart = html.indexOf('<body>');
  const scriptStart = html.indexOf('<script>');
  const bodyHtml = html.slice(bodyStart, scriptStart);
  const root = new MockElement('body');
  const stack = [root];
  const voidTags = new Set(['input', 'br', 'img', 'meta', 'link', 'hr']);
  const tagRe = /<\/?([a-zA-Z][\w-]*)([^>]*)>/g;
  let match;
  while ((match = tagRe.exec(bodyHtml))) {
    const isClosing = match[0].startsWith('</');
    const tag = match[1].toLowerCase();
    if (isClosing) {
      while (stack.length > 1) {
        const top = stack.pop();
        if (top.tagName.toLowerCase() === tag) break;
      }
      continue;
    }
    const el = new MockElement(tag);
    applyAttributes(el, parseAttributes(match[2]));
    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !match[0].endsWith('/>')) stack.push(el);
  }
  return root;
}

function matchesSimple(el, part) {
  if (part.startsWith('#')) return el.id === part.slice(1);
  if (part.startsWith('.')) return el.classList.contains(part.slice(1));
  return el.tagName.toLowerCase() === part.toLowerCase();
}

function descendants(el) {
  const result = [];
  for (const child of el.children) {
    result.push(child, ...descendants(child));
  }
  return result;
}

function querySelectorAll(root, selector) {
  const parts = selector.trim().split(/\s+/);
  const candidates = descendants(root);
  if (parts.length === 1) {
    return candidates.filter(el => matchesSimple(el, parts[0]));
  }
  let scope;
  if (parts[0].startsWith('#')) {
    const id = parts[0].slice(1);
    scope = descendants(root).find(el => el.id === id);
    if (!scope) return [];
  } else {
    scope = root;
  }
  return descendants(scope).filter(el => matchesSimple(el, parts[parts.length - 1]));
}

function createConsoleEnv(settingsPayload) {
  const body = parseBody(CONSOLE_HTML);
  const posted = [];
  const keyListeners = [];

  const document = {
    getElementById(id) {
      return descendants(body).find(el => el.id === id) || null;
    },
    querySelectorAll(selector) {
      return querySelectorAll(body, selector);
    },
    createElement(tag) {
      return new MockElement(tag);
    },
  };

  const window = {
    chrome: {
      webview: {
        postMessage(msg) {
          posted.push(msg);
        },
      },
    },
    addEventListener(type, fn) {
      if (type === 'keydown') keyListeners.push(fn);
    },
  };

  const scriptMatch = CONSOLE_HTML.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'console.html should contain an inline script');
  const sandbox = { document, window, console };
  vm.createContext(sandbox);
  vm.runInContext(scriptMatch[1], sandbox, { filename: HTML_PATH });

  window.__livezoomHydrate({
    settings: settingsPayload || defaultSettings(),
    chineseOcr: true,
  });

  function pressKey(code, modifiers = {}) {
    let prevented = false;
    const event = {
      code,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      ...modifiers,
      preventDefault() {
        prevented = true;
      },
    };
    for (const fn of keyListeners) fn(event);
    return prevented;
  }

  function shortcutButton(target) {
    const btn = document
      .querySelectorAll('.shortcut-btn')
      .find(el => el.dataset.shortcut === target);
    assert.ok(btn, `shortcut button for ${target} should exist`);
    return btn;
  }

  function navButton(page) {
    const btn = document.querySelectorAll('.nav-btn').find(el => el.dataset.page === page);
    assert.ok(btn, `nav button for ${page} should exist`);
    return btn;
  }

  return {
    document,
    window,
    posted,
    pressKey,
    shortcutButton,
    navButton,
    shortcutMessages: () =>
      JSON.parse(JSON.stringify(posted.filter(msg => msg.type === 'setShortcut'))),
  };
}

function defaultSettings() {
  return {
    enabled: true,
    defaultZoom: 2.0,
    trigger: 'middle',
    followStyle: 'continuous',
    drawWhileZoomed: true,
    inkStyle: 'marker',
    inkColor: 'red',
    strokeWidth: 5.0,
    shortcuts: {
      box: { vk: 66, modifiers: 1, display: 'Ctrl+B' },
    },
    undoShortcut: { vk: 90, modifiers: 1, display: 'Ctrl+Z' },
    cursorStyle: 'classic',
    cursorSize: 1.2,
    clickEffect: 'ripple',
    clickColor: 'blue',
    smoothCursor: false,
    hideIdleCursor: false,
    idleDelay: 3.0,
    customCursorAlways: true,
    closeWindowBehavior: 'keepInTray',
    launchAtLogin: false,
  };
}

test('switching pages cancels undo shortcut recording and keeps the existing binding', () => {
  const env = createConsoleEnv();
  const undoBtn = env.shortcutButton('undo');

  undoBtn.click();
  assert.equal(undoBtn.classList.contains('recording'), true);
  assert.equal(undoBtn.textContent, '请按快捷键…');

  env.navButton('cursor').click();
  assert.equal(undoBtn.classList.contains('recording'), false);
  assert.equal(undoBtn.textContent, 'Ctrl+Z');
  assert.equal(env.document.getElementById('page-cursor').classList.contains('active'), true);

  env.pressKey('ArrowLeft');
  assert.deepEqual(env.shortcutMessages(), []);

  env.navButton('zoom').click();
  env.pressKey('ArrowLeft');
  assert.deepEqual(env.shortcutMessages(), []);

  undoBtn.click();
  assert.equal(undoBtn.classList.contains('recording'), true);
  env.pressKey('ArrowLeft');
  env.pressKey('ArrowRight');
  assert.deepEqual(env.shortcutMessages(), [
    {
      type: 'setShortcut',
      target: 'undo',
      shortcut: { vk: 0x25, modifiers: 0, display: 'Left' },
    },
  ]);
});

test('switching pages cancels highlight shortcut recording and requires clicking record again', () => {
  const env = createConsoleEnv();
  const boxBtn = env.shortcutButton('box');

  boxBtn.click();
  assert.equal(boxBtn.classList.contains('recording'), true);
  assert.equal(boxBtn.textContent, '请按快捷键…');

  env.navButton('general').click();
  assert.equal(boxBtn.classList.contains('recording'), false);
  assert.equal(boxBtn.textContent, 'Ctrl+B');

  env.pressKey('F2');
  assert.deepEqual(env.shortcutMessages(), []);

  env.navButton('zoom').click();
  boxBtn.click();
  assert.equal(boxBtn.classList.contains('recording'), true);
  env.pressKey('F2');
  assert.deepEqual(env.shortcutMessages(), [
    {
      type: 'setShortcut',
      target: 'box',
      shortcut: { vk: 0x71, modifiers: 0, display: 'F2' },
    },
  ]);
});

test('recording still accepts a shortcut without changing pages', () => {
  const env = createConsoleEnv();
  const undoBtn = env.shortcutButton('undo');
  undoBtn.click();
  assert.equal(env.pressKey('KeyZ', { ctrlKey: true }), true);
  assert.deepEqual(env.shortcutMessages(), [
    {
      type: 'setShortcut',
      target: 'undo',
      shortcut: { vk: 0x5a, modifiers: 1, display: 'Ctrl+Z' },
    },
  ]);
});
