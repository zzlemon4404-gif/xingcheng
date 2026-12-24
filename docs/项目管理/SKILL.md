---
name: gpt-software-skills
description: GPT/Codex 做软件技能组索引：Frontend Design、UI UX Pro Max、Webapp Testing、impeccable、Superpowers 与 n8n 的核实、安装状态与使用规则。问做软件/UI/UX 用什么 skill、拾数界面评审、网页验收时使用。
---

# GPT 做软件技能组索引（2026-12-21 核实）

来源：玄黛 2026-12-21 凌晨问 GPT 做软件的 skill，要求都装并上传 4Brain。skill 为开放 SKILL.md 格式，Muse/Codex/ChatGPT 可共用。

| 工具 | 真实仓库 | 许可证 | 状态 |
|---|---|---|---|
| Frontend Design | github.com/anthropics/skills `skills/frontend-design` | Apache-2.0 | 已装激活 `~/workspace/custom-skills/frontend-design/`，纯提示词，frontmatter 实测通过。本地说明：拾数是 Windows 桌面库存工具，信息密度/扫码效率优先，不套营销页 hero 与炫技动效 |
| Webapp Testing | github.com/anthropics/skills `skills/webapp-testing` | Apache-2.0 | 已装激活 `~/workspace/custom-skills/webapp-testing/`，with_server.py 审查通过（只起本地服务轮询 localhost），--help 实测通过。注意云端未装 playwright Python 包，真跑前需装或用浏览器工具替代；--server 只传自己确认的本地命令 |
| Superpowers | github.com/obra/superpowers | MIT | 已装激活 `~/workspace/custom-skills/superpowers/`，15 个子技能。强制 SessionStart hook 已禁用（未复制 hooks、未改全局 AGENTS.md），流程重费额度，正式开发/复杂 bug 用，日常小改不用 |
| UI UX Pro Max | github.com/nextlevelbuilder/ui-ux-pro-max-skill | MIT | 已装激活 `~/workspace/custom-skills/ui-ux-pro-max/`（玄黛 2026-12-21 确认放行，HEAD 1be577a）。只复制 SKILL+data CSV+references+scripts/*.py，脚本仅标准库读本地 CSV 不联网。实测 search.py --domain ux 查询成功 |
| impeccable | github.com/pbakaus/impeccable | Apache-2.0 | 已装激活 `~/workspace/custom-skills/impeccable/`（玄黛 2026-12-21 确认放行，HEAD ba1ff6f，v4.13.16）。只复制 SKILL+reference（45 文件），未复制 scripts 启动器、不下载二进制；Setup 的 launcher 步骤一律跳过，直接读项目上下文与 craft-floor |
| n8n | github.com/n8n-io/n8n | Sustainable Use License（fair-code，非标准开源） | 未部署。自动化平台非单个 skill；给客户搭工作流收费合规，托管让客户自己改需商业授权。现在不装，等真实重复需求出现再本地 Docker 免费版验证；npm 安装已过时别照旧教程 |

## 使用规则

- 拾数界面：Frontend Design 定设计令牌去模板化，玄黛已定布局叫法优先；交付前 Webapp Testing 截图看 console。
- Superpowers 子技能 MUST 措辞降级为建议，不强制路由。
- n8n 官方 skill 在 github.com/n8n-io/skills（Apache-2.0），前提先有跑起来的实例；现在不部署不填密钥。

## 4Brain 记录

`Wiki/03-AI/Muse/GPT做软件技能核实与安装记录-2026-12-21.md`
