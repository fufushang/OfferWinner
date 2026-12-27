'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const website = path.join(__dirname, '../website');
const readPage = filename => fs.readFileSync(path.join(website, filename), 'utf8');
const html = readPage('index.html');

test('Chinese homepage footer links once to OPC 联盟', () => {
  const footer = html.match(/<footer\b[\s\S]*?<\/footer>/)[0];
  assert.equal(footer.match(/href="https:\/\/www\.opcwe\.com\/"/g)?.length, 1);
  assert.match(footer, /<a href="https:\/\/www\.opcwe\.com\/"[^>]*>OPC 联盟<\/a>/);
});

test('every public footer links once to the official Discord community in the page language', () => {
  for (const file of fs.readdirSync(website).filter(name => name.endsWith('.html'))) {
    const page = readPage(file);
    if (!page.includes('<footer class="footer">')) continue;
    const label = page.includes('<html lang="en"') ? 'Join our Discord' : '加入 Discord 社群';
    const footer = page.match(/<footer class="footer">[\s\S]*?<\/footer>/)[0];
    assert.equal(page.match(/discord\.com\//g)?.length, 1, file);
    assert.ok(footer.includes(`<a href="https://discord.com/" target="_blank" rel="noopener noreferrer">${label}</a>`), file);
  }
});

test('public footers link to localized policies and the correct support mailbox', () => {
  const policies = ['terms', 'privacy-policy', 'refund-policy'];
  for (const en of [true, false]) {
    const prefix = en ? '/en/' : '/';
    const email = en ? 'support-en@example.invalid' : 'support-cn@example.invalid';
    const suffix = en ? '-en.html' : '.html';
    const pages = ['pricing', 'manual', 'privacy', 'written', 'interview', ...policies];
    const files = pages.map(name => name + suffix);
    files.push(en ? 'en.html' : 'index.html');
    if (!en) files.push('questions.html', 'ai-interview.html', 'cpp-interview.html', 'java-interview.html', 'python-interview.html');
    for (const file of files) {
      const footer = readPage(file).match(/<footer class="footer">[\s\S]*?<\/footer>/)[0];
      assert.ok(footer.includes('mailto:' + email), file);
      for (const slug of policies) assert.ok(footer.includes('href="' + prefix + slug + '"'), file);
    }
    for (const slug of policies) {
      assert.ok(readPage(slug + suffix).includes('rel="canonical" href="' + prefix + slug + '"'));
      assert.ok(readPage('sitemap.xml').includes('{{SITE_ORIGIN}}' + prefix + slug + '</loc>'));
    }
    const refund = readPage('refund-policy' + suffix);
    assert.match(refund, /72 (hours|小时)/);
    assert.ok(refund.includes('https://www.paddle.com/legal/refund-policy'));
  }
});

test('platform rows stay off the two interview pages', () => {
  for (const name of ['interview','written']) {
    assert.doesNotMatch(readPage(name + '.html'), /class="(?:brand-strip|platform-strip|pricing-logos)"|src="\/site\/platforms\//);
  }
});

test('localized homepage metrics and platforms precede FAQ with the question bank in the footer', () => {
  for (const name of ['index', 'en']) {
    const page = readPage(name + '.html');
    assert.match(page, /setup-steps[\s\S]*home-stats[\s\S]*1000<span>\+[\s\S]*50000<span>\+[\s\S]*home-platforms[\s\S]*id="questions"[\s\S]*<footer/);
    const footer = page.slice(page.indexOf('<footer'));
    assert.ok(footer.includes(name === 'en' ? 'href="/en/questions"' : 'href="/questions"'));
    assert.doesNotMatch(page, /class="question-bank"/);
    assert.match(page, /class="home-menu"[\s\S]*aria-controls="more-questions"/);
    const platforms = page.split('id="platform-heading"')[1].split('</section>')[0];
    const icons = [...platforms.matchAll(/src="\/site\/platforms\/([\w-]+)\.png"/g)].map(match => match[1]);
    assert.deepEqual(icons, ['tencent-meeting','zoom','teams','google-meet','feishu','dingtalk',
      'wecom','webex','amazon-chime','hackerrank','coderpad','codility']);
    assert.equal((platforms.match(/<span>[^<]+<\/span>/g) || []).length, 12);
    assert.ok(platforms.includes(name === 'en' ? 'Lark / Feishu' : '飞书'));
  }
  const row = readPage('en.html').split('id="platform-heading"')[1].split('</ul>')[0];
  assert.doesNotMatch(row, /[\u3400-\u9fff]|src="\/site\/platforms\/(?:tencent-meeting|wecom)\.webp/);
  assert.match(row, /<span>Tencent Meeting<\/span>/);
  assert.match(row, /<span>WeCom<\/span>/);
});

test('both homepages keep downloads beside the chaptered demo and installation steps below it', () => {
  for (const file of ['index.html', 'en.html']) {
    const page = readPage(file);
    const main = page.match(/<main\b[\s\S]*?<\/main>/)[0];
    const hero = main.match(/<main[^>]*>\s*(<section\b[\s\S]*?<\/section>)/)[1];
    assert.match(hero, /id="download"[\s\S]*<h1[^>]*>[\s\S]*Windows[\s\S]*href="\/downloads\/windows-setup\.exe"/);
    assert.match(main.slice(main.indexOf('</section>')), /class="setup-steps"[\s\S]*(?:运行安装包|Run the installer)/);
    const english = file === 'en.html';
    const demo = english ? 'offerwinner-v2' : 'offerwinner-zh-v2';
    assert.ok(hero.includes(`class="demo-poster" href="/site/demo/${demo}.mp4"`));
    assert.ok(hero.includes(`src="/site/demo/${demo}.webp"`));
    const chapters = [...hero.matchAll(/href="([^"]+\.mp4#t=[\d.]+)"/g)].map(match => match[1]);
    assert.deepEqual(chapters, (english ? [0, 48, 87.5] : [0, 46.5, 86.1]).map(t => `/site/demo/${demo}.mp4#t=${t}`));
    assert.ok(hero.includes(english ? 'English audio &amp; captions' : '中文配音 · 中文字幕'));
    assert.ok(hero.includes(english ? 'PT2M43S' : 'PT2M41S'));
    assert.ok(hero.includes(`<video controls playsinline preload="none" lang="${english ? 'en' : 'zh-CN'}"></video>`));
    assert.match(hero, /data-windows-version/);
    assert.equal((main.match(/href="\/downloads\/windows-setup\.exe"/g) || []).length, 1);
    assert.doesNotMatch(main, /class="hero-grid"|customer-stories|offer-wall|client-gallery/);
    assert.equal((main.match(/<h1\b/g) || []).length, 1);
    assert.ok(main.includes('id="questions"'));
    assert.doesNotMatch(main, /id="(?:interview|written|recording)"|In C\+\+11|Find the first repeated number/);
  }
});

test('demo loads on demand, seeks on every open and pauses on close', () => {
  const events = {};
  const player = {
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
  const dialog = {
    querySelector: () => player,
    addEventListener(type, handle) { events[type] = handle; },
    showModal() { this.open = true; },
    close() { this.open = false; events.close(); },
  };
  const links = ['', '#t=48', '#t=87.5'].map(hash => ({
    href: '/site/demo/offerwinner-v2.mp4' + hash, hash,
    addEventListener(type, handle) { this[type] = handle; },
  }));
  const document = {
    documentElement: { lang: 'en' },
    getElementById: id => id === 'product-player' ? dialog : null,
    querySelector: selector => selector === '.demo-poster' ? links[0] : null,
    querySelectorAll: () => links,
  };
  vm.runInNewContext(readPage('product.js'), { document, location: { pathname: '/en', search: '' }, URLSearchParams });
  assert.equal(player.src, undefined);
  links[1].click({ button: 0, ctrlKey: true });
  assert.equal(player.src, undefined);
  for (const [index, seconds] of [[2, 87.5], [0, 0], [1, 48]]) {
    links[index].click({ button: 0, preventDefault() {} });
    assert.equal(dialog.open, true);
    assert.equal(player.src, links[0].href);
    assert.equal(player.currentTime, seconds);
    assert.equal(player.paused, false);
    events.click({ target: player });
    assert.equal(dialog.open, true);
    events.click({ target: dialog });
    assert.equal(player.paused, true);
  }
});

test('old homepage anchors open the restored pages even when the original redirects were cached', () => {
  const script = readPage('product.js');
  for (const route of ['/interview', '/written']) {
    const destinations = [];
    vm.runInNewContext(script, {
      document: { documentElement: { lang: 'zh-CN' }, getElementById: id => id === 'download' ? {} : null, querySelector: () => null },
      location: { pathname: '/overview', search: '', hash: '#' + route.slice(1), replace: url => destinations.push(url) },
      localStorage: { getItem: () => 'en' },
      URLSearchParams,
    });
    assert.deepEqual(destinations, ['/en' + route + '?from=overview']);
  }
});

test('saved English opens the matching product page and an explicit Chinese switch overrides it', () => {
  const script = readPage('product.js');
  for (const [search, expected] of [['', 'https://site.example/en/interview#spoken-question'], ['?lang=zh', null]]) {
    const redirects = [];
    let preference = 'en';
    vm.runInNewContext(script, {
      document: {
        documentElement: { lang: 'zh-CN' },
        getElementById: () => null,
        querySelector: selector => selector.startsWith('link[') ? { href: 'https://site.example/en/interview' } : null,
      },
      location: { pathname: '/interview', search, hash: '#spoken-question', replace: url => redirects.push(url) },
      localStorage: { getItem: () => preference, setItem: (key, value) => { preference = value; } },
      URLSearchParams,
    });
    assert.deepEqual(redirects, expected ? [expected] : []);
    assert.equal(preference, expected ? 'en' : 'zh');
  }
});

test('the homepages omit demo billing', () => {
  for (const page of [html, readPage('en.html')]) {
    assert.doesNotMatch(page, /\$(?:299|799)\b|月度方案|终身方案|模拟结算|simulated billing|demo-checkout/i);
  }
});

test('legacy desktop pricing keeps Chinese without changing the saved web language', () => {
  for (const referrer of ['', 'https://site.example/overview']) {
    const redirects = [];
    const writes = [];
    vm.runInNewContext(readPage('product.js'), {
      document: {
        referrer, documentElement: { lang: 'zh-CN' }, getElementById: () => null,
        querySelector: selector => selector.startsWith('link[') ? { href: '/en/pricing' } : null,
      },
      location: { pathname: '/pricing', search: '', hash: '', replace: url => redirects.push(url) },
      localStorage: { getItem: () => 'en', setItem: key => writes.push(key) },
      URLSearchParams,
    });
    assert.deepEqual(redirects, referrer ? ['/en/pricing'] : []);
    assert.deepEqual(writes, []);
  }
});

test('Chinese pricing uses WeChat only for metered hour packs', () => {
  const pricing = readPage('pricing.html');
  const cards = [...pricing.matchAll(/<article class="pricing-plan[^"]*"[^>]*>([\s\S]+?)<\/article>/g)]
    .map(([, card]) => card);
  assert.equal(cards.length, 4);
  assert.match(cards[0], /免费版[\s\S]+<strong>¥0<\/strong>[\s\S]+href="\/overview#download"/);
  assert.match(cards[0], /20 分钟/);
  for (const [i,hours,price] of [[1,1,28],[2,5,98],[3,10,168]]) {
    assert.ok(cards[i].includes('data-wechat="' + hours + ' 小时包"'));
    assert.ok(cards[i].includes('<strong>¥'+price+'</strong>'));
  }
  assert.doesNotMatch(pricing, /终身|USD|data-checkout|冲刺包|月度 Pro|季度 Pro|30 分钟/);
  const english = readPage('pricing-en.html');
  assert.doesNotMatch(english, /wechat|lifetime|\$299|\$799|sprint/i);
  assert.match(english, /\$19\.99<\/strong><span>USD \/ 2 hours[\s\S]+data-checkout="pass2h"/);
  assert.doesNotMatch(english, /starter5h|5 hours|\$29\.99|\$9\.99/);
  assert.match(english, /Save \$59\.98/);
  assert.match(english, /\$79\.99<\/strong><span>USD \/ 30 days[\s\S]+data-checkout="monthly"/);
  assert.match(english, /\$179\.99<\/strong><span>USD \/ 90 days[\s\S]+data-checkout="quarterly"/);
  assert.doesNotMatch(pricing, /demo-checkout|模拟结算|interviewcoder\.co/i);
});

test('the Windows manual is reachable from the homepage and has local chapter and style links', () => {
  assert.match(html, /<nav aria-label="主导航">[\s\S]*?href="\/manual"[\s\S]*?<\/nav>/);
  assert.match(html, /href="\/manual">查看安装说明/);
  const manual = readPage('manual.html');
  const [, sidebar] = manual.match(/<aside class="manual-sidebar">([\s\S]*?)<\/aside>/);
  const chapterLinks = Array.from(sidebar.matchAll(/data-help-chapter="([^"]+)"/g), ([, id]) => id);
  assert.deepEqual(chapterLinks, ['install', 'interview', 'written', 'shortcuts', 'window-controls', 'troubleshooting', 'account-support']);
  for (const id of chapterLinks) assert.ok(manual.includes('id="' + id + '"'));
  const assets = Array.from(manual.matchAll(/<(?:img |link rel="stylesheet" )[^>]*?(?:src|href)="([^"]+)"/g), ([, asset]) => asset);
  assert.equal(assets.length, 4);
  assert.ok(assets.includes('/site/wechat-contact.png'));
  const footer = manual.match(/<footer\b[\s\S]*?<\/footer>/)[0];
  assert.match(footer, /href="#"[^<]*<\/a><a href="\/support"/);
  assert.doesNotMatch(footer, /href="\/overview"/);
  assert.match(sidebar, /popovertarget="wechat-help"/);
  for (const asset of assets) {
    const relative = asset.replace('/site/guide/', 'guide-images/').replace('/site/', '');
    assert.ok(fs.statSync(path.join(website, relative)).isFile());
  }
});

test('product pages share navigation and resolve links to public sections', () => {
  const products = ['interview', 'written', 'privacy', 'pricing'];
  const helpChapters = ['interview', 'written', 'shortcuts', 'window-controls', 'troubleshooting', 'account-support'];
  const routes = new Map([['/en/affiliate', 'affiliate-en.html'], ['/affiliate', 'affiliate.html'], ['/overview', 'index.html'], ['/zh', 'index.html'], ['/en/manual', 'manual-en.html'],
    ['/', 'index.html'], ['/questions', 'questions.html'], ['/en/questions', 'questions-en.html'],
    ...require('../tools/practice-pages.cjs').pages.map(({slug})=>['/'+slug,slug+'.html']),
    ...['terms', 'privacy-policy', 'refund-policy'].flatMap(name => [
      ['/' + name, name + '.html'], ['/en/' + name, name + '-en.html'],
    ]),
    ['/my-account', 'my-account.html'], ['/en/my-account', 'my-account.html'],
    ['/support', 'support-tickets.html'], ['/en/support', 'support-tickets.html'],
    ...helpChapters.flatMap(name => [['/manual/' + name, 'manual.html'], ['/en/manual/' + name, 'manual-en.html']]),
    ...products.map(name => ['/en/' + name, name + '-en.html']),
    ...[...products, 'manual', 'en']
      .map(name => ['/' + name, name + '.html'])]);
  const contents = new Map([...routes].map(([route, file]) => [route, readPage(file)]));
  for (const page of ['/', '/en', '/manual', '/en/manual', ...products.flatMap(name => ['/' + name, '/en/' + name])]) {
    const content = contents.get(page);
    const [, nav] = content.match(/<nav aria-label="(?:主导航|Main navigation)">([\s\S]*?)<\/nav>/);
    assert.match(nav, /<!-- site-account -->\s*<a class="nav-language"/);
    const destinations = Array.from(nav.matchAll(/href="([^"]+)"/g), ([, href]) => href);
    const english = page === '/en' || page.startsWith('/en/');
    assert.match(nav, english
      ? /<a href="\/en\/manual"[^>]*>Help<\/a>/
      : /<a href="\/manual"[^>]*>帮助<\/a>/);
    const home = english ? '/en' : page === '/' ? '/' : '/overview';
    const prefix = english ? '/en' : '';
    const alternate = ({ '/': '/en', '/en': '/?lang=zh', '/manual': '/en/manual' })[page]
      || (english ? page.slice(3) + '?lang=zh' : '/en' + page);
    assert.deepEqual(destinations, [
      home, ...products.map(name => prefix + '/' + name), english ? '/en/manual' : '/manual',
      alternate,
    ]);
    const locale = english ? 'zh-CN' : 'en';
    const languageLabel = english ? '中文' : 'English';
    assert.ok(nav.endsWith(
      `<a class="nav-language" lang="${locale}" hreflang="${locale}" href="${destinations.at(-1)}">${languageLabel}</a>`,
    ));
    if (page === '/') assert.match(nav, /^<a href="\/" aria-current="page">首页<\/a>/);
    if (page === '/en') assert.match(nav, /^<a href="\/en" aria-current="page">Home<\/a>/);
    const downloadTarget = page === home ? '#download' : home + '#download';
    assert.ok(content.includes(`class="nav-cta" href="${downloadTarget}"`));
    for (const [, href] of content.matchAll(/href="([^"]+)"/g)) {
      if (href.startsWith('mailto:')) continue;
      if (href.startsWith('https:') || href.startsWith('/site/') || ['/dashboard', '/downloads/offerwinner.zip', '/downloads/windows-setup.exe'].includes(href)) continue;
      const [route, section] = href.split('#');
      const target = route.split('?')[0] || page;
      assert.ok(contents.has(target), page + ' → ' + href);
      if (section) assert.ok(contents.get(target)?.includes('id="' + section + '"'), page + ' → ' + href);
    }
  }
});

test('homepage footers link to the separate product pages without the retired role guides', () => {
  for (const page of [html, readPage('en.html')]) {
    const footer = page.match(/<footer\b[\s\S]*?<\/footer>/)[0];
    assert.doesNotMatch(footer, /Role guides|aria-label="岗位"|href="\/(?:coding-interview|financial-analyst-interview)"/);
    const prefix = page.includes('<html lang="en">') ? '/en' : '';
    assert.ok(footer.includes('href="' + prefix + '/interview"'));
    assert.ok(footer.includes('href="' + prefix + '/written"'));
    assert.doesNotMatch(footer, /href="\/dashboard"|href="\/(?:en\/)?my-account"/);
  }
});

test('the account header matches the product navigation in both languages', () => {
  const header = page => page.match(/<header class="header">[\s\S]*?<\/header>/)[0];
  const nav = page => header(page).match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
  const paths = (markup, attribute) => Array.from(markup.matchAll(new RegExp(' ' + attribute + '="([^"]+)"', 'g')), ([, path]) => path);
  const account = readPage('my-account.html');
  const pricing = readPage('pricing.html');
  const englishPricing = readPage('pricing-en.html');
  assert.deepEqual(paths(nav(account), 'href').slice(0, -1), paths(nav(pricing), 'href').slice(0, -1));
  assert.deepEqual(paths(nav(account), 'data-english-href'), paths(nav(englishPricing), 'href').slice(0, -1));
  assert.match(header(account), /<header class="header"><div class="wrap nav">[\s\S]*class="brand-mark"/);
  assert.match(header(account), /class="nav-cta" href="\/overview#download" data-english-href="\/en#download"/);
  assert.match(nav(account), /<!-- site-account -->\s*<a class="nav-language"/);
});

test('privacy page scopes the viewer illustration to supported capture', () => {
  const privacy = readPage('privacy.html');
  assert.match(privacy, /对方的共享视角[\s\S]*?你的本机视角[\s\S]*?id="overlay"><!-- workspace:written -->/);
  assert.equal((privacy.match(/id="overlay"/g) || []).length, 1);
  assert.match(privacy, /支持窗口保护的捕获方式|支持捕获保护时/);
  assert.doesNotMatch(privacy, /aria-label="功能支持矩阵"|<video\b/);
  assert.doesNotMatch(privacy, /href="\/manual#window-controls"/);
  assert.match(privacy, /id="views"[^]*?<\/section>\s*<\/main>\s*<footer\b/);
  for (const page of [html, privacy]) assert.doesNotMatch(page, /Interview Coder|Cluely|Final Round AI/);
});

for (const en of [false, true]) {
  const suffix = en ? '-en.html' : '.html';
  test('localized interview and coding previews with matching links ' + suffix, () => {
    const interview = readPage('interview' + suffix);
    const written = readPage('written' + suffix);
    for (const [mode, page] of [['interview', interview], ['written', written]]) {
      const hero = page.match(/<main>[\s\S]*?<\/main>/)[0];
      assert.ok(hero.includes('href="' + (en ? '/en' : '/overview') + '#download"'));
      assert.ok(hero.includes('href="' + (en ? '/en' : '') + '/manual/' + mode + '"'));
      assert.match(hero, /demo-window[\s\S]*OfferWinner[\s\S]*<kbd>Ctrl<\/kbd> <kbd>Enter<\/kbd>/);
      assert.doesNotMatch(hero, /first_repeat|std::move|<button\b/);
      if (en) assert.doesNotMatch(hero, /[\u4e00-\u9fff]/);
    }
    assert.match(interview, en ? /Listening[\s\S]*Tell me a little about yourself[\s\S]*Backend[\s\S]*Desktop[\s\S]*AI apps/ :
      /正在收音[\s\S]*请简单介绍一下自己吧[\s\S]*服务端[\s\S]*客户端[\s\S]*AI 应用/);
    assert.match(written, en ? /Valid Parentheses[\s\S]*isValid[\s\S]*5\/5 samples passed/ :
      /有效的括号[\s\S]*isValid[\s\S]*样例通过 5\/5/);
    assert.match(written, /stack&lt;[\s\S]*st\.push\(c\)[\s\S]*st\.pop\(\)[\s\S]*st\.empty\(\);/);
  });
}
test('privacy omits the compatibility record and usage scenario sections', () => {
  assert.doesNotMatch(readPage('privacy.html'), /id="(?:compatibility|scenarios)"|隐私与兼容实测记录|面试和笔试分别怎么用/);
});
for (const name of ['pricing', 'interview', 'written', 'privacy']) {
test(name + ' footer places the manual before the ticket link', () => {
  const page = readPage(name + '.html');
  const footer = page.match(/<footer\b[\s\S]*?<\/footer>/)[0];
  assert.match(footer, /href="\/manual"[^<]*<\/a>[\s\S]*?<a href="\/support"/);
  assert.doesNotMatch(footer, /href="\/overview"/);
  assert.match(page, name === 'privacy' ? /id="wechat-help" popover/ : /class="wechat-corner"/);
});
}
test('localized headlines introduce the stats and pricing skips duplicate platform lists', () => {
  for (const [home, pricing, title, subtitle] of [
    ['index.html','pricing.html','AI 实时助攻 轻松拿OFFER','实时转写 · 截图解题 · 会话复盘'],
    ['en.html','pricing-en.html','Real-Time AI Help. Land Your Offer.','Live transcripts · Coding help · Interview reviews'],
  ]) {
    const page = readPage(home);
    const intro = page.slice(page.indexOf('class="offer-headline"'), page.indexOf('class="stat-pair"'));
    assert.ok(intro.replace(/<[^>]+>/g,'').includes(title));
    assert.ok(intro.includes(subtitle));
    const plans = readPage(pricing);
    assert.doesNotMatch(plans, /pricing-logos|\/site\/platforms\/|platform-name/);
    assert.doesNotMatch(plans, /home-reviews|review-grid/);
    assert.match(plans, /class="pricing-plans"[\s\S]*<\/section>\s*<section class="wrap pricing-faq"/);
    assert.match(page, /home-platforms[\s\S]*<section class="home-reviews"[\s\S]*?<\/section>\s*<section class="home-questions"/);
    const samples = page.split('class="home-reviews"')[1].split('</section>')[0];
    assert.equal((samples.match(/<article>/g) || []).length, 6);
    const english = home === 'en.html';
    assert.ok(samples.includes(english ? 'User reviews <span>Examples' : '用户评价 <span>示例'));
    assert.equal(samples.split(english ? '<b>Anonymous</b>' : '<b>匿名用户</b>').length - 1, 6);
    assert.equal(samples.split('★★★★★').length - 1, 6);
    for (const [, card] of samples.matchAll(/<article>([\s\S]*?)<\/article>/g)) {
      assert.doesNotMatch(card, /模拟评价|Mock review/);
      assert.match(card, /<p>.*<strong>[^<]+<\/strong>.*<\/p>/);
    }
    assert.doesNotMatch(samples, /<img|虚构|fictional|review-avatars|使用场景|Use cases/);
    assert.doesNotMatch(readPage('product.css'), /review-avatars/);
  }
});
test('the account link precedes the language switch and the Windows button links to the homepage', () => {
  for (const name of ['interview', 'written', 'privacy', 'pricing', 'manual']) {
    const page = readPage(name + '.html');
    const nav = page.match(/<nav aria-label="主导航">([\s\S]*?)<\/nav>/)[1];
    assert.match(nav, />帮助<\/a>\s*<!-- site-account -->\s*<a class="nav-language"[^>]*>English<\/a>$/);
    assert.match(page, /class="nav-cta" href="\/overview#download"/);
  }
});

test('WeChat checkout keeps the selected amount and resets on direct support entry', () => {
  const fields = {};
  const dialog = {
    querySelector(selector) { return fields[selector] ??= {}; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  const buttons = [['1 小时包', '¥28'], ['5 小时包', '¥98'], ['10 小时包', '¥168'], ['', '']].map(([wechat, textContent]) => ({
    dataset: { wechat }, closest: () => ({ querySelector: () => ({ textContent }) }),
  }));
  vm.runInNewContext(readPage('wechat.js'), {
    document: { querySelector: () => dialog, querySelectorAll: () => buttons },
  });
  const toggle = fields['.wechat-switch'];
  for (const [index, amount] of ['¥28', '¥98', '¥168'].entries()) {
    buttons[index].onclick();
    assert.equal(dialog.open, true);
    assert.equal(fields.img.src, '/site/wechat-payment.png');
    fields.img.onload();
    toggle.onclick();
    assert.equal(fields.img.hidden, true);
    assert.equal(fields.img.src, '/site/wechat-contact.png');
    assert.ok(fields['#wechat-plan'].textContent.includes(amount));
    toggle.onclick();
    assert.equal(fields.img.src, '/site/wechat-payment.png');
    fields['.wechat-close'].onclick();
  }
  buttons[3].onclick();
  assert.equal(fields.img.src, '/site/wechat-contact.png');
  assert.equal(toggle.hidden, true);
  assert.doesNotMatch(fields['#wechat-plan'].textContent, /¥/);
  fields.img.onerror();
  assert.equal(fields['.wechat-error'].hidden, false);
});

test('English pages offer AI support while Chinese pages keep the contact QR', () => {
  for (const en of [false, true]) {
    const files = ['interview', 'written', 'privacy', 'pricing', 'manual'].map(name => name + (en ? '-en' : ''));
    for (const file of [en ? 'en' : 'index', ...files]) {
      const page = readPage(file + '.html');
      if (en) {
        assert.match(page, /id="ask-support"[^>]*>AI support</);
        assert.match(page, /src="\/site\/chat.js"/);
        assert.doesNotMatch(page, /wechat-corner|wechat-contact\.png/);
      } else {
        const compact = ['manual', 'privacy', 'index'].includes(file);
        const cards = page.match(compact
          ? /<div id="wechat-help" popover>[\s\S]*?<\/div>/g
          : /<aside class="wechat-corner"[^>]*>[\s\S]*?<\/aside>/g) || [];
        if (compact) {
          assert.doesNotMatch(page, /wechat-corner/);
          assert.match(page, /<button type="button" popovertarget="wechat-help">微信客服/);
        }
        assert.equal(cards.length, 1);
        assert.match(cards[0], /<img src="\/site\/wechat-contact\.png"[^>]*alt="微信客服二维码"/);
        assert.match(cards[0], /微信扫码添加/);
        assert.doesNotMatch(cards[0], /hidden|<dialog|wechat-payment/);
        assert.doesNotMatch(page, /id="ask-support"|src="\/site\/chat.js"/);
        assert.match(page, /<footer\b[\s\S]*href="\/support">提交工单<\/a>/);
      }
      assert.doesNotMatch(page, /AI 客服|WeChat support|support-form|support-question|AI 产品客服/i);
    }
  }
});

test('AI support consumes split stream records and rejects missing completion or rate limiting', async () => {
  const script = readPage('chat.js');
  const read = vm.runInNewContext(script.slice(script.indexOf('async function requestSupport')) + '\nrequestSupport',
    { fetch: async () => response, TextDecoderStream });
  const parts = [];
  let response = new Response(new ReadableStream({
    start(controller) {
      for (const piece of ['{"text":"A', 'B"}\n{"text":"C"}\n{"done":true}\n']) {
        controller.enqueue(new TextEncoder().encode(piece));
      }
      controller.close();
    },
  }));
  await read([], undefined, text => parts.push(text));
  assert.deepEqual(parts, ['AB', 'C']);
  response = new Response('{"text":"partial"}\n');
  await assert.rejects(read([], undefined, () => {}), /incomplete/);
  response = new Response(null, { status: 429 });
  await assert.rejects(read([], undefined, () => {}), /busy/);
});

test('localized help includes steps, keyboard scenarios and expandable issues', () => {
  for (const suffix of ['', '-en']) {
    const manual = readPage('manual' + suffix + '.html');
    assert.doesNotMatch(manual, /guide\/(voice|review|toolbar)\.png/);
    assert.equal(manual.match(/class="help-steps"/g).length, 3);
    assert.equal(manual.match(/<th scope="col">/g).length, 3);
    assert.equal(manual.match(/<details id="/g).length, 5);
    assert.match(manual, /<details id="install-launch" open>/);
    const privacy = readPage('privacy' + suffix + '.html');
    assert.equal(privacy.match(/data-viewer=/g).length, 3);
    assert.equal(privacy.match(/data-collapse/g).length, 1);
    assert.doesNotMatch(privacy, /practice-answer\.png/);
  }
});

test('Windows downloads link to localized ZIP instructions and SmartScreen guidance', () => {
  for (const en of [false, true]) {
    const home = readPage(en ? 'en.html' : 'index.html');
    const guide = readPage(en ? 'manual-en.html' : 'manual.html').match(/<section class="manual-section" id="install">[\s\S]*?<\/section>/)[0];
    assert.ok(home.includes('href="' + (en ? '/en' : '') + '/manual#windows-security"'));
    for (const page of [home, guide]) {
      assert.match(page, /href="\/downloads\/offerwinner\.zip" download="OfferWinner-Windows\.zip"/);
      assert.ok(page.includes(en ? 'Extract All' : '全部解压'));
      assert.ok(page.includes('OfferWinner.exe'));
    }
    for (const term of ['id="windows-security"', 'SmartScreen', 'Microsoft Defender', 'offerwinner.com',
      en ? 'Do not disable' : '不要关闭', en ? 'threat is detected' : '发现威胁']) assert.ok(guide.includes(term));
  }
});

test('public download metadata and localized help never send users to the bridge ZIP', () => {
  const root = path.resolve(__dirname, '../website');
  for (const dir of [root, path.join(root, 'questions')]) {
    for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.html'))) {
      const page = fs.readFileSync(path.join(dir, name), 'utf8');
      assert.doesNotMatch(page, /"downloadUrl":\s*"\/downloads\/windows"|Interview Assistant\.exe|Interview-Assistant-Windows-x64/i, name);
    }
  }
  for (const en of [false, true]) {
    const guide = fs.readFileSync(path.join(root, en ? 'manual-en.html' : 'manual.html'), 'utf8');
    assert.ok(guide.includes(en ? '/guide/welcome.png' : '/guide/welcome-zh.png'));
    for (const text of ['1.16.42', '1.16.43', 'id="windows-update"', en ? 'Task Manager' : '任务管理器']) {
      assert.ok(guide.includes(text));
    }
  }
});
