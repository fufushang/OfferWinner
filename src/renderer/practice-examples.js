'use strict';

const practiceExamples = [
  {
    id: 'route', title: 'Route planning with a closed road',
    topic: '图论', difficulty: '中等',
    zh: {
      title: '封路后的最短路线',
      prompt: '对一张无向路网，计算指定封路前后从起点到终点的最小费用。想一想怎样记录并恢复实际路径。',
      constraints: '边权为正，两点之间最多一条路。无路可走时输出 -1。',
      answer: '分别运行两次 Dijkstra，第二次跳过封路的两个方向。从堆中取出距离最小的点时，丢弃已经过期的记录。每次更新距离时记下前驱，就能从终点倒推路线。第一组样例原路线费用为 18，封路后可走 A → B → D → E → F，费用为 19。',
      complexity: '邻接表和二叉堆实现的时间复杂度为 O((V + E) log V)，空间复杂度为 O(V + E)。',
    },
    io: '第一行是边数 m。接下来 m 行，每行是两个城市和边权。最后两行依次给出起终点和封闭道路的两个端点。输出一行，用空格隔开封路前后的最小费用。',
    samples: [
      {input:'9\nA B 7\nA C 4\nB C 2\nB D 4\nC D 9\nC E 11\nD E 3\nD F 12\nE F 5\nA F\nB C', expected:'18 19'},
      {input:'2\nA B 2\nB C 3\nA C\nB C', expected:'5 -1'},
      {input:'3\nA B 2\nA C 7\nB C 3\nA C\nA C', expected:'5 5'},
    ],
    prompt: 'Find a minimum-cost path from A to F in an undirected road network. Return the path and cost with all roads open, then repeat with road B–C closed in both directions.',
    example: 'Roads (cost): A–B 7, A–C 4, B–C 2, B–D 4, C–D 9, C–E 11, D–E 3, D–F 12, E–F 5.',
    constraints: 'All weights are positive. Only listed roads exist. Report unreachable if no path exists.',
    answer: 'All open: A–C–B–D–E–F costs 18. After closure: A–B–D–E–F costs 19. Skip the closed edge during Dijkstra relaxation and follow predecessors to reconstruct the path.',
    complexity: 'With adjacency lists and a binary heap: O((V + E) log V) time and O(V + E) space.'
  },
  {
    id: 'gap', title: 'Debugging integer overflow',
    topic: '调试', difficulty: '简单',
    zh: {
      title: '修复整数溢出',
      prompt: 'Java 方法 int beaconGap(int first, int second) { return Math.abs(first - second); } 在极端输入上会算错。找出原因并计算精确的绝对差。',
      constraints: '两个输入都是有符号 32 位整数。相同数字的差为 0，最大可能的差为 4294967295。',
      answer: '应在减法之前把操作数扩宽到 64 位，再取绝对值。Java 可用 Math.abs((long) first - second)，返回类型也要改成 long。C++ 用 long long，Python 的 int 可以直接存下结果。先做 32 位减法再转换，会保留错误的溢出结果。',
      complexity: '时间和空间复杂度均为 O(1)。',
    },
    io: '读入一行两个整数，输出一行精确的绝对差。可以用 Python 3 或 C++17 实现等价程序来跑样例。',
    samples: [
      {input:'12 -5', expected:'17'},
      {input:'2147483647 -2147483648', expected:'4294967295'},
      {input:'-2147483648 0', expected:'2147483648'},
      {input:'-10 -10', expected:'0'},
    ],
    prompt: 'Repair the Java method int beaconGap(int first, int second) { return Math.abs(first - second); }. Keep its name and input types. Return the exact absolute distance and explain the failing case.',
    example: 'beaconGap(12, -5) should return 17. For (2147483647, -2147483648) the broken method returns 1.',
    constraints: 'Both readings are signed 32-bit integers, including the extrema. Equal readings have gap zero.',
    answer: 'Return long and compute Math.abs((long) first - second). Widen before subtracting. The failing case wraps to -1 before Math.abs and its correct gap is 4294967295.',
    complexity: 'O(1) time and O(1) extra space.'
  },
  {
    id: 'buffer', title: 'Find the strongest sensor interval',
    topic: '数组', difficulty: '中等',
    zh: {
      title: '信号最强的连续区间',
      prompt: '一组读数记录了信号强度的变化。找出总变化值最大的非空连续区间，并返回区间和、起点和终点。',
      constraints: '下标从 0 开始，包含两端。并列时先选起点最早的区间，再选终点最早的。共有 1 到 100000 个整数，每个绝对值不超过 100000。',
      answer: '遍历读数，维护以当前位置结尾的最优区间。当前和为负时，从下一个读数重新开始；当前和为 0 时继续延长，保留更早的起点。以第一个读数初始化全局最优，才能处理全负数。更新全局结果时依次比较和、起点、终点，并使用能存下 100 亿的整数类型。',
      complexity: '时间复杂度 O(n)，额外空间复杂度 O(1)。',
    },
    io: '读入一行空格分隔的整数。输出一行，用空格隔开最大区间和、起点和终点。',
    prompt: 'A sensor records signed changes in signal strength. Find a nonempty contiguous interval with the largest total change. Return its sum and zero-based inclusive endpoints.',
    example: 'For [3, -5, 4, -1, 3, -7, 6], return (6, 2, 4). For [-5, -2, -2], return (-2, 1, 1).',
    samples: [{input:'3 -5 4 -1 3 -7 6',expected:'6 2 4'}, {input:'-5 -2 -2',expected:'-2 1 1'}, {input:'0',expected:'0 0 0'},
      {input:'-8 -3 -6',expected:'-3 1 1'}, {input:'0 5',expected:'5 0 1'}, {input:'5 0',expected:'5 0 0'}],
    constraints: 'Read one line of space-separated integers from standard input. Print the sum, start and end separated by spaces. 1 to 100000 entries, each between -100000 and 100000. Break ties by earliest start, then earliest end. Explain which nonempty interval wins for all-negative readings and how equal sums are handled in the code. Use a sum type that holds 10 billion.',
    answer: 'Initialize from the first entry. Extend the running interval unless its preceding sum is negative, in which case restart. Extend a zero-sum prefix to keep the earlier start. When all readings are negative, choose the first occurrence of the largest reading as a singleton, even if that sum is negative. Among equal global sums keep the earliest start, then the earliest end. In the first example [4, -1, 3] ties the final [6] and starts earlier.',
    complexity: 'O(n) time and O(1) extra space.'
  },
  {
    id: 'first-unique', title: '第一个只出现一次的字母',
    topic: '哈希表', difficulty: '简单',
    prompt: '给定一个字符串，找出第一个只出现一次的字母，输出它从 0 开始的下标。没有这样的字符时输出 -1。',
    constraints: '字符串长度为 1 到 100000，仅包含小写英文字母。',
    io: '读入一行字符串，输出一行整数。',
    samples: [
      {input:'swiss', expected:'1'},
      {input:'aabb', expected:'-1'},
      {input:'q', expected:'0'},
    ],
    answer: '先遍历一次，统计每个字母的出现次数。再按原顺序扫描，遇到第一个计数为 1 的字母即返回其下标。第二次从左到右扫描保证结果符合“第一个”的要求。',
    complexity: '时间复杂度 O(n)。只有 26 个可能的字符，额外空间复杂度 O(1)。',
  },
  {
    id: 'brackets', title: '括号匹配检查',
    topic: '栈', difficulty: '简单',
    prompt: '检查一串圆括号、方括号和花括号是否匹配。每个右括号都要关闭最近还未匹配的、同类型的左括号。',
    constraints: '输入长度为 1 到 100000，只包含 ()[]{} 六种字符。',
    io: '读入一行括号。匹配时输出 YES，否则输出 NO。',
    samples: [
      {input:'{[()]()}', expected:'YES'},
      {input:'([)]', expected:'NO'},
      {input:')(', expected:'NO'},
      {input:'(()', expected:'NO'},
    ],
    answer: '左括号入栈。遇到右括号时，栈为空或栈顶类型不合都说明匹配失败，否则弹出栈顶。扫描完后，空栈才表示所有括号都找到了配对。',
    complexity: '时间复杂度 O(n)，最坏情况下额外空间复杂度 O(n)。',
  },
  {
    id: 'grid-path', title: '地图上的最少步数',
    topic: '广度优先搜索', difficulty: '中等',
    prompt: '从地图左上角出发，每步可以向上下左右移动一格。0 可以通过，1 是障碍，求到右下角的最少步数。',
    constraints: '行列数均为 1 到 500。起点或终点被阻挡，或者无法到达时输出 -1。走过起点不计步数。',
    io: '第一行读入行数和列数，之后每行是由 0 和 1 组成的地图。输出一行整数。',
    samples: [
      {input:'3 4\n0010\n1000\n0110', expected:'5'},
      {input:'2 2\n01\n10', expected:'-1'},
      {input:'1 1\n0', expected:'0'},
      {input:'1 1\n1', expected:'-1'},
    ],
    answer: '从起点做广度优先搜索，每次将未访问且可通过的邻居加入队列，并在入队时标记。每一步的代价相同，第一次到达终点的距离就是最短步数。',
    complexity: '对 R 行 C 列的网格，时间和额外空间复杂度均为 O(R × C)。',
  }
];

