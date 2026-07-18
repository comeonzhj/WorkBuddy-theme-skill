#!/bin/zsh
cd "${0:A:h}" || exit 1
node workbuddy-theme/scripts/switch-theme.mjs
result=$?
if (( result != 0 )); then
  echo
  read "?切换失败，按回车关闭窗口。"
fi
exit $result

