'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const katex = require('../src/renderer/katex.min.js');
const source = fs.readFileSync(require.resolve('../src/renderer/answer-format.js'),'utf8');

function render(answer, event) {
  const math = [];
  function element(tag) {
    return {
      tag, children: [], dataset: {},
      append(...items) { this.children.push(...items); },
      replaceChildren(fragment) { this.children = fragment.children; },
      insertRow() { const row = element('tr'); this.append(row); return row; },
    };
  }
  const context = vm.createContext({
    document: {createElement: element, createDocumentFragment: () => element('fragment')},
    katex: {render(tex, node, options) {
      node.markup = katex.renderToString(tex, options);
      math.push(node.markup);
    }},
  });
  vm.runInContext(source,context);
  if (event) {
    vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/practice-journal.js'),'utf8'),context);
    const body = context.journalEventText({...event,text:answer});
    return {math,body};
  }
  const output = element('section');
  context.formatAnswer(answer, output, {checkCode:false});
  return {math, lines:output.children};
}

test('saved answers including legacy assistant entries render math while transcript text stays literal', () => {
  const text = String.raw`\(\sqrt{49}=7\)`;
  for (const event of [{type:'answer'}, {speaker:'assistant'}]) {
    assert.match(render(text,event).math[0],/<msqrt>/);
  }
  assert.equal(render(text,{type:'transcript',speaker:'candidate'}).body.textContent,text);
});

test('written answers render fractions, roots, powers, units and multiline derivations', () => {
  const {math} = render(String.raw`1. **\(\frac{1}{2}+\frac{3}{4}-\frac{1}{8}=\mathbf{\frac{9}{8}}\)**
2. $\sqrt{49}=7$
3. S=\pi r^2\approx\mathbf{78.54\text{ 平方厘米}}
\[
2x=12 \Rightarrow x=6
\]
$$a_{10}=21$$`);
  assert.equal(math.length,5);
  assert.match(math[0],/<mfrac>/);
  assert.match(math[1],/<msqrt>/);
  assert.match(math[2],/<msup>/);
  assert.match(math[2],/平方厘米/);
  assert.match(math[3],/display="block"/);
  assert.match(math[3],/⇒/);
  assert.match(math[4],/<msub>/);
});

test('math protects table pipes and leaves code, currency and invalid formulas readable', () => {
  const {math,lines} = render([
    '| Value |', '|---|', '| $|x|$ |', '`$a$`', '```js', 'const s = "$x$";', '```',
    'Prices $5 and $10', '$\\unknown{a}$', '$\\href{https://example.org}{x}$',
  ].join('\n'));
  assert.equal(lines[0].children[1].children.length,1);
  assert.equal(lines[1].children[0].textContent,'$a$');
  assert.equal(lines[2].textContent,'const s = "$x$";');
  assert.ok(lines[3].children.includes('Prices $5 and $10'));
  assert.ok(lines[4].children.includes('$\\unknown{a}$'));
  assert.doesNotMatch(math.join(''),/<a\s|href="/);
});
