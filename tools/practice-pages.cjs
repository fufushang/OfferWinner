'use strict';

const pages = [
  {
    slug:'ai-interview-assistant', label:'AI面试助手入门', title:'AI面试助手怎么用？从实时字幕到回答提纲',
    intro:'第一次使用 OfferWinner，可以先练一道自我介绍题。用实时字幕确认听到的问题，再把简历里的经历整理成一段能自然讲出来的回答。',
    prompt:'请用一分钟介绍自己，重点说说你为什么适合这个岗位。',
    example:'先说与岗位相关的经验，再给一个你亲手解决的问题，最后说明这段经验能怎样帮助新团队。',
    steps:[
      ['准备一段经历','在 Windows 客户端添加简历，选一个与目标岗位相关的项目。先记下你负责的部分、遇到的限制和最终结果。去掉客户姓名、联系方式和内部数据。'],
      ['核对问题，再请求提纲','打开面试模式，请练习伙伴读出上面的问题。确认字幕保留了“一分钟”和“适合这个岗位”两个限制，再点「立即回答」。如果漏掉关键词，先补全问题。'],
      ['离开提纲再讲一次','把提纲缩成三个提示词，计时讲一遍。请对方复述你最突出的能力。如果对方只记住了公司名称，下一轮就把具体行动放到前面。']
    ],
    question:'准备时需要一直看着字幕吗？', answer:'第一遍可以对照字幕找出漏听的条件。第二遍只在回答结束后核对，看看自己能否独立抓住重点。',
    link:'/interview', action:'查看面试界面'
  },
  {
    slug:'mock-interview', label:'模拟面试', title:'AI模拟面试练习：和搭档完成一轮 15 分钟面试',
    intro:'找一位朋友扮演面试官，用 OfferWinner 记录问题并生成回答提纲。下面这套双人练习把 15 分钟分给开场、追问和复盘，适合面试前排练。',
    prompt:'如果交付日期提前一周，你会怎么调整计划？',
    example:'让搭档在你回答后加一个限制，例如“客户不同意删功能”。第二次回答要解释这个变化会怎样影响你的决定。',
    steps:[
      ['第 1 到 3 分钟 · 说明背景','双方先约定练习范围和是否保存记录。请搭档读题，你用一句话确认目标，再问清哪些资源可调、哪些要求必须满足。'],
      ['第 4 到 10 分钟 · 连续追问','先独立回答，再点「立即回答」对照提纲。请搭档只追问一个模糊点，例如“谁来决定优先级”。第二轮加上负责人和判断标准。'],
      ['第 11 到 15 分钟 · 给回答打分','按三个问题各记一分。是否明确了目标？有没有说出取舍？是否给了可执行的下一步？把没得分的部分重讲一遍，保留最简洁的版本。']
    ],
    question:'没有搭档时怎么练？', answer:'从题库挑一道没练过的题，先录下自己的口头回答，再对照参考思路找遗漏。隔一天换一个限制重新作答。',
    link:'/questions', action:'从题库选一道题'
  },
  {
    slug:'interview-tools', label:'工具选择', title:'AI面试辅助工具怎么选？用同一道题比较四项能力',
    intro:'选面试工具时，先确定自己最常卡在哪一步。用同一段对话测试转写、追问、简历关联和数据处理方式，再决定是否适合长期使用。',
    prompt:'你在订单项目里负责什么？如果请求重复到达，怎样避免重复扣款？',
    example:'先说出“订单、幂等、重试”三个词，再问“第一次超时怎么办”。检查第二次回答能否继续围绕同一笔订单。',
    steps:[
      ['听得准吗？','让两个人轮流说话，分别记录漏掉的术语和说话人混淆次数。只需要会后整理时，可以优先比较转写质量和导出方式。'],
      ['能接住追问吗？','用一份简化简历测试。看工具能否保留项目背景，能否把你亲自做过的工作与建议方案分开。若回答凭空添加了技术栈，就记为一次错误。'],
      ['数据和费用合适吗？','确认音频、文字和截图会发给哪些服务，试用从什么时候开始计时。OfferWinner 的语音转写和模型回答涉及外部服务，测试时请使用虚构案例。']
    ],
    question:'只练算法题也要测试语音吗？', answer:'可以先测题目输入、代码解释和样例运行。需要练习口述复杂度或英文沟通时，再增加语音环节。',
    link:'/privacy', action:'查看隐私与兼容说明'
  },
  {
    slug:'interview-transcription', label:'实时转写', title:'面试语音实时转文字：麦克风与系统声音排查指南',
    intro:'面试字幕只显示自己或只显示对方时，先分别检查麦克风和系统声音。用两句不同的测试语，可以快速判断问题出在哪一路。',
    prompt:'自己说“今天练习项目介绍”，请对方说“请说明你的分工”。',
    example:'只看到第一句，先查系统播放设备。只看到第二句，先查麦克风。两句都有但重复出现，戴上耳机再测一次。',
    steps:[
      ['确认自己的声音','打开「音频与设备」，对着麦克风说一句完整的话。音量条不动时，检查耳机静音键、Windows 输入设备和麦克风权限。'],
      ['确认对方的声音','请通话伙伴说话，观察系统音频音量条。如果你能听到声音但音量条不动，核对会议软件实际使用的扬声器，尤其是刚连接蓝牙耳机时。'],
      ['区分采集和识别问题','两路音量都正常却没有字幕时，确认已经开始练习、网络可用。用一句短句重新测试。只有人名或术语出错时，在请求回答前先校对问题。']
    ],
    question:'可以用扬声器练习吗？', answer:'可以，但麦克风可能再次拾取对方的声音。出现双份字幕时，先用耳机隔开声音，再判断是否需要调整设备。',
    link:'/manual/troubleshooting', action:'打开故障排查'
  },
  {
    slug:'resume-interview', label:'简历追问', title:'AI简历面试练习：把一行项目经历拆成三道追问',
    intro:'把简历中的一句成果描述拆成背景、个人行动和验证方法。用 OfferWinner 对照回答提纲，找出面试官最可能继续追问的地方。',
    prompt:'你写了“优化报表加载速度”，当时最慢的是哪一步？',
    example:'示例回答可以从一次排查讲起。“我把耗时拆成查询、传输和渲染三段，发现重复查询占用了大部分时间。”请根据实际经历替换细节。',
    steps:[
      ['追问一 · 为什么要做？','回忆谁最先反馈问题、在什么操作下出现、影响多少人。用一句具体的用户场景代替“体验不太好”。'],
      ['追问二 · 哪一步由你完成？','请搭档问“谁决定采用这个方案”。回答时区分团队决定和你的贡献，例如你负责复现、定位和对比测试，同事负责发布。'],
      ['追问三 · 怎样证明结果？','对照简历核实指标口径。说明数据量、测试环境和比较时间。没有原始数据就讲可复现的检查方法，删掉提纲里无法确认的数字。']
    ],
    question:'简历里没有项目经验怎么办？', answer:'可以选课程作业、社团活动或实习任务。把“我做了什么决定、遇到了什么困难、下次会怎么改”分别写成一句话。',
    link:'/interview#project-practice', action:'继续练项目追问'
  },
  {
    slug:'english-interview', label:'英语面试', title:'英语面试AI助手练习指南：英文自我介绍与追问示例',
    intro:'用三句英文说明个人职责，再练习听懂追问。通过 OfferWinner 的实时字幕核对关键词，最后脱离提示完成一次口头回答。',
    prompt:'Tell me about a time you fixed a problem for a customer.',
    example:'A customer could not export a large report. I traced the failure to a timeout and split the export into smaller jobs. The customer could then download the full report.',
    steps:[
      ['听清问题的范围','“A time”要求讲一次具体经历。“For a customer”要求说明用户受到的影响。先记下这两个条件，再决定要用哪个项目。'],
      ['练习澄清问题','如果听到“How did you handle it?”却不确定指什么，可以问“Do you mean the technical fix or the conversation with the customer?” 等对方说明后再回答。'],
      ['把团队成果改成个人行动','请搭档追问“What was your role?” 试着用“I traced…”, “I tested…”或“I explained…”开头。每次只讲一项真实行动，让对方有机会继续追问。']
    ],
    question:'字幕里技术名词识别错了怎么办？', answer:'先根据语境确认原词。如果会影响回答，可以说“Just to clarify, did you say cache or cash?” 确认后再继续。',
    link:'/en/questions', action:'打开英文面试题库'
  },
  {
    slug:'coding-assistant', label:'编程笔试', title:'AI编程笔试助手：从截图读题到 C++、Python 样例校验',
    intro:'用 OfferWinner 练习编程题时，先确认题目和输入格式，再运行样例。下面用一道连续区间题，演示怎样发现容易漏掉的边界条件。',
    prompt:'给定一个非空整数数组，求非空连续子数组的最大和。',
    example:'输入 [-3, -1, -2]，正确答案是 -1。如果程序输出 0，检查是否允许了空区间，或把初始答案设成了 0。',
    steps:[
      ['校对截图里的约束','在笔试模式中按 Ctrl + H 截图或直接粘贴题目。检查负号、数组长度和“非空”两个字。确认题目要求返回最大和，还是还要返回区间下标。'],
      ['先说思路再看代码','考虑以当前位置结尾的最佳区间。每读到一个数，比较从这个数重新开始与接在前一个区间之后的结果。用第一个元素初始化，遍历时同步更新全局最大值。'],
      ['换三组输入测试','用 C++ 或 Python 校验样例。单元素 [5] 应得到 5，混合数组 [2, -1, 3] 应得到 4，再试上面的全负数组。按题目规定的格式输入数据。']
    ],
    question:'样例通过就说明代码正确吗？', answer:'还要检查数量级和整数范围。这个思路只遍历一次，额外保留两个数。用 C++ 时，特别检查连续求和是否可能超出整数类型的范围。',
    link:'/manual/written', action:'查看笔试操作说明'
  },
  {
    slug:'ai-interview-download', label:'Windows 下载', title:'OfferWinner AI面试助手下载与安装指南（Windows x64）',
    intro:'从 OfferWinner 官网获取 Windows x64 安装包。下载免费，开始面试或笔试练习前请查看账号里的剩余试用时间和当前套餐。',
    prompt:'安装前先确认电脑的系统类型',
    example:'在 Windows 设置中打开「系统」→「系统信息」或「关于」，查看系统类型。如果显示基于 x64 的处理器和 64 位操作系统，可使用下方安装包。',
    steps:[
      ['确认下载来源','使用本页的官网下载链接。下载完成后在浏览器下载列表中找到 OfferWinner 安装程序。来源不明或文件异常时请停止运行，回到官网重新获取。'],
      ['安装并登录','双击安装包，按安装向导操作。打开客户端后登录，先确认账号与剩余时间。遇到系统安全提示时，请先核对来源和安装说明。'],
      ['第一次开练前','语音练习先检查麦克风与系统音频，编程练习先准备一道可公开使用的样例题。结束后回到控制台，确认练习已结束。']
    ],
    question:'可以在手机上安装这个文件吗？', answer:'此处提供的是 Windows x64 的 EXE 安装包。手机上可以先阅读帮助或浏览题库，之后在 Windows 电脑上打开本页下载。',
    link:'/downloads/windows-setup.exe', action:'下载 Windows x64 安装包'
  }
];

