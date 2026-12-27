'use strict';

function practiceReviewButtonLabel(session) {
  if (session?.report) {
    const savedLanguage=session.report.startsWith('### 技术准确性') ? 'zh-CN' : 'en';
    if (savedLanguage !== interfaceLanguage) return uiText('Regenerate review in English');
  }
  return uiText('Generate AI review');
}

function journalEventText(event) {
  const answer = event.type === 'answer' || event.speaker === 'assistant';
  const body = document.createElement(answer ? 'div' : 'p');
  if (answer) {
    body.className = 'formatted-answer';
    formatAnswer(event.text, body, {checkCode:false});
  } else {
    body.textContent = event.text;
  }
  return body;
}

function renderPracticeReview(review, session) {
  review.replaceChildren();
  if (!session?.events.length && !session?.report) {
    review.textContent = uiText(session ? 'This session has no recorded activity yet.' : 'No saved sessions. Start saving locally to record a practice session.');
  } else {
    if (session.report) {
      const report = document.createElement('section');
      report.className = 'journal-report formatted-answer';
      const title = document.createElement('h3');
      title.textContent = uiText('Review');
      const content = document.createElement('div');
      formatAnswer(session.report, content, {checkCode: false});
      report.append(title, content);
      review.append(report);
    }
    if (session.events.length) {
      const title = document.createElement('h3');
      title.textContent = uiText('Session timeline');
      const list = document.createElement('ol');
      list.className = 'journal-timeline';
      const speakers = new Map([['candidate', 'You'], ['interviewer', 'Interviewer'], ['assistant', 'Assistant'], ['prompt', 'Question']]);
      for (const event of session.events) {
        const row = document.createElement('li');
        const label = document.createElement('small');
        const time = new Date(event.timestamp);
        const timestamp = Number.isFinite(time.getTime()) ? time.toLocaleTimeString([], {hour:'numeric', minute:'2-digit'}) : '';
        label.textContent = [event.speaker === 'unknown' ? uiText('Unknown') : uiText(speakers.get(event.speaker) || 'Session'), timestamp].filter(Boolean).join(' · ');
        row.append(label, journalEventText(event));
        list.append(row);
      }
      review.append(title, list);
    }
  }
}

function downloadPractice({ filename, mimeType, text }) {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Events retain their original array indexes even when displayed chronologically.
function journalTranscript(container,events,focusIndex) {
  if (!events.length) {container.append(el('p',uiText('This session has no recorded activity yet.')));return;}
  const labels={candidate:'Me',interviewer:'Interviewer',assistant:'AI suggestion',prompt:'Question',unknown:'Unknown',validator:'Validation'};
  const list=el('ol','','journal-events');
  const rows=new Map(), questions=new Map(), answers=new Map();
  const sorted=events.map((event,index)=>({event,index})).sort((a,b)=>Date.parse(a.event.timestamp)-Date.parse(b.event.timestamp));
  for(const {event,index} of sorted) {
    if (event.questionId && (event.type==='question' || (event.type==='transcript' && event.speaker==='interviewer'))) {
      if (!questions.has(event.questionId) || event.type==='transcript') questions.set(event.questionId,index);
    }
    if(event.type==='answer' && event.questionId) answers.set(event.answerId || event.questionId,index);
  }
  function highlight(index) {
    for (const row of rows.values()) row.classList.remove('journal-highlight');
    const row=rows.get(index);
    if(row){row.classList.add('journal-highlight');row.focus({preventScroll:true});row.scrollIntoView({block:'nearest'});}
  }
  for(const {event,index} of sorted) {
    const row=el('li'), meta=el('div','','journal-event-meta');
    row.tabIndex=-1;row.dataset.eventIndex=index;
    const date=new Date(event.timestamp);
    meta.append(el('strong',uiText(labels[event.speaker] || 'Session')),
      el('time',Number.isFinite(date.getTime())?date.toLocaleTimeString(interfaceLanguage):''));
    const target=event.type==='answer'?questions.get(event.questionId):event.type==='question'?answers.get(event.answerId || event.questionId):undefined;
    if(target!==undefined)meta.append(button(uiText(event.type==='answer'?'View question':'View AI suggestion'),()=>highlight(target)));
    row.append(meta,journalEventText(event));list.append(row);rows.set(index,row);
  }
  container.append(list);
  if(focusIndex!==undefined)highlight(focusIndex);
}

function journalReport(container,session,showSource) {
  const article=el('article','','journal-report');
  for(const part of session.report.split(/(?=^#{2,3} (?!#))/m).filter(Boolean)) {
    const heading=/^#{2,3} ([^\n]+)\n?/.exec(part);
    const title=heading?.[1].trim() || '';
    const body=part.slice(heading?.[0].length || 0).trim();
    const section=el('section'), prose=el('div','','formatted-answer');
    if (title) section.append(el('h3',title));
    if (title==='Next practice' || title==='下一步练习') section.classList.add('journal-next');
    formatAnswer(body,prose,{checkCode:false});section.append(prose);
    for(const index of journalSources(session,title,body)){
      const at=new Date(session.events[index].timestamp).toLocaleTimeString(interfaceLanguage,{hour:'2-digit',minute:'2-digit'});
      section.append(button(at+' · '+uiText('View original'),()=>showSource(index)));
    }
    article.append(section);
  }
  container.append(article);
}

function journalSources(session,section,text) {
  const indexes=new Set();
  for(const ref of session.citations || []) {
    if(ref.section!==section)continue;
    const index=session.events.findIndex(e=>e.type==='transcript' && e.eventId===ref.eventId);
    if(index!==-1)indexes.add(index);
  }
  for(const timestamp of new Set(text.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/g) || [])){
    const matches=session.events.map((event,index)=>({event,index})).filter(x=>x.event.timestamp===timestamp);
    if(matches.length===1 && matches[0].event.type==='transcript')indexes.add(matches[0].index);
  }
  return [...indexes];
}
if(typeof module!=='undefined')module.exports={journalSources};