const englishPractice = {
  route: {io:'Read the road count and each road’s endpoints and cost. Read the start and destination, then the closed road. Print the minimum costs before and after closure.'},
  gap: {io:'Read two integers and print their exact absolute difference.'},
  buffer: {io:'Read space-separated integers and print the maximum sum and the two endpoint indices.'},
  'first-unique': {
    title:'First non-repeating letter', prompt:'Return the zero-based index of the first letter that occurs once, or -1.',
    constraints:'The input has 1 to 100,000 lowercase English letters.', io:'Read one string and print one integer.',
    answer:'Count the letters, then scan the input in order. Return the first index with a count of one.',
    complexity:'O(n) time and O(1) extra space for the 26-letter alphabet.',
  },
  brackets: {
    title:'Matching brackets', prompt:'Check whether every closing bracket matches the most recent unclosed bracket of the same type.',
    constraints:'The input has 1 to 100,000 characters, all from ()[]{}.', io:'Read one line. Print YES if balanced, or NO otherwise.',
    answer:'Push opening brackets onto a stack. Each closing bracket must match and pop the top. Accept only if the stack ends empty.',
    complexity:'O(n) time and O(n) extra space in the worst case.',
  },
  'grid-path': {
    title:'Shortest path through a grid', prompt:'Find the fewest moves from the top-left to the bottom-right. Move in four directions through zeroes and avoid ones.',
    constraints:'Each dimension is between 1 and 500. Print -1 if unreachable or either endpoint is blocked. The starting cell costs zero moves.',
    io:'Read the row and column counts, then the grid. Print one integer.',
    answer:'Run breadth-first search and mark each cell when it enters the queue. The first distance to the destination is minimal.',
    complexity:'O(R × C) time and extra space for an R-by-C grid.',
  },
};

function localizedPracticeExample(example, language = 'en') {
  return { ...example, ...(language === 'zh-CN' ? example.zh : englishPractice[example.id]) };
}

function practicePrompt(example, language = 'en') {
  const sample = example.samples[0];
  const copy = localizedPracticeExample(example, language);
  const input = language === 'zh-CN' ? '样例输入' : 'Sample input';
  const output = language === 'zh-CN' ? '样例输出' : 'Sample output';
  const inputAndOutput = (language === 'en' && example.example) || input + '\n' + sample.input + '\n' + output + '\n' + sample.expected;
  return [copy.title, copy.prompt, inputAndOutput, copy.constraints, copy.io].join('\n\n');
}

function findPracticeExamples(topic, difficulty) {
  return practiceExamples.filter(example =>
    (!topic || example.topic === topic) && (!difficulty || example.difficulty === difficulty));
}
if (typeof module !== 'undefined') module.exports = { practiceExamples, practicePrompt, findPracticeExamples, localizedPracticeExample };
