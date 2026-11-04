'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { checkCommand } = require('../server/git-policy');

const ALLOW = [
  'git status',
  'git log --oneline -n 5',
  'git diff HEAD~1',
  'git show HEAD:src/a.js',
  'git blame src/a.js',
  'git ls-files',
  'git grep -n TODO',
  'git reflog',
  'git stash list',
  'git branch -a',
  'git branch',
  'git branch --show-current',
  'git branch --contains abc123',
  'git tag -l',
  'git tag',
  'git tag -l "v1.*"',
  'git remote -v',
  'git remote get-url origin',
  'git config --get user.name',
  'git config --list',
  'git rev-parse HEAD',
  'git -C sandbox/demo-repo status',
  'git --no-pager log -1',
  'cat .git/HEAD',
  'ls .git/refs',
  'cp .git/HEAD /tmp/head.txt',
  'mvn test && git status',
  'git log | head -5',
  'git status 2>&1',
  'echo "git commit is blocked"',
  'npm test',
  'rm -rf node_modules',
  'git diff > changes.patch',
];

const BLOCK = [
  'git commit -m "x"',
  'git push origin main',
  'git pull',
  'git fetch',
  'git checkout main',
  'git switch dev',
  'git reset --hard HEAD~1',
  'git add -A',
  'git merge dev',
  'git rebase main',
  'git branch new-feature',
  'git branch -D old',
  'git branch -m a b',
  'git tag v1.0.0',
  'git tag -d v1.0.0',
  'git tag -a v1 -m x',
  'git remote add up https://x',
  'git remote set-url origin https://x',
  'git config user.name x',
  'git stash',
  'git stash pop',
  'git reflog expire --all',
  'git clean -fd',
  'git -c core.hooksPath=/tmp status',
  'git -c alias.st=commit st',
  'git diff --output=out.txt',
  'git log --output out.txt',
  'gh pr create',
  'gh release create v1',
  'git status; git commit -m x',
  'git status && git commit -m x',
  'mvn test || git push',
  'cmd /c git push',
  'cmd.exe /C "git commit -m x"',
  'bash -c "git push"',
  'sh -c \'git add . && git commit -m x\'',
  'echo $(git commit -m x)',
  'echo `git push`',
  'FOO=1 git commit -m x',
  'sudo git push',
  'env GIT_DIR=x git commit -m x',
  'xargs git add',
  'timeout 10 git push',
  'powershell -Command "git push"',
  'eval "git push"',
  '/usr/bin/git push',
  'git.exe commit -m x',
  'rm -rf .git',
  'rm .git/index.lock',
  'echo x > .git/HEAD',
  'echo x >> .git/config',
  'sed -i s/a/b/ .git/config',
  'mv .git .git-old',
  'cp evil .git/hooks/pre-commit',
  'git worktree add ../x',
  'git cherry-pick abc',
  'git apply x.patch',
  'git init',
];

for (const cmd of ALLOW) {
  test(`허용: ${cmd}`, () => {
    const r = checkCommand(cmd);
    assert.ok(r.ok, `차단되면 안 됨: ${r.reason}`);
  });
}

for (const cmd of BLOCK) {
  test(`차단: ${cmd}`, () => {
    const r = checkCommand(cmd);
    assert.ok(!r.ok, '허용되면 안 됨');
    assert.ok(r.reason);
  });
}
