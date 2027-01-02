# 千军百炼 · Thousand Legions

一款以汉末群雄为题材的单机战役策略游戏。经营军需、招募与培养武将、规划出征，并在可观战和回放的战斗中逐步攻克洛阳。

> 当前仓库以可运行、可验证的游戏版本为基础，后续重点是体验打磨、数值平衡和让外部贡献可以被清楚验收。它是个人项目，仍在持续开发，不承诺商业发行或稳定存档格式。

## 运行

要求 Node.js 22.12+（推荐 Node.js 22 LTS）、npm。

```sh
git clone https://github.com/yrt1026/thousand-legions.git
cd thousand-legions
npm ci --ignore-scripts
npm run dev
```

Vite 会在终端显示本机地址。打开后可从主菜单开始新局。浏览器存档保存在本机浏览器中；不同浏览器、不同来源地址或清理站点数据都可能导致看不到原存档。继续试验前请从游戏内导出存档备份。

## 开发与验证

```sh
npm test       # 当前回归测试
npm run build  # TypeScript 检查与生产构建
npm run preview # 本地预览 dist/
npm run build:standalone # 生成可双击运行的单文件离线版
```

`npm run build:standalone` 会生成 `dist/Thousand-Legions.html`。它把游戏脚本、样式、图片和音频全部嵌入一个 HTML 文件，断网时也可以直接用浏览器打开。该文件会随 GitHub Release 作为普通玩家下载版提供；开发者仍应使用源码和 Vite 开发服务器。

维护者可以额外安装 `playwright-core` 并运行 `node scripts/check-standalone.mjs`，验证离线启动、开局、倍速控制和无外部请求。它不是普通安装和测试流程的依赖。

可用 Node.js 22 LTS。安装时使用 `npm ci --ignore-scripts`；项目运行、测试与构建无需外部服务或 API 密钥。

## 当前玩法范围

- 单机战役与可重复生成的地图
- 武将招募、成长、编队、装备和军略
- 军需调配、出征、城池攻防与战报
- 实时观战、倍速推进和战报回看
- 水墨风战场地形、地表装饰与观战兵力逐帧同步
- 宝石、强化券等物品图标与装备界面资源
- 本机存档、备份导入导出与独立试调

详细操作见 [玩家指南](docs/GAMEPLAY.md)，代码分层见 [架构概览](docs/ARCHITECTURE.md)。

## 参与项目

欢迎提交可复现的缺陷、具体的平衡性观察和小范围改进。请先看 [贡献指南](CONTRIBUTING.md)，数值建议请说明版本、操作路径、预期与实际结果；如果涉及随机战斗，尽量提供种子或导出的测试数据，并避免上传个人存档。

开源交流社区：[LINUX DO](https://linux.do/)。项目与社区无官方赞助或背书关系。

## 许可与致谢

- 源代码：MIT，见 [LICENSE](LICENSE)。
- 游戏数据、文档、图像与音频：CC BY 4.0，见 [LICENSE-CONTENT.md](LICENSE-CONTENT.md) 和 [ASSET_CREDITS.md](ASSET_CREDITS.md)。
- 第三方软件与数据依赖：见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)；依赖版本和许可证元数据以 `package-lock.json` 为准。

## 项目状态

目前是可运行的持续开发版本。欢迎试用和提交问题；平衡、玩法范围和兼容性可能变化。项目当前不提供在线账号、联网对战或云端存档。
