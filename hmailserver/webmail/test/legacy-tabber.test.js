import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const script = await readFile(fileURLToPath(new URL('../../source/WebAdmin/include/tabber/tabber.js', import.meta.url)), 'utf8');

function tabHeading(stripHTML) {
  const heading = { innerHTML: 'Hello <b>world</b><img src=x onerror=alert(1)>', textContent: 'Hello world' };
  const tab = { className: 'tabbertab', title: '', getElementsByTagName: tag => tag === 'h2' ? [heading] : [] };
  const main = { className: 'tabber', childNodes: [tab], firstChild: tab, insertBefore(element) { this.nav = element; } };
  const document = {
    getElementsByTagName: () => [],
    createElement: tag => ({ tag, children: [], appendChild(child) { this.children.push(child); } }),
    createTextNode: value => ({ value })
  };
  const context = { document, window: {}, tabberOptions: { manualStartup: true } };
  vm.runInNewContext(script, context);
  new context.tabberObj({ div: main, titleElementsStripHTML: stripHTML });
  return main.nav.children[0].children[0];
}

test('legacy tab headings use DOM text instead of regex HTML stripping', () => {
  const link = tabHeading(true);
  assert.equal(link.children[0].value, 'Hello world');
  assert.equal(link.title, 'Hello world');
});

test('legacy rich heading option still inserts literal markup as a text node', () => {
  const link = tabHeading(false);
  assert.equal(link.children[0].value, 'Hello <b>world</b><img src=x onerror=alert(1)>');
  assert.equal(link.title, link.children[0].value);
});
