# 参与开发

扩展使用 TypeScript、React 19 和 WXT 构建。开发检查使用 Node.js 22.13 或更新的 22.x 版本。日常开发用 `pnpm dev` 自动构建并打开开发浏览器；手动加载生产产物前先执行 `pnpm build`，产物在 `dist/chrome-mv3`。

## 先运行本地检查

```sh
pnpm install
pnpm run check
```

构建与完整校验：

```sh
pnpm build        # 输出 dist/chrome-mv3
pnpm run verify   # build + 构建产物 manifest 校验 + tsc
pnpm dev          # 监听构建并打开 Playwright Chromium 开发窗口
pnpm dev:watch    # 只监听构建，手动加载 dist/chrome-mv3-dev
pnpm preview      # 生产构建并加载 dist/chrome-mv3
```

完整的本地加载流程、开发配置目录和常见问题见 [本地开发与浏览器测试](docs/development/local-testing.md)。首次使用 `pnpm dev` 前安装 Playwright Chromium：`pnpm exec playwright install chromium`。

检查使用锁定的开发依赖。不要把 `node_modules/` 放进插件包，也不要为了通过检查顺手重排未修改的旧源码。

## 格式与 lint 如何接入

```sh
pnpm run format:check
pnpm run lint
pnpm test
```

Prettier 检查新增或修改的文件，而不是首次接入就改写整仓。首次接入时，比较基线里尚无 `.prettierrc.json`，历史文件路径清单只豁免这一轮的旧格式；新增工具和文档仍必须通过。基线已包含格式配置后，清单不再豁免被修改的文件。

默认与 `HEAD` 比较；也可明确指定比较基线或文件：

```sh
pnpm run format:check --base <commit>
pnpm run format:check --files src/example.js
pnpm run format --files src/example.js
```

CI 使用 PR 的基线提交或 push 前的提交；新分支首次 push 会与远程默认分支的共同祖先比较，缺少该历史时检查失败，不重新启用首次接入豁免。`pnpm run format:check --all` 可用于审计整仓格式债务，不是默认门禁。修改旧的大文件时先看格式差异，避免把功能修复和大范围重排混在一起。

ESLint 覆盖自有 JavaScript，按浏览器脚本、后台和 Node 环境配置。既有问题通过 ESLint 的抑制清单按“文件 + 规则”记录数量，不为此修改运行时逻辑；新文件的违规、或已有文件超出该规则存量数量的违规会阻止检查通过。该机制不是逐条定位比对，不能识别同一文件中等量替换的违规。修复旧问题时缩减对应清单，不要用整目录忽略或关闭规则掩盖新问题。

## 目录与职责

| 目录                                | 内容                                              |
| ----------------------------------- | ------------------------------------------------- |
| `entrypoints/`                      | WXT 入口：content scripts、background、React 弹窗 |
| `modules/`                          | WXT 本地模块（旧资源按原路径复制）                |
| `src/ui/`                           | TypeScript 图标注册表与共享适配层                 |
| `src/`、`popup/`                    | 旧版运行时模块与静态页面（逐步迁移）              |
| `images/`、`assets/`、`src/vendor/` | 随插件分发的资源和第三方库                        |
| `tests/`                            | 单元测试、浏览器测试和可复用 fixture              |
| `scripts/`                          | 开发检查、构建和打包工具                          |
| `experiments/`                      | 问号、语义模型等独立功能的源码                    |
| `question-service/`                 | 独立问号服务                                      |
| `docs/`                             | 功能说明、发布检查表与历史发布资料                |
| `archive/`                          | 已退役的项目源码，保留供历史查询                  |

`wxt.config.ts` 读取根目录 `manifest.json` 的权限、host、图标和 web accessible resources；`content_scripts`、`background` 与 `action.default_popup` 由 `entrypoints/` 生成，不要再往这三个字段里加运行时文件。入口、旧模块桥接和图标规则的完整说明见 [架构与目录约定](docs/development/architecture.md)。

`dist/`、`outputs/`、本机 `.codex/` 和 `.agents/` 不进入 Git。介绍素材生成的 PNG、HTML、文案和交付清单也不进入 Git；不要删除仍被插件引用的 `images/`、`assets/` 或测试 fixture。

## 验证受影响的功能

`pnpm run check` 面向可在干净仓库运行的开发检查与无账号测试。浏览器交互、视觉效果和原站适配还需要对应的浏览器测试，具体入口见 [发布检查表](docs/development/releasing.md)。浏览器测试加载 `dist/chrome-mv3`，先运行 `pnpm build`。

部分浏览器测试依赖单独的 `cc98-local-forum` 项目，可通过 `CC98_LOCAL_FORUM_ROOT` 指定其目录。模拟器、测试账号和数据库不要提交到扩展仓库；不要让 CI 使用个人浏览器配置或真实论坛登录数据。

修改页面或编辑器时，至少检查实际渲染、关键操作和关闭功能后的恢复行为。主题相关改动检查现代／ASCII、明暗和窄屏；不要只凭页面成功打开判断完成。

## 提交一个聚焦的改动

说明修改目的、涉及的页面或功能，以及已运行的检查。功能修改与大范围格式整理分开提交，不混入本机设置、生成物或其他任务的改动。

`manifest.json` 是插件版本的来源，根目录 `package.json` 只管理开发工具。不要为了升级开发依赖更改插件版本、权限、存储键或脚本加载顺序。

打包仍使用 `scripts/package-extension.ps1`。测试版保留 `beta … (build …)` 标签，正式版移除标签。CI 不自动发布扩展或部署问号服务。

## 更新日志写法

`CHANGELOG.md` 后续条目沿用近期 GitHub Release（0.4.0–0.4.4）的精简写法：

- 版本标题使用 `## 版本号 - YYYY-MM-DD`，下面直接列无序条目，不再拆成多层分类。
- 以用户能感知的新增、修复和优化为主。重要新功能适度展开，说明入口、用途和必要的使用条件；普通优化一句带过，同类小改动合并。
- 不铺陈实现细节、排查过程、测试记录或逐项代码改动；这些信息留在提交、开发文档或测试记录中。
- 保留影响实际使用的条件，例如实验性、默认关闭、需要本地部署或数据保存范围；文字精简不应改变功能含义。
- 此约定适用于后续更新，未经另行要求不改写历史条目。

## 重新生成历史介绍素材

```sh
node docs/releases/0.3.7/intro/build.cjs
node docs/releases/0.3.7/intro/render.cjs
```

第一步生成文案和 HTML；第二步需要 Playwright 和本机 Edge，生成 PNG。两步均不访问论坛。修改说明时同步修改 `build.cjs` 中的 README 模板，以免重新生成时覆盖说明。
