'use strict';

function appendFormula(node, source, tex, display) {
  const span = document.createElement('span');
  span.className = display ? 'answer-math display' : 'answer-math';
  try {
    globalThis.katex.render(tex.trim(), span, {
      output: 'mathml', displayMode: display, trust: false, maxExpand: 500, maxSize: 10,
    });
    node.append(span);
  } catch {
    node.append(source);
  }
}

function formatAnswer(markdown, container, {checkCode = true} = {}) {
  const fragment = document.createDocumentFragment();
  // Keep TeX operators and line breaks out of Markdown tables, lists and emphasis.
  const formulas = [];
  const source = markdown.replace(/\r/g, '').replace(/\u0000/g, '\uFFFD');
  const code = /^[ \t]*```[^\n]*\n[\s\S]*?(?:^[ \t]*```[^\n]*|(?![\s\S]))|`[^`\n]+`|\\\$/;
  const displayMath = /\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/;
  const inlineMath = /\\\((.+?)\\\)|\$(?![\s$])((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/;
  const tokens = new RegExp([code.source, displayMath.source, inlineMath.source].join('|'), 'gm');
  const lines = source.replace(tokens, (raw, bracket, block, paren, dollar) => {
    const tex = bracket ?? block ?? paren ?? dollar;
    if (!tex) return raw;
    const index = formulas.push({raw, tex, display: Boolean(bracket || block)}) - 1;
    return '\0' + index + '\0';
  }).split('\n');
  function appendText(node, text) {
    for (const part of text.split(/(\0\d+\0)/)) {
      if (!part) continue;
      if (part.startsWith('\0')) {
        const {raw, tex, display} = formulas[Number(part.slice(1,-1))];
        appendFormula(node, raw, tex, display);
      } else if (/\\(?:[dt]?frac|sqrt|mathbf|Rightarrow|times|sum|int|pi)\b/.test(part)) {
        // Some answers omit delimiters around an entire calculation.
        const segments = part.match(/(?:\\text\s*\{[^{}]*\}|[^\u3400-\u9fff，。：；、])+|[\u3400-\u9fff，。：；、]+/g);
        for (const segment of segments) {
          if (/\\[a-zA-Z]+/.test(segment)) appendFormula(node, segment, segment, false);
          else node.append(segment);
        }
      } else {
        node.append(part.replace(/\\(?:to|rightarrow)\b/g,'→').replace(/\\leftarrow\b/g,'←')
          .replace(/\\times\b/g,'×').replace(/\\leq?\b/g,'≤').replace(/\\geq?\b/g,'≥'));
      }
    }
  }
  function inline(node, value) {
    for (const part of value.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g)) {
      if (!part) continue;
      const tag = part.startsWith('**') && part.endsWith('**') ? 'strong' :
        part.startsWith('`') && part.endsWith('`') ? 'code' : '';
      if (!tag) { appendText(node, part); continue; }
      const child = document.createElement(tag);
      if (tag === 'code') child.textContent = part.slice(1,-1);
      else appendText(child, part.slice(2,-2));
      node.append(child);
    }
  }
  const cells = line => line.trim().replace(/^\||\|$/g, '').split('|');
  let pointNumber = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('```')) {
      const content = [];
      while (++i < lines.length && !lines[i].trim().startsWith('```')) content.push(lines[i]);
      const pre = document.createElement('pre');
      pre.textContent = content.join('\n');
      fragment.append(pre);
      if (checkCode) {
        const language = codeLanguage(line.slice(3).trim(), pre.textContent);
        if (language) addAnswerCheck(fragment, pre.textContent, language);
      }
    } else if (line.includes('|') && lines[i+1]?.includes('|') && cells(lines[i+1]).every(s => /^:?-{2,}:?$/.test(s.trim()))) {
      const table = document.createElement('table');
      const row = (source, tag) => {
        const tr = table.insertRow();
        for (const value of cells(source)) {
          const cell = document.createElement(tag); inline(cell,value.trim()); tr.append(cell);
        }
      };
      row(line,'th'); i++;
      while (lines[i+1]?.includes('|')) row(lines[++i],'td');
      fragment.append(table);
    } else {
      const heading = line.match(/^#{1,6}\s+(.+)/);
      const elem = document.createElement(heading ? 'h4' : 'div');
      const point = container.id === 'answerFormatted' && line.match(/^(?:(\d{1,2})[.、)]|[-*•])\s+(.+)$/);
      if (point) {
        elem.className = 'numbered-point';
        pointNumber = point[1] ? Number(point[1]) : pointNumber + 1;
        elem.dataset.number = String(pointNumber).padStart(2, '0');
        const label = point[2].match(/^([^*:：\x60]{1,12})(?:：\s*|:\s+)(.+)$/);
        if (label) {
          const strong = document.createElement('strong');
          strong.className = 'point-label';
          appendText(strong, label[1]);
          const body = document.createElement('span');
          body.className = 'point-body';
          inline(body, label[2]);
          elem.append(strong, body);
        } else inline(elem, point[2]);
      } else inline(elem,heading ? heading[1] : line.replace(/^[-*] /,'• '));
      fragment.append(elem);
    }
  }
  // Fold only the elaboration following a summary and its numbered points.
  // Keep code, tables and interactive checks directly accessible.
  if (container.id === 'answerFormatted' && fragment.children.length > 3 &&
      !fragment.querySelector('pre,table,.answer-check')) {
    const children = [...fragment.children];
    const tail = children.findIndex((node,i) => i > 2 && !node.classList.contains('numbered-point'));
    if (tail > 0 && children[tail - 1].classList.contains('numbered-point')) {
      const details = document.createElement('details');
      details.className = 'answer-detail';
      const summary = document.createElement('summary');
      summary.textContent = uiText('Show full answer');
      details.ontoggle = () => { summary.textContent = uiText(details.open ? 'Collapse answer' : 'Show full answer'); };
      details.append(summary, ...children.slice(tail));
      fragment.append(details);
    }
  }
  if (container.id === 'answerFormatted') {
    // Keep the actual command and its event handler across answers and retries.
    const review = document.getElementById('expandSolution');
    const detail = fragment.querySelector('.answer-detail');
    if (detail) detail.before(review);
    else container.after(review);
  }
  container.replaceChildren(fragment);
}
