#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo "=================================================="
echo " 🍎 Mada AI Agent Company — MacBook 초기 환경 설정"
echo "=================================================="

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.volta/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

# 1. 실행 권한 부여 + macOS Gatekeeper 격리 속성 해제 (Finder 더블클릭 허용)
chmod +x start.sh start-mock.sh stop.sh start-mac.command stop-mac.command setup-mac.sh 2>/dev/null || true
if command -v xattr >/dev/null 2>&1; then
  xattr -d com.apple.quarantine start-mac.command stop-mac.command start.sh stop.sh 2>/dev/null || true
fi

# 2. Node.js 확인
if ! command -v node >/dev/null 2>&1; then
  echo "📦 Node.js가 없어 Homebrew로 설치를 시도합니다..."
  if command -v brew >/dev/null 2>&1; then
    brew install node
  else
    echo "❌ Node.js(v18 이상)가 필요합니다. https://nodejs.org 또는 'brew install node'로 먼저 설치해 주세요."
    exit 1
  fi
fi
echo "✅ Node.js 확인됨: $(node -v)"

# 3. Claude Code CLI 확인
if ! command -v claude >/dev/null 2>&1; then
  echo "📦 Claude Code CLI(@anthropic-ai/claude-code)를 전역 설치합니다..."
  npm install -g @anthropic-ai/claude-code
fi
echo "✅ Claude CLI 확인됨: $(claude --version 2>/dev/null || echo '설치됨 — 최초 1회 claude 로그인 필요')"

echo ""
echo "🎉 맥북 설정이 완료되었습니다! 지금 바로 서버를 시작합니다..."
node server/launcher.js start
echo ""
echo "💡 다음부터는 Finder에서 'start-mac.command' 더블클릭 또는 'npm run bg:start'로 실행하세요!"
