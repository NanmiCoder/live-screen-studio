'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `expected to find function ${name} in console.html`);

  const braceStart = source.indexOf('{', start);
  assert.notEqual(braceStart, -1, `expected body for function ${name}`);

  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  assert.fail(`unterminated body for function ${name}`);
}

const htmlPath = path.join(__dirname, '..', 'assets', 'console.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const fnSource = extractFunction(html, 'mapCodeToVk');

function loadMapCodeToVk() {
  const context = vm.createContext({});
  vm.runInContext(fnSource, context);
  assert.equal(typeof context.mapCodeToVk, 'function');
  return context.mapCodeToVk;
}

test('mapCodeToVk maps F1 through F24 to Win32 VK codes and labels', () => {
  const mapCodeToVk = loadMapCodeToVk();
  for (let n = 1; n <= 24; n += 1) {
    const mapped = mapCodeToVk(`F${n}`);
    assert.ok(mapped, `expected F${n} to be mapped`);
    assert.equal(mapped.vk, 0x6f + n, `expected F${n} vk`);
    assert.equal(mapped.label, `F${n}`, `expected F${n} label`);
  }
});

test('mapCodeToVk rejects F0, F01 and F25', () => {
  const mapCodeToVk = loadMapCodeToVk();
  for (const code of ['F0', 'F01', 'F25']) {
    assert.equal(mapCodeToVk(code), null, `expected ${code} to be rejected`);
  }
});