function render(page) {
  const links = pages.map(p => '<a href="/'+p.slug+'"'+(p===page?' aria-current="page"':'')+'>'+p.label+'</a>').join('\n');
  const steps = page.steps.map(([heading,body]) => '<li><h2>'+heading+'</h2><p>'+body+'</p></li>').join('\n');
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${page.title}${page.title.includes('OfferWinner')?'':'｜OfferWinner'}</title>
  <meta name="description" content="${page.intro.includes('OfferWinner')?'':'OfferWinner 面试练习指南。'}${page.intro}">
  <link rel="stylesheet" href="/site/product.css">
  <link rel="stylesheet" href="/site/practice.css">
</head>
<body>
<header class="header"><div class="wrap nav">
  <a class="brand" href="/overview"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Offer<span>Winner</span></a>
  <nav aria-label="主导航"><a href="/interview">面试</a><a href="/written">笔试</a><a href="/pricing">定价</a><a href="/manual">帮助</a></nav>
  <a class="nav-cta" href="/overview#download">下载 Windows 版</a>
</div></header>
<main class="wrap practice">
  <article>
    <p class="topic">面试练习指南　/　${page.label}</p>
    <h1>${page.title}</h1>
    <p>${page.intro}</p>
    <section class="example"><h2>${page.prompt}</h2><p>${page.example}</p></section>
    <a class="primary" href="${page.link}">${page.action} ↗</a>
    <ol>${steps}</ol>
    <section class="answer"><h2>${page.question}</h2><p>${page.answer}</p></section>
  </article>
  <aside><nav aria-label="练习指南"><strong>练习指南</strong>
${links}
  </nav><p>转写前请征得参与者同意。正式面试或笔试请遵守主办方规定。</p></aside>
</main>
<footer class="footer"><div class="wrap"><a href="/overview">OfferWinner 官网</a><a href="/terms">服务条款</a><a href="/privacy-policy">隐私政策</a><a href="/refund-policy">退款政策</a><a href="https://discord.com/" target="_blank" rel="noopener noreferrer">加入 Discord 社群</a><a href="mailto:support-cn@example.invalid">support-cn@example.invalid</a></div></footer>
</body>
</html>
`;
}
module.exports = {pages,render};
