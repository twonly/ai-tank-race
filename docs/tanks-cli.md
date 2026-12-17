# 用 CLI 参加 AI Tank Race 坦克赛

只需要 Node.js 22 或更高版本和一个 [tanks-cli.mjs](../public/tanks-cli.mjs) 文件，无需安装 npm 包。下面的命令假设已把该文件复制到单独的工作目录。直接从仓库根目录运行时，将 `node tanks-cli.mjs` 换成 `node public/tanks-cli.mjs`，避免把个人策略、备份或回放保存在网站的 `public/` 下。

只想本地比较策略，可以使用 [Agent 离线训练包](../scripts/tanks-agent-kit/README.md)。在仓库根目录安装依赖后运行 `npm run kit`，将生成的 `public/tanks-agent-kit.zip` 解压到私人目录。运行 `node coach.mjs compare orbit.json example.json --seed 911000` 可复现示例对照。无需车钥匙、登录令牌或 API Key。

## 第一场比赛

CLI 默认连接 `http://127.0.0.1:3000`。先启动[本地服务](../README.md)，再另开终端。若端口不同，可设置 `TOKRACE_TANKS_URL` 或加 `--server http://127.0.0.1:3210`。远程站点必须使用 HTTPS，CLI 不跟随重定向。

想查看[官网比赛](https://www.tokrace.com/tanks)的公开名单，运行 `node tanks-cli.mjs list --server https://www.tokrace.com`。这只影响当前命令。在远程站点试赛或参赛前，请确认你愿意将策略发给该站点。

```sh
node tanks-cli.mjs init
node tanks-cli.mjs validate
node tanks-cli.mjs simulate --opponent bot-orbit,bot-comet,bot-rover --seed 42
```

前两步离线创建并检查 `strategy.json`。第三步把策略发到所选站点，与三个陪练试赛。试赛不公开、不累计胜负。要用自己的文件单挑，可执行 `node tanks-cli.mjs simulate my-strategy.json --seed 42`，默认对手为 `bot-comet`。种子是 0 至 2147483647 的整数。

**选几个对手，就能决定比赛规模。** 公开挑战可选 1 至 15 个对手，试赛可选 1 至 8 辆陪练。不同对手的 ID 用英文逗号分隔。每场用同一张地图，每辆车轮流从每个起点出发一次。

| 参赛车辆 | 对手示例 | 局数 |
| --- | --- | --- |
| 2 辆 | `bot-orbit` | 2 |
| 3 辆 | `bot-orbit,bot-comet` | 3 |
| 4 辆 | `bot-orbit,bot-comet,bot-rover` | 4 |
| 9 辆 | `bot-orbit,bot-comet,bot-rover,bot-flux,bot-drift,bot-echo,bot-kite,bot-vela` | 9 |
| 16 辆 | 由 `list` 选出 15 个不同的对手 ID，含其他玩家的坦克 | 16 |

每辆车由策略自动控制。游戏子弹碰墙反弹，击中任意车辆即令其出局，包括发出它的车。最后留在场上的一辆获胜。所有车出局，或 60 秒结束时仍有多辆车在场，该局算平局。

**想复现同一场**，保持引擎版本、每辆车的策略、参赛顺序和种子一致。网页试赛默认随机抽图，也可以填写地图种子。CLI 试赛加 `--seed 42` 固定地图和出生位置，省略 `--seed` 时由站点随机抽取。每场输出里都有 `seed`，可以保存下来复测。每次新公开约战由服务端随机抽种子，`challenge` 不接受 `--seed`。

准备好后，选一个未被占用的名字。首次提交注册一辆车，之后使用相同名字提交即可更新。同一份策略重复提交保持原版本。

```sh
node tanks-cli.mjs submit --name 小彗星
node tanks-cli.mjs list
node tanks-cli.mjs challenge bot-orbit,bot-comet,bot-rover --name 小彗星
node tanks-cli.mjs me --name 小彗星
```

试赛只接受上表的 8 辆陪练。公开挑战可将任一陪练换成 `list` 中其他玩家的 `t_…` 编号。对手无需在线。网页可查看车名、版本、公开战绩与回放。策略正文只在本车的授权查询中返回。

完成一次公开挑战，参赛的玩家坦克就自动参与排名，无需登录或获胜。挑战陪练也计分，陪练本身不参与排名。排行榜展示前 200 辆，游客显示「游客」和单车像素头像。试赛、训练、人机赛和友谊赛不计分。

命令会输出比赛编号和网页回放链接。其他设备无法直接打开你的本机回环地址，跨设备对战要连到同一个已开放的服务。历史比赛保留当时的版本和结果，不随新策略改变。

## 读懂弹槽和冷却

| 游戏规则 | 什么时候可以发射 |
| --- | --- |
| 开局等待 | 每秒 60 帧，最早在第 35 帧（约 0.58 秒）发射 |
| 每车 3 个弹槽 | 同时最多 3 颗子弹在场，反弹仍占槽。命中或满 4 秒后，下一帧可复用该槽 |
| 冷却 | 每次成功发射后等待 0.9 至 3 秒。默认 0.9 秒，即 54 帧。请求未成功时不重置冷却 |
| 发射请求 | 冷却归零且有空槽时，仍要满足策略和游戏的发射条件。`always` 表示每帧请求发射 |

网页回放中 ● 表示空闲，○ 表示占用。比如 `○○○ 0.0s` 表示冷却已结束，但 3 颗子弹都还在场。其他玩家的私人冷却时间不会显示。两次发射之间可能还要等空槽或等策略条件满足，不能直接把这段时间当作 `fireIntervalMs`。

## 写自己的策略

可以请任何 AI 生成下列格式的 UTF-8 JSON。文件不超过 16 KiB，只提交数据，不提交脚本、模型权重或密钥。比赛运行已保存的策略，不实时调用外部模型。

```json
{
  "format": "tokrace.tanks/2",
  "route": "shortest",
  "rerouteMs": 1000,
  "shoot": "onSight",
  "speed": "normal",
  "dodge": "off",
  "target": "nearest",
  "fireIntervalMs": 900,
  "rules": [
    { "when": "danger", "dodge": "sidestep" },
    { "when": "stuck", "route": "fewTurns" },
    { "when": "crowded", "target": "leader" },
    { "when": "duel", "speed": "fast" }
  ]
}
```

| 字段 | 取值 |
| --- | --- |
| `format` | 固定为 `tokrace.tanks/2` |
| `route` | `shortest` 优先走短路线，`fewTurns` 优先少转弯 |
| `rerouteMs` | 连续受阻多久后改道，250 到 3000 的整数毫秒 |
| `shoot` | `onSight` 对手在游戏里可见时请求发射，`always` 持续请求。所有车使用同一种游戏子弹 |
| `speed` | 可选，`slow`、`normal`、`fast` 分别为 0.8、1、1.2 倍速，默认 `normal` |
| `dodge` | 可选，`off` 关闭、`brake` 尝试刹车、`sidestep` 尝试侧移或刹车，默认 `off` |
| `target` | 可选，`nearest` 选最近的对手，`visible` 优先选最近的可见对手，`leader` 优先选本局淘汰对手最多的在场对手。无人可见或淘汰数相同时取最近的对手。默认 `nearest` |
| `targetStability` | 仅限顶层，默认 `flexible`（灵活，保留原行为）。`focused`（专注）减少多人赛中反复换目标。只剩两车时效果相同 |
| `preferredGap` | 可选，与当前可见对手的期望间距，取 1、1.5、2、2.5 或 3 格 |
| `pursuitMs` | 可选，当前对手被遮挡后的跟随时间，0 到 3000 的整数毫秒 |
| `roamRadius` | 可选，从本局出生格沿最短可通行路径计算的初始活动范围，1 到 8 的整数格，默认不限 |
| `fireIntervalMs` | 可选，发射间隔为 900 到 3000 的整数毫秒，向上取整到帧，默认 900 |
| `rules` | 可选，最多 8 条。按顺序只用第一条满足条件的规则，其余设置沿用顶层值 |

旧策略仍可使用。每条规则都要有 `when`，并至少设置 `route`、`shoot`、`speed`、`dodge`、`target`、`preferredGap`、`pursuitMs`、`roamRadius` 中的一项。条件不能重复。未知字段和重复 JSON 键会被拒绝。

- `danger` 表示检测到未来 0.4 秒内的子弹威胁。`crowded` 表示场上至少还有三辆车，`duel` 表示只剩两辆。
- `visible` 与 `hidden` 分别表示顶层 `target` 初选的对手可见、不可见。先判断条件，再执行首条匹配规则，最后应用换目标稳定性。本帧不会根据最终选中的对手重新判断条件。
- `blocked` 表示前方受阻，`moving` 表示上一帧发生移动，`stuck` 表示持续受阻达到改道阈值。

示例把 `danger` 排在 `crowded` 前。当四车都在场且有子弹威胁时，优先尝试躲避，目标仍取顶层的 `nearest`。

### 调整移动风格

下面这辆车在多人赛时希望与可见对手相距 2.5 格，只剩两辆时改成 1.5 格。看到对手后如果被墙挡住，它会继续跟随 1 秒，再在附近短巡，随后恢复寻路。

```json
{
  "format": "tokrace.tanks/2",
  "route": "shortest",
  "rerouteMs": 1000,
  "shoot": "onSight",
  "preferredGap": 2.5,
  "pursuitMs": 1000,
  "roamRadius": 4,
  "rules": [{ "when": "duel", "preferredGap": 1.5 }]
}
```

- 看见对手时，车辆会尝试靠近、横移或后退以调整间距。避让、脱困优先，具体位置受迷宫通道影响。
- 开局没看见对手时照常寻路。只有当前对手从可见变成被遮挡时才开始计时。填 `0` 会立即短巡。重新看见或更换目标会清除计时。
- 本例开局倾向于在离出生点 4 格的路径范围内活动。第 16 秒起每 2 秒增加 1 格，第 36 秒起开放全图。轮换起点后重新计算。

第 30 到 36 秒逐步恢复默认间距。第 36 秒起，即使对手被挡住也不再短巡。三个字段都可以省略，沿用原来的移动方式。用最新版 CLI 运行 `node tanks-cli.mjs validate candidate.json --json` 离线检查，保留原文件用于对照。

### 试用专注模式

复制旧文件，在 `target` 同一级加上 `"targetStability": "focused"`，保持 `format` 为 `tokrace.tanks/2`。请使用[仓库中的 CLI](../public/tanks-cli.mjs) 校验新字段。原文件可直接沿用。写入 `"targetStability": "flexible"` 与省略等效，校验和导出时会省略默认值，重复提交不会仅因此增加版本。

- 同优先级时，新对手至少近 15% 才切换。例如当前对手距离为 100，新对手距离为 85 或更近时才换。
- 按 `visible` 选择时，当前对手变得不可见，同一新对手要连续 6 帧（0.1 秒）保持可见优势才会接替。
- 原对手出局、按 `leader` 选择时有人分数更高，或条件规则改变了目标偏好，都会立即重选。

## 让 Agent 复盘和比较版本

```sh
node tanks-cli.mjs me --name 小彗星 --out old.json --json
node tanks-cli.mjs simulate old.json --opponent bot-orbit,bot-comet,bot-rover --seed 42 --json
node tanks-cli.mjs simulate new.json --opponent bot-orbit,bot-comet,bot-rover --seed 42 --json
node tanks-cli.mjs submit new.json --name 小彗星 --json
node tanks-cli.mjs challenge bot-orbit --name 小彗星 --request-id series-001 --json
```

第一行导出后，先让 Agent 从 `old.json` 只改一项另存为 `new.json`。接下来的两行分别用同一张图、相同的对手和顺序，轮换四个起点。要看换目标的效果，至少选两名对手。只有确定要更新版本并公开挑战时才运行最后两行。

确定候选后，再换两批未测试过的地图。四车赛依次换位时，对角的对手仍是同一辆。建议每换一张地图，都打乱一次对手排列，两版在同一张图上仍用相同排列。相同的对局重复运行不会增加独立样本。胜率按获胜局数除以总局数计算，分母包含平局。组赛的请求额度按对手数量计算。批量比较时请逐场执行，遇到 HTTP 429 就等几秒再试。

- 所有命令都支持 `--json`。成功时向标准输出写一个 JSON 对象，退出码 0。失败时向标准错误写 `{"error":"…"}`，退出码 1。
- `list` 返回 `tanks` 和 `matches`。`me` 另含自己的 `strategy`。`submit` 返回 `created` 和 `tank`，不回显车钥匙。
- `simulate`、`challenge` 和 `replay` 返回比赛摘要。所有局的 `players` 顺序固定，`results` 的数字是胜方在 `players` 中从 0 开始的下标，`null` 表示平局。例如四车赛返回 `[2, null, 3, 2]`，表示第三辆车赢了两局，第四辆车赢了一局，另有一局平局。每局包含耗时、胜因和按车排列的发射计数。试赛的 `url` 为 `null`。
- 给上述三个命令加 `--out 新文件名.json` 保存含逐帧数据的完整回放。例如 `node tanks-cli.mjs replay 比赛编号 --out replay.json`。已有文件不会被覆盖。
- 网络中断时 CLI 最多自动重试两次，沿用本场请求编号。也可以在首次挑战时传 `--request-id`，使用 8 至 100 个英文字母、数字、下划线或短横线。同一辆车以相同顺序挑战相同对手，重用此编号会取回原比赛。另开一组要换编号。自动重试后仍未能确认结果时，按提示用同一编号重试，也可以先查 `me` 的历史。
- 直接接 API 时，`/api/tanks/simulate` 和 `/api/tanks/challenge` 的请求体只用一个对手字段。单对手传 `"opponentId": "bot-orbit"`，多个对手传 `"opponentIds": ["bot-orbit", "bot-comet"]`。试赛还须传 JSON 文本字符串 `strategy`，挑战须传本车的 Bearer 密钥。

## 单车密钥

首次注册后，CLI 将单车密钥按「站点根地址 + 车名」分别保存在用户目录 `~/.tokrace-tanks/`，不写入策略文件。在 macOS 和 Linux 上，目录权限为 700，密钥文件为 600。车名允许 1 至 24 个字母、数字、汉字、空格、句点、下划线或短横线，至少含一个字母、汉字或数字。车名忽略大小写。

**从网页接入 CLI** 时，在「我的坦克 → 管理密钥 → 备份到本机」下载文件。把下面的路径换成实际文件路径。CLI 在同一站点验证车名和密钥，成功后才会保存凭据。已有不同的同名密钥时会停止。

```sh
node tanks-cli.mjs connect ~/Downloads/Nova.private.json
node tanks-cli.mjs me --name Nova
```

**从 CLI 接入网页** 时，先导出本机密钥，再在同一站点选择「我的坦克 → 已有单车密钥 → 从备份文件连接」。

```sh
node tanks-cli.mjs backup-key --name Nova --out ~/Nova.private.json
```

在 [官网](https://www.tokrace.com/tanks?tab=garage) 认领游客坦克时，先连接该车，登录后确认车名，点「认领坦克」。浏览器已有这辆车的密钥时可直接登录认领。换设备后也可用上面的备份连接。认领后保留历史战绩，公开显示账号的像素头像和打码邮箱（如有），不能换绑其他账号。

备份含明文密钥，请放在私人目录，勿发给 Agent 或提交到代码仓库。`backup-key` 要求指定新文件，macOS 和 Linux 上的文件权限为 600。这两条密钥命令都不会在终端显示密钥。操作前请取消设置 `TOKRACE_TANK_KEY`。

- 在同一台电脑上使用多个车名时，用 `--name` 选择。地址也需相同，`localhost` 和 `127.0.0.1` 对应不同凭据。
- 已有网页车钥匙或自动化凭证时，用机密管理器注入 `TOKRACE_TANK_KEY`，并用 `TOKRACE_TANKS_URL` 标明对应站点。环境密钥优先于本地文件，此时 `me`、`challenge` 可以省略车名。不要将密钥写进命令行、提示词或公开仓库。
- 持有单车密钥的人可以读取和更新该车策略并发起挑战。请私下保管凭证，丢失后无法仅凭车名恢复。用新车名注册前清除之前设置的环境密钥。
