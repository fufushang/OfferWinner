// Refresh static metadata after editing visible titles, descriptions or FAQ answers.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const folder = path.join(__dirname, '../website');
const bank = require('./question-pages.cjs');
const library = require('./interview-guides.cjs');
const guides = new Map(library.guides.map(g => [g.route,g]));
const practice = require('./practice-pages.cjs');
const lessons = new Map(practice.pages.map(p => [p.slug,p]));
fs.mkdirSync(path.join(folder, 'questions'), {recursive:true});
const pages = {
  '/': 'index', '/en': 'en', '/interview': 'interview', '/written': 'written',
  '/privacy': 'privacy', '/pricing': 'pricing', '/manual': 'manual',
  '/en/manual': 'manual-en',
  '/en/interview': 'interview-en', '/en/written': 'written-en',
  '/en/privacy': 'privacy-en', '/en/pricing': 'pricing-en',
  ...Object.fromEntries(bank.slugs.map(slug => ['/' + slug, slug])),
  ...Object.fromEntries(bank.slugs.map(slug => ['/en/' + slug, slug + '-en'])),
  ...Object.fromEntries([...library.hubs,...library.chapters].map(g => [g.route, 'questions/' + g.slug + '-en'])),
  '/terms': 'terms', '/en/terms': 'terms-en',
  '/privacy-policy': 'privacy-policy', '/en/privacy-policy': 'privacy-policy-en',
  '/refund-policy': 'refund-policy', '/en/refund-policy': 'refund-policy-en',
  ...Object.fromEntries(practice.pages.map(p => ['/'+p.slug,p.slug])),
};
const organization = { '@type': 'Organization', '@id': '/#organization', name: 'OfferWinner', url: '/' };
const software = { '@type': 'SoftwareApplication', '@id': '/#software', name: 'OfferWinner',
  operatingSystem: 'Windows', applicationCategory: 'BusinessApplication', downloadUrl: '/downloads/windows-setup.exe',
  publisher: { '@id': organization['@id'] } };

function visibleText(markup) {
  return markup.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

for (const [route, name] of Object.entries(pages)) {
  if (process.argv.includes('--practice-only') && !lessons.has(name)) continue;
  if (process.argv.includes('--zh-product-only') && !['index','interview'].includes(name)) continue;
  if (process.argv.includes('--guides-only') && route !== '/en/questions' && !guides.has(route)) continue;
  const file = path.join(folder, name + '.html');
  const slug = name.replace(/-en$/, '');
  const isBank = bank.slugs.includes(slug);
  const guide = guides.get(route);
  const source = lessons.has(name) ? practice.render(lessons.get(name)) :
    guide ? library.render(guide) : isBank ? bank.render(slug, name.endsWith('-en')) : fs.readFileSync(file, 'utf8');
  const html = source.replace(/<!-- seo:start -->[\s\S]*?<!-- seo:end -->\s*/g, '')
    .replace(/ *<link rel="alternate" [^>]+>\s*/g, '');
  const page = { '@type': 'WebPage', '@id': route + '#page', url: route,
    inLanguage: html.match(/<html lang="([^"]+)"/)[1], name: html.match(/<title>([^<]+)<\/title>/)[1],
    description: html.match(/<meta name="description" content="([^"]+)"/)[1], about: { '@id': software['@id'] } };
  if (isBank || guide) {
    delete page.about;
    page['@type'] = slug === 'questions' ? 'CollectionPage' : 'WebPage';
    page.publisher = { '@id': organization['@id'] };
  }
  if (guide) {
    const hub = guide.hub;
    page['@type'] = hub ? 'Article' : 'CollectionPage';
    page.headline = guide.title;
    page.author = { '@id': organization['@id'] };
    if (guide !== library.root) page.isPartOf = { '@id': (hub?.route || '/en/questions') + '#page' };
    if (hub) {
      page.articleSection = guide.heading;
      page.citation = [...new Set(guide.questions.map(q=>guide.company.sources[q.source-1].url))];
    } else if (!guide.refs) {
      const children = guide === library.root ? library.hubs : library.chapters.filter(ch=>ch.hub===guide);
      page.hasPart = children.map(g => ({ '@id':g.route + '#page', name:g.title }));
    }
    const trail = [...new Set([library.root, hub, guide].filter(Boolean))];
    if (trail.length>1) page.breadcrumb = { '@type': 'BreadcrumbList', itemListElement: trail.map((item,i) =>
      ({ '@type':'ListItem', position:i+1, name:item.title, item:item.route })) };
  }
  const faq = name.startsWith('pricing') ? html : html.match(/<section[^>]* id="questions"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  if (faq) {
    const questions = [...faq.matchAll(/<details(?: open)?><summary>(.*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)];
    if (!questions.length) throw Error('Missing FAQ content: ' + file);
    page['@type'] = 'FAQPage';
    page.mainEntity = questions.map(([, q, a]) => ({ '@type': 'Question', name: visibleText(q),
      acceptedAnswer: { '@type': 'Answer', text: visibleText(a) } }));
  }
  const head = ['<!-- seo:start -->', '<link rel="canonical" href="' + route + '">'];
  const chineseRoute = route === '/en' ? '/' : route.replace(/^\/en\//, '/');
  const englishRoute = chineseRoute === '/' ? '/en' : '/en' + chineseRoute;
  if (!guide && pages[englishRoute]) {
    head.push('<link rel="alternate" hreflang="zh-CN" href="' + chineseRoute + '">',
      '<link rel="alternate" hreflang="en" href="' + englishRoute + '">');
  }
  const graph = [organization, software, page];
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2);
  head.push('<script type="application/ld+json">', json.replace(/</g, '\\u003c'), '</script>',
    '<script defer src="/site/events.js"></script>', '<!-- seo:end -->');
  fs.writeFileSync(file, html.replace('</head>', head.join('\n') + '\n</head>'));
}
if (process.argv.includes('--zh-product-only')) return;
const urls = Object.keys(pages).map(route => '  <url><loc>{{SITE_ORIGIN}}' + route + '</loc></url>');
fs.writeFileSync(path.join(folder, 'sitemap.xml'), ['<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n'));
