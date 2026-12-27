const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chunkText,parseFile}=require('../src/main/documents');
test('ignore blank material including Windows line endings',()=>{
  for(const raw of ['','  ','\r\n\r\n\t'])assert.deepEqual(chunkText(raw),[]);
});
test('single note has no added separators',()=>{
  assert.deepEqual(chunkText('  项目记录  '),['项目记录']);
});
test('paragraph boundaries and limited overlap keep each block within the budget',()=>{
  const text=['aa','bb','cccccc'].join('\r\n\r\n');
  assert.deepEqual(chunkText(text,10,2),['aa\n\nbb','bb\n\ncccccc']);
  const sample=Array(10).fill('a'.repeat(500)).join('\n\n');
  assert.ok(chunkText(sample).length>1);
  assert.ok(chunkText(sample).every(s=>s.length<=900));
});
test('long paragraphs advance even when the requested overlap is too big',()=>{
  assert.deepEqual(chunkText('abcdefghij',4,2),['abcd','cdef','efgh','ghij']);
  assert.deepEqual(chunkText('xyz',2,10),['xy','yz']);
  assert.ok(chunkText('X'.repeat(2500)).length>=3);
});
test('plain UTF-8 import and missing PDF errors follow the chosen language',async()=>{
  assert.match(await parseFile(__filename),/UTF-8 import/);
  await assert.rejects(parseFile(__filename+'.pdf','en'),/Could not read PDF/);
  await assert.rejects(parseFile(__filename+'.pdf'),/解析 PDF 失败/);
});
