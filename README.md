# xingcheng（拾数盘点原型）

公开原型仓库，供 Claude、Google AI Studio 等工具免授权读取项目资料与网页源码。

## 内容
- 根目录：最新完整网页源码（入口 `index.html`，差异对账页 `reconciliation.html`），来源 assets 仓库 `review/shishu-inventory-20261220` 分支 `shishu-site`（提交 220ac313，2026-12-22 核实为该仓库最新分支；main 分支为更早的 2.5D 模型提交）。
- `docs/`：PRD v1.3、架构、设计、任务与评审文档，来源 Shishu-V2 `main`（提交 985ee193）。
- `AGENTS.md`：协作规范。`collaboration/`、`feedback/`：协作消息与问题清单（已脱敏）。
- `SITE-README.md`：网页源码原说明。

## 运行
在本目录运行 `python -m http.server 8000`，打开 http://localhost:8000/ 。也可直接用静态托管打开 `index.html`。
预览（免登录）：https://raw.githack.com/zzlemon4404-gif/xingcheng/main/index.html

## 数据说明
本仓库只含模拟示例数据。真实门店库存、进货价明细、私人信息、账号凭证、京东收银链接均已排除；试玩请勿提交真实盘点表或凭据。原私有仓库保留不变。
注：PWA 图标 icon-192.png / icon-512.png 为二进制文件，未随文本快照推送，不影响网页功能。
