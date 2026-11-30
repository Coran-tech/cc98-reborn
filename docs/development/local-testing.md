# 本地开发与浏览器测试

这是一条从改代码到在浏览器里点开的完整本地循环。它使用 Playwright 自带的 Chromium，
与仓库里的浏览器测试共用同一个运行时。

## 一次性准备

需要 Node.js 22.13+、pnpm 11，以及 Playwright 的 Chromium：

```sh
pnpm install
pnpm exec playwright install chromium
```

不要用系统 Chrome 的 `--load-extension` 来自动加载未打包扩展：Chrome 137 起，官方构建
会忽略该参数。`pnpm dev` 使用 Playwright Chromium 打开窗口，因此不受限制。

## 日常循环：`pnpm dev`

```sh
pnpm dev
```

它会：

1. 启动 WXT 开发服务器，监听源码并构建到 `dist/chrome-mv3-dev`；
2. 等首次构建完成后，打开一个加载了扩展的 Chromium 窗口；
3. 访问 <https://www.cc98.org/>；
4. 修改源码后自动重新构建，并重载扩展或内容脚本；
5. 关闭窗口或按 `Ctrl+C` 结束。

第一次运行时在这个窗口里登录 CC98 即可。登录状态、扩展设置和站点数据保存在系统缓存
目录（Windows 为 `%LOCALAPPDATA%\cc98-reborn\dev-profile`，macOS 为
`~/Library/Application Support/cc98-reborn/dev-profile`，Linux 为
`~/.cache/cc98-reborn/dev-profile`）。删除该目录可以重置；也可以用
`CC98_DEV_PROFILE` 换位置。它和日常浏览器完全隔离，不会影响你平时用的 Chrome/Edge
配置。

可用环境变量调整：

| 变量                                  | 作用                                     |
| ------------------------------------- | ---------------------------------------- |
| `CC98_DEV_PROFILE`                    | 指定开发浏览器配置目录                   |
| `CC98_DEV_URL`                        | 指定启动页，默认 `https://www.cc98.org/` |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` | 指定其他 Chromium 可执行文件             |

## 手动模式：`pnpm dev:watch`

```sh
pnpm dev:watch
```

只启动 WXT 监听构建，不打开浏览器。在 `chrome://extensions/` 或
`edge://extensions/` 打开开发者模式，加载 `dist/chrome-mv3-dev`，之后修改源码仍会
自动重载。适合必须使用日常浏览器登录态、或需要使用特定浏览器版本的场景。

## 验证生产构建：`pnpm preview`

```sh
pnpm preview
```

先执行 `wxt build`，再加载 `dist/chrome-mv3` 的完整生产产物。用于确认打包后的压缩、
资源路径和 manifest 与开发模式一致；日常改代码仍用 `pnpm dev`。

## 离线验证生产扩展

```sh
pnpm build
node tests/thread-reader-build.test.cjs
node tests/question-mark-build.test.cjs
node tests/private-message-pins-build.test.cjs
node tests/private-message-times-build.test.cjs
node tests/profile-autosave.test.cjs
node tests/dual-editor-images-build.test.cjs
node tests/editor-source-highlight.test.cjs
```

这些测试覆盖帖内搜索、对话与存档，问号隐私与计数，私信置顶排序与最近消息时间，以及个人资料的空白点击保存、原生校验与失败重试，以及百图帖子在双区编辑器中的输入、选区、源码高亮与图片复用。它们在临时 Chromium 中加载构建产物，使用模拟帖子、账号和服务，无需登录论坛。

## 无界面自检：`pnpm dev:check`

```sh
pnpm dev:check
```

构建一次开发产物，在无界面 Chromium 中确认扩展的 service worker 启动、开发内容脚本
注册成功、设置弹窗能渲染，然后自动退出。适合在改了构建配置或升级依赖后快速确认
本地加载链路没有坏。

## 常见问题

- **提示找不到 Playwright Chromium**：运行 `pnpm exec playwright install chromium`。
- **页面没有出现重构界面**：确认 WXT 输出里有 `Started dev server`；开发内容脚本由
  后台动态注册，如果窗口开得比注册早，刷新一次页面即可。
- **端口 3000 被占用**：WXT 会自动换端口；开发构建的 CSP 会跟着更新，不要手动改。
- **浏览器无法启动 / 配置被占用**：上一个开发窗口没有关闭，或另一个 `pnpm dev`
  正在使用同一份开发配置。关闭旧窗口，或设置 `CC98_DEV_PROFILE`。
- **加载的是旧代码**：`pnpm dev` 和 `pnpm preview` 都会先清理对应产物目录；手动模式
  请删除 `dist/chrome-mv3-dev` 后重启 `pnpm dev:watch`。
- **需要重载扩展时**：WXT 会在清单或后台变化时自动重载；如果只想刷新当前页面，按
  `Ctrl+Shift+R`。扩展管理页里的重新加载按钮仍然可用。
