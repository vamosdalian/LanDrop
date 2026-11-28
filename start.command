#!/bin/bash
# Double-click in Finder to start LanDrop.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "未找到 Node.js。请先安装: https://nodejs.org/ (或 brew install node)"
  read -r -p "按回车键退出..."
  exit 1
fi

node src/server.js "$@"
