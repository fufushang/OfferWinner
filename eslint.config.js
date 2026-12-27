const symbols=names=>Object.fromEntries(names.split(/\s+/).map(name=>[name,'readonly']));
const common=symbols('console clearInterval setInterval clearTimeout setTimeout fetch URL URLSearchParams Blob WebSocket TextEncoder TextDecoder AbortController AbortSignal');
const rules={
  eqeqeq:['warn','smart'], 'prefer-const':'warn','no-var':'error','no-undef':'error',
  'no-empty':['error',{allowEmptyCatch:true}],
  'no-unused-vars':['warn',{varsIgnorePattern:'^_',argsIgnorePattern:'^_',caughtErrorsIgnorePattern:'^_'}],
  'no-console':'off'
};
function target(files,sourceType,globals){
  return {files,rules,languageOptions:{sourceType,ecmaVersion:2023,globals:{...common,...globals}}};
}
module.exports=[
  {ignores:['dist/**','build/**','node_modules/**','.electron-cache/**','src/renderer/katex.min.js','src/renderer/partner-qr.js']},
  target(['src/main/**/*.js','test/**/*.js'],'commonjs',{
    ...symbols('require exports process __dirname __filename Buffer globalThis'),module:'writable'
  }),
  target(['src/renderer/**/*.js'],'script',symbols('window document navigator localStorage location crypto AudioContext AudioWorkletNode MediaStream requestAnimationFrame AudioWorkletProcessor registerProcessor sampleRate currentTime'))
];
