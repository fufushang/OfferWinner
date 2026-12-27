'use strict';

function codeLanguage(label, code) {
  if (/^(cpp|c\+\+|cxx|cc)(17|20|23)?$/i.test(label)) return 'cpp';
  if (/^(python3?|py)$/i.test(label)) return 'python';
  if (label) return '';
  if (/^\s*(?:class Solution\s*:|def \w+\(|from typing import)/m.test(code)) return 'python';
  if (/#include\s*[<"]|class Solution\s*\{|\bstd::/.test(code)) return 'cpp';
  return '';
}

function renderAnswerCheckResult(status, result, language) {
  const phase = language === 'cpp' ? 'C++ compilation' : 'Python syntax check';
  const lines = [uiText(phase) + ': ' + uiText(result.compiled ? 'Passed' : 'Failed')];
  if (!result.compiled) {
    if (language === 'cpp' && /private within this context|is a private member/.test(result.diagnostic)) {
      lines.push(uiText('The judge cannot call private members. Put the solution entry method under public:.'));
    }
    lines.push(result.diagnostic);
  }
  if (result.cases.length) lines.push(uiText('Samples passed: {passed}/{total}', {passed:result.cases.filter(c => c.passed).length, total:result.cases.length}));
  else lines.push(uiText('Samples did not run'));
  const summary = document.createElement('strong');
  summary.textContent = lines.join(' · ');
  status.replaceChildren(summary);
  for (const [index, item] of result.cases.entries()) {
    const row = document.createElement('div');
    row.className = 'case-row';
    for (const value of [uiText('Sample {number}', {number:index + 1}) + (item.passed ? ' ✓' : ' ✗'),
      uiText('Input') + ' ' + JSON.stringify(item.input.trimEnd()), uiText('Expected') + ' ' + JSON.stringify(item.expected),
      uiText('Actual') + ' ' + JSON.stringify(item.actual)]) {
      const cell = document.createElement('span');
      cell.textContent = value;
      row.append(cell);
    }
    if (item.error) row.append(document.createTextNode(item.error));
    status.append(row);
  }
  return result.compiled && result.cases.every(c => c.passed) ? 'passed' : 'failed';
}

function addAnswerCheck(fragment, code, language) {
  const panel = document.createElement('details');
  panel.className = 'answer-check';
  const heading = document.createElement('summary');
  heading.textContent = uiText('Answer check');
  const label = document.createElement('label');
  label.textContent = (language === 'cpp' ? 'C++17' : 'Python 3') + ' · ' + uiText('Check mode') + ' ';
  const preset = document.createElement('select');
  for (const [id, title] of [['stdio','Standard input and output'], ['buffer','Sensor interval'], ['zigzag','LeetCode 6 · Zigzag Conversion'], ['twoSum','LeetCode 1 · Two Sum']]) {
    preset.add(new Option(uiText(title), id));
  }
  preset.value = /\btwoSum\s*\(/.test(code) ? 'twoSum' : /\bconvert\s*\(/.test(code) ? 'zigzag' : 'stdio';
  label.append(preset);
  const samples = document.createElement('textarea');
  samples.placeholder = '[{"input":"2 3","expected":"5"}]';
  samples.setAttribute('aria-label', uiText('Custom samples as JSON. Leave blank for a compile or syntax check only.'));
  const run = document.createElement('button');
  run.textContent = uiText('Check answer');
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  const reset = () => {
    delete panel.dataset.result;
    samples.hidden = preset.value !== 'stdio';
    status.textContent = samples.hidden ?
      uiText('Not run · {count} samples', {count: preset.value === 'buffer' ? practiceExamples.find(e => e.id === 'buffer').samples.length : 3}) :
      uiText('Enter input and expected output, or leave blank to check compilation or syntax.');
  };
  preset.onchange = samples.oninput = reset;
  reset();
  run.onclick = async () => {
    const session = activePractice?.id;
    let cases;
    try { cases = JSON.parse(preset.value === 'stdio' && samples.value.trim() || '[]'); }
    catch { status.textContent = uiText('Invalid sample JSON'); return; }
    run.disabled = preset.disabled = samples.disabled = true;
    delete panel.dataset.result;
    status.textContent = uiText('Checking in a local sandbox…');
    try {
      const result = await window.api.checkAnswer({language, code, preset:preset.value === 'buffer' ? 'stdio' : preset.value,
        samples:preset.value === 'buffer' ? practiceExamples.find(e => e.id === 'buffer').samples : cases});
      panel.dataset.result = renderAnswerCheckResult(status, result, language);
      if (session && activePractice?.id === session) practiceEvent('validation', status.innerText, 'app', 'validator');
    } catch (err) { status.textContent = err.message; }
    finally { run.disabled = preset.disabled = samples.disabled = false; }
  };
  panel.append(heading, label, samples, run, status);
  fragment.append(panel);
}
