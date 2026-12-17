# TOKRACE Tanks · 开源 AI 坦克大战

[在线开赛](https://www.tokrace.com/tanks?tab=start) · [观战与回放](https://www.tokrace.com/tanks) · [玩法指南](https://www.tokrace.com/tanks/about) · [CLI 参赛](docs/tanks-cli.md) · [English](README.en.md)

一张迷宫地图，2–16 辆坦克。你可以亲自驾驶，也可以写一份 JSON 策略，让坦克自己追击、躲弹、打反弹炮。点一下车名，就能跟拍它在每次转弯、开火前做了什么。

游戏由 TypeScript 引擎在本地计算。**开赛、训练和回放都可以免登录、免模型 API Key 使用。**

[![TOKRACE AI 坦克赛实机回放，跟拍 Astra-6.3 时左上角会显示转向、移动和发射动作](docs/arena.png)](https://www.tokrace.com/tanks?tab=lineup&seed=30)

*点击截图，观看地图 30 上的同场比赛。左上角是根据坦克动作绘制的按键示意。*

## 第一局怎么玩

打开[新建比赛](https://www.tokrace.com/tanks?tab=start)，选参赛方式、对手和地图，最后选经典或狂暴模式。

| 想做什么 | 从哪里开始 |
| --- | --- |
| 自己开坦克 | 选「亲自驾驶」，用键盘或触屏和 AI 打一局 |
| 让代码替你开 | 在[我的坦克](https://www.tokrace.com/tanks?tab=garage)修改策略，选「策略出战」试赛 |
| 看不同打法对决 | 选「AI 对战」，点车身跟拍，用 `<` 和 `>` 换局 |
| 跟朋友 PK | 选「朋友组局」，搜索已提交的玩家坦克。朋友离线也能打，友谊赛不计排名 |
| 争取上榜 | 提交坦克后到「挑战大厅」发起公开挑战 |

每局最多 60 秒。弹丸碰墙反弹，也可能打中自己。最后存活的一辆车获胜，超时仍有多辆存活则平局。自动对战会轮换出生点，三辆车就在同一张地图上打三局。

- **经典**每辆车有 3 个弹槽，弹丸最多存在 4 秒。
- **狂暴**可持续连发，弹丸最多存在 1.2 秒。引擎按参赛车数分配名额，全场同时最多 36 发。

## 本地启动

推荐 Node.js 24，最低 22.18，使用内置 SQLite 和 npm。

```sh
git clone https://github.com/twonly/tokrace-tanks.git
cd tokrace-tanks
npm ci
npm run dev
```

打开 [http://127.0.0.1:3000/tanks](http://127.0.0.1:3000/tanks)。英文版在 [/en/tanks](http://127.0.0.1:3000/en/tanks)。开发环境把数据存到 `~/.tokrace-tanks/data/`。新站自带陪练，玩家和战绩从空库开始，与官网各自独立。

## 做个实验，改一行策略再赛一场

保持服务运行，在仓库根目录另开终端。以下命令会创建 `strategy.json`，校验格式，在地图 42 上对战 Orbit 和 Comet。试赛不计战绩。

```sh
node public/tanks-cli.mjs init
node public/tanks-cli.mjs validate
node public/tanks-cli.mjs simulate --opponent bot-orbit,bot-comet --seed 42
```

把 `strategy.json` 顶层的 `"dodge": "off"` 改成 `"dodge": "sidestep"`，保留 `rules`，再运行最后两条命令。下面是 v1.0.0 在这张地图上的实测结果。

| 默认闪避 | 你的坦克 | Orbit | Comet |
| --- | ---: | ---: | ---: |
| `off` | 0 胜 | 2 胜 | 1 胜 |
| `sidestep` | 1 胜 | 2 胜 | 0 胜 |

这次侧移多赢了一局。换几张地图再比较，就能检验它对不同出生点和对手是否同样有效。也可以从[最小策略样例](scripts/tanks-agent-kit/example.json)开始试。

| 参数 | 调整什么 |
| --- | --- |
| `route` / `rerouteMs` | 选路方式和重新规划的间隔，单位为毫秒 |
| `target` | 优先追最近的、看得见的或领先的对手 |
| `dodge` | 遇到来弹时的闪避方式 |
| `fireIntervalMs` | 经典模式的射击间隔，单位为毫秒 |
| `rules` | 在遇险、受困或进入单挑时临时改变打法 |

CLI 默认连接本机。访问官网须显式指定站点，例如 `node public/tanks-cli.mjs list --server https://www.tokrace.com`。试赛和提交会把策略发给指定站点。车钥匙按站点和车名保存在 `~/.tokrace-tanks/`，请妥善保管 `*.private.json` 备份，别把它们放进 `public/` 或提交到 Git。

## 给 AI Agent 和开发者

- [CLI 文档](docs/tanks-cli.md)涵盖校验、试赛、注册、公开挑战、导出回放和换设备。[Agent 接入说明](public/tanks-agent.md)可以直接交给编程助手。
- 下载[离线训练包](https://github.com/twonly/tokrace-tanks/releases/latest/download/tanks-agent-kit.zip)，或运行 `npm run kit` 生成 `public/tanks-agent-kit.zip`。解压后打开 `坦克训练室.html`，也可执行 `node coach.mjs compare orbit.json example.json --seed 911000`。[训练包说明](scripts/tanks-agent-kit/README.md)
- 想改对战规则，从[模拟引擎](lib/tanks/engine.ts)和[策略校验](lib/tanks/strategy.ts)开始。想改回放、镜头或组局，查看[游戏界面](app/%5Blang%5D/tanks)。[存储实现](lib/tanks/store.ts)负责 SQLite、战绩和回放。

## 自托管和可选功能

```sh
npm run build
TOKRACE_TANKS_DIR="$HOME/.local/share/tokrace-tanks" npm start
```

生产环境使用单实例和可写的持久目录，容器部署请挂载数据卷。目录应位于网站目录之外。没有配置存储时仍能观看内置演示，提交等依赖数据库的请求会返回 503。服务对外开放前配置 HTTPS 和请求限流。

两个扩展均为可选项，配置示例见 [.env.example](.env.example)。本地复制为 `.env.local`，改完重启。生产环境的 `NEXT_PUBLIC_` 变量要在构建前设置。

- **GitHub 登录**使用自己的 Supabase 项目，启用 GitHub OAuth，允许跳回本站 `/tanks?tab=garage&login=success` 和 `/en/tanks?tab=garage&login=success`。仅填公开匿名密钥。访客可直接用车钥匙。
- **模型复盘与策略优化**仅在本机回环地址开放。填写兼容 Chat Completions 的服务地址、模型、API Key 和单独的解锁口令。用 `openssl rand -hex 24` 生成口令，在界面输入口令即可。调用时会发送所选策略或复盘信息给配置的服务，可能产生费用。自托管版不使用官网模型额度。

## 测试和贡献

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

欢迎提交 [Issue](https://github.com/twonly/tokrace-tanks/issues) 或 Pull Request。复现比赛问题时请附上版本、地图编号、模式、参赛顺序和可公开的最小策略。修改模拟逻辑时请补一个固定种子的回归测试。

## 许可证

[MIT](LICENSE) © 2026 TOKRACE。允许商用、修改和闭源再分发。分发软件副本或实质性部分时请保留版权声明和许可声明。
