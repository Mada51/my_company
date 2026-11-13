#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

# macOS Homebrew(Apple Silicon / Intel), NVM, ~/.local/bin 경로 로드
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.volta/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js(v18+)가 설치되어 있지 않습니다."
  echo "   터미널에서 'brew install node' 실행 후 다시 시도해 주세요."
  read -r -p "엔터를 누르면 창이 닫힙니다..."
  exit 1
fi

echo "🚀 Mada AI Agent Company 서버를 시작합니다..."
node server/launcher.js start
