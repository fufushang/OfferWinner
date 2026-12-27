"""WSL worker. Only the toolchain and current answer are mounted inside each sandbox."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def execute(folder, command, data, seconds):
    args = ['bwrap', '--unshare-all', '--unshare-user', '--disable-userns',
            '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--clearenv',
            '--setenv', 'PATH', '/usr/bin', '--setenv', 'LANG', 'C',
            '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin',
            '--symlink', '/usr/bin/ld.bfd', '/etc/alternatives/ld',
            '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/lib', '/lib',
            '--proc', '/proc', '--dev', '/dev', '--size', str(64 << 20), '--tmpfs', '/tmp',
            '--ro-bind', str(folder), '/answer', '--chdir', '/answer',
            'prlimit', '--cpu=7', '--as=536870912', '--fsize=4194304', '--nofile=64',
            '--nproc=64', '--core=0', '--', *command]
    with tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as errors:
        try:
            proc = subprocess.run(args, input=data.encode(), stdout=output, stderr=errors,
                                  timeout=seconds)
        except subprocess.TimeoutExpired:
            return False, b'', '超过运行时间限制'
        errors.seek(0)
        output.seek(0)
        return proc.returncode == 0, output.read(), errors.read(1600).decode(errors='replace')


def validate(req, folder):
    cpp = req['language'] == 'cpp'
    source = req['code']
    preset = req['preset']
    cases = req['samples']
    if preset == 'zigzag':
        cases = [{'input': f'{s}\n{n}\n', 'expected': expected} for s, n, expected in [
            ('PAYPALISHIRING', 3, 'PAHNAPLSIIGYIR'), ('PAYPALISHIRING', 4, 'PINALSIGYAHRPI'),
            ('A', 1, 'A')]]
        driver = ('int main(){string s; int n; getline(cin,s); cin>>n; cout<<Solution().convert(s,n);}'
                  if cpp else 'print(Solution().convert(input(), int(input())))')
    elif preset == 'twoSum':
        cases = [{'input': data, 'expected': result} for data, result in
                 [('9 2 7 11 15','0 1'), ('6 3 2 4','1 2'), ('6 3 3','0 1')]]
        driver = ('int main(){int t,x;cin>>t;vector<int> a;while(cin>>x)a.push_back(x);'
                  'auto r=Solution().twoSum(a,t);sort(r.begin(),r.end());for(auto i:r)cout<<i<<" ";}'
                  if cpp else 't,*a=map(int,input().split());print(*sorted(Solution().twoSum(a,t)))')
    else:
        driver = ''
    if preset != 'stdio':
        prefix = '#include <bits/stdc++.h>\nusing namespace std;\n' if cpp else ''
        source = prefix + source + '\n' + driver + '\n'
    (folder / ('answer.cpp' if cpp else 'answer.py')).write_text(source, encoding='utf8')
    compile_cmd = (['/bin/sh', '-ec', 'g++ -std=c++17 answer.cpp -o /tmp/program && cat /tmp/program']
                   if cpp else ['python3', '-I', '-c',
                                "import py_compile;py_compile.compile('answer.py','/tmp/check.pyc',doraise=True)"])
    ok, binary, error = execute(folder, compile_cmd, '', 12)
    result = {'compiled': ok, 'diagnostic': error.strip(), 'cases': []}
    if not ok:
        if not error.strip():
            result['diagnostic'] = '编译器异常退出或达到资源限制'
        return result
    if cpp:
        (folder / 'program').write_bytes(binary)
        (folder / 'program').chmod(0o500)
    for case in cases:
        run = ['./program'] if cpp else ['python3','-I','answer.py']
        if not cpp and preset != 'stdio':
            run = ['python3','-I','-c',
                   "from typing import *;exec(compile(open('answer.py').read(),'answer.py','exec'))"]
        ok, output, error = execute(folder, run,
                                    case['input'], 4)
        actual = output.decode(errors='replace').rstrip()
        expected = case['expected'].rstrip()
        result['cases'].append({'passed': ok and actual == expected, 'input': case['input'],
                                'expected': expected, 'actual': actual[:600],
                                'error': '' if ok else error.strip() or '运行异常退出'})
    return result


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='ia-check-') as directory:
        if not all(shutil.which(tool) for tool in ('bwrap', 'python3', 'g++')):
            raise SystemExit('Missing toolchain')
        print(json.dumps(validate(json.load(sys.stdin), Path(directory))))
