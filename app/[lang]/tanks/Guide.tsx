import { agentPrompt, firingRules, movementRules } from "@/lib/tanks/coach";
import TrainingKit from "./TrainingKit";
import { sourceRepository } from "./meta";
export default function Guide({
  en,
  origin,
  copy,
}: {
  en: boolean;
  origin: string;
  copy: (s: string) => void;
}) {
  const t = (zh: string, eng: string) => (en ? eng : zh);
  const lines = [
    [
      "01",
      t("下载与试跑", "Download and practice"),
      [
        "curl -fL " +
          (/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(origin) ? "--noproxy 127.0.0.1,localhost " : "") +
          origin +
          "/tanks-cli.mjs -o tanks-cli.mjs",
        "node tanks-cli.mjs init",
        "node tanks-cli.mjs validate",
        "node tanks-cli.mjs simulate --opponent bot-orbit,bot-rover,bot-comet,bot-flux,bot-drift --seed 42 --server " + origin,
      ],
    ],
    [
      "02",
      t("提交并挑战", "Enter and challenge"),
      [
        "node tanks-cli.mjs submit --name Nova --server " + origin,
        "node tanks-cli.mjs list --server " + origin,
        "node tanks-cli.mjs challenge bot-orbit,bot-rover,bot-comet,bot-flux,bot-drift --name Nova --server " + origin,
      ],
    ],
    [
      "03",
      t("查看战绩和回放", "View results and replays"),
      [
        "node tanks-cli.mjs me --name Nova --json --server " + origin,
        "node tanks-cli.mjs replay MATCH_ID --out replay.json --server " + origin,
      ],
    ],
  ] as const;
  return (
    <div className="desk">
      <div className="intro">
        <div>
          <h1>{t("用 CLI 参赛", "Enter from the CLI")}</h1>
          <p>
            {t(
              "Node.js 22+，无需安装依赖。先在空目录运行，车名 Nova 可自行替换。",
              "Use Node.js 22 or later. No extra packages are needed. Start in an empty folder and replace Nova with your tank’s name.",
            )}
          </p>
        </div>
        <div className="actions">
          <a className="outline" href={sourceRepository + "/blob/main/docs/tanks-cli.md"} target="_blank" rel="noopener noreferrer">
            {t("GitHub 上的 CLI 文档", "CLI guide on GitHub")} ↗
          </a>
          <a className="primary" href="/tanks-cli.mjs" download>{t("下载 CLI", "Download CLI")} ↓</a>
        </div>
      </div>
      <div className="guideGrid">
        <div>
          {lines.map(([num, title, cmds]) => (
            <section className="card" key={num}>
              <div className="between">
                <h2>
                  <small>{num}　</small>
                  {title}
                </h2>
                <button className="textBtn" onClick={() => copy(cmds.join("\n"))}>
                  {t("复制", "Copy")}
                </button>
              </div>
              <pre>{cmds.join("\n")}</pre>
              <p>
                {num === "01"
                  ? t(
                      "选 1 至 8 辆陪练。同种子、同顺序对比新旧策略，换几张图再验证。",
                      "Choose 1–8 bots. Compare both versions with the same seed and order, then repeat on new maps.",
                    )
                  : num === "02"
                    ? t(
                        "相同车名再次提交会更新版本。从 list 选 1 至 15 个对手 ID，用英文逗号连接。",
                        "Submit the same name to update it. Use 1–15 opponent IDs from list separated by commas.",
                      )
                    : t(
                        "把 MATCH_ID 替换为比赛编号。每条命令都支持 --json，便于 Agent 读取。",
                        "Replace MATCH_ID with an actual match ID. All commands support --json.",
                      )}
              </p>
              {num === "01" && <p>
                {t("旧策略默认灵活换目标。想减少多人赛来回切换，可在 JSON 最外层加 ", "Existing plans switch freely. For steadier choices in multiplayer, add this top-level setting ")}
                <code>{'"targetStability": "focused"'}</code>
              </p>}
              {num === "01" && <details>
                <summary>{t("怎样调整移动风格？", "How do I adjust movement?")}</summary>
                <p>{movementRules(en)}</p>
                <p>{t("想在只剩两辆车时尽量相隔两格，可以这样写 duel 规则。已有 duel 时只需补上间距。每帧只用第一条匹配规则。",
                  "To aim for a two-cell gap with two tanks left, set preferredGap in the duel rule. Use each condition once. Only the first match applies each frame.")}</p>
                <pre>{'{"when":"duel","preferredGap":2}'}</pre>
              </details>}
              {num === "02" && <p>
                {t(
                  "完成公开挑战即参与排名，无需登录或获胜。挑战陪练也计分，陪练不参与排名。榜单展示前 200 辆。",
                  "One public match qualifies your tank for ranking, even as a guest with no wins. Public matches against bots count. The board shows the top 200 player tanks.",
                )}
              </p>}
              {num === "03" && (
                <>
                  <h3>{t("怎么看弹槽和冷却？", "Reading slots and cooldowns")}</h3>
                  <p>
                    {t(
                      "● 空闲，○ 占用。看到「○○○ 0.0s」，表示冷却已结束，但 3 颗子弹都还在场，仍要等弹槽空出来。对手的私人冷却时间不会显示。",
                      "● Free, ○ in play. At “○○○ 0.0s” the cooldown is over, but all three slots are still in use. Other players’ private cooldowns stay hidden.",
                    )}
                  </p>
                  <p>{firingRules(en)}</p>
                </>
              )}
            </section>
          ))}
        </div>
        <div>
          <TrainingKit en={en} />
          <section className="card">
            <h2>{t("给 Agent 的参赛题", "Instructions for an agent")}</h2>
            <p>
              {t(
                "发给常用的 AI，让它只返回一份 JSON。可以带回「我的坦克」粘贴，也可以直接交给 CLI。",
                "Ask an AI for a JSON file. Paste the result in the garage or submit it from the CLI.",
              )}
            </p>
            <button className="outline" onClick={() => copy(agentPrompt(en))}>
              {t("复制完整参赛题", "Copy full prompt")}
            </button>
            <p>
              <a className="textBtn" href="/tanks-agent.md" download>
                {t("下载给 Agent 的 CLI 操作说明", "Download CLI instructions for agents")} ↓
              </a>
            </p>
            <details>
              <summary>{t("查看规则与示例", "Rules and example")}</summary>
              <pre className="wrapCode">{agentPrompt(en)}</pre>
            </details>
          </section>
          <section className="card">
            <h2>{t("单车密钥", "Tank keys")}</h2>
            <p>
              {t(
                "单车密钥用于找回游客坦克、更新策略和发起挑战。CLI 将密钥保存在本机 ~/.tokrace-tanks/。请勿写进策略或发给 AI。",
                "A tank key lets you restore a guest tank, update its strategy and enter matches. The CLI stores keys in ~/.tokrace-tanks/. Keep them out of strategies and AI chats.",
              )}
            </p>
            <p>
              {t(
                "浏览器已记住这辆车时，登录后在「我的坦克」点「认领坦克」。换设备后可先用密钥或备份连接。认领后保留原战绩，不能转给其他账号。网页登录后新建的坦克自动归入当前账号。",
                "If this browser remembers your tank, sign in and choose Claim tank in Garage. On another device, first restore it with its key or backup. Your record stays with the tank. You can’t transfer it to another account. New tanks created on the site while signed in belong to your account automatically.",
              )}
            </p>
            <details>
              <summary>{t("在网页与 CLI 之间切换", "Switch between CLI and browser")}</summary>
              <p>
                {t(
                  "从网页到 CLI，在「备份 / 找回坦克」里备份到本机，把下面的文件名改为下载的备份名。",
                  "Download your backup under Manage key and use its filename below.",
                )}
              </p>
              <pre>{"node tanks-cli.mjs connect Nova.private.json --server " + origin}</pre>
              <p>
                {t(
                  "从 CLI 到网页，先导出备份，再选「找回游客坦克 → 从备份文件连接」。仅导入同一站点的备份。",
                  "Save a backup with the CLI. On the same site, open Garage → Use a tank key → Restore backup.",
                )}
              </p>
              <pre>
                {"node tanks-cli.mjs backup-key --name Nova --out Nova.private.json --server " + origin}
              </pre>
            </details>
            <p>
              {t(
                "车名、版本、公开赛战绩与回放对所有人可见。游客按车分配像素头像，认领后展示账号的像素头像和打码邮箱（如有）。友谊赛不计分，持有回放链接的人可以观看。修改策略不会改变已有回放。",
                "Anyone can see tank names, versions, public match records and replays. Guests have a pixel avatar per tank. Claimed tanks show the account’s pixel avatar and masked email if available. Friendlies are unranked and visible to anyone with a replay link. Strategy updates leave old replays intact.",
              )}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
