# 拾数盘点 V2 — 首期架构基线 R02
状态：候选，待联合评审；未授权正式开发。
## 范围
替代盘点 Excel，不替代京东收银。Windows 单机、本地优先。四页：盘点工作台、总库存、实际库存（京东账面快照）、差异对账（仅异常及人工标记）。全局历史、设置、帮助。2.5D、实时同步、MCP、多人及多门店延期；不强制货位。语音文字、条码打印待设备验证。
## 来源与证据
本地 R02 报告称直接读取两份 XLSX OOXML：京东千余条、32列、重复/空条码/负库存均0、零成本12；批量扫码版六表，账面引用4:941，扫码4:5003。两文件未证实同批次。旧表空数量=1，正整数批量上限999999，同码累加，撤销清空同行A/B，差异=实盘-账面，金额=差异乘单价，未匹配另列，未扫计零。以上为此前审计报告，本次未独立复跑，不作为验收证据。
## 技术候选
Electron/React/TypeScript、SQLite、ExcelJS、JsBarcode，待旧源码及设备测试后锁定。renderer 禁止直接访问数据库/文件系统；preload 白名单 IPC；主进程业务服务校验参数、事务、持久化；导入导出与设备适配器独立。contextIsolation 开启，nodeIntegration 禁用，禁止任意 IPC 与远程页面执行。未来 MCP 仅调用同一业务服务，默认只读。
## 数据模型
product(id,barcode TEXT UNIQUE,name,sku,category,active); snapshot(id,source_hash,imported_at); snapshot_item(snapshot_id,product_id,book_qty,retail_decimal,cost_decimal,cost_status,raw_row); task(id,snapshot_id,state,created_at,closed_at); count_event(id,task_id,product_id,raw_barcode,delta,kind,request_id UNIQUE,reverses_id,created_at); count_state(task_id,product_id,qty,confirmed,revision); review(task_id,product_id,revision,status,note); tag(id,name,color); task_tag(task_id,product_id,tag_id); audit(id,action,entity,before_json,after_json,created_at); archive(task_id,payload,hash); import_error(snapshot_id,row,reason). 数量整数；价格十进制精度，显示两位，汇总舍入待确认。零成本保留并标记待核。未知条码保留原文。货位后续独立关联。
## 接口
import.preview/commit；task.create/pause/resume/submitReview/reopen/finalize；count.scan(barcode,qty=1,requestId)/adjust/undo/confirmZero；unknown.resolve；inventory.query；difference.query；review.confirm/revoke；tag.create/assign/remove；history.query/export；backup.create/restore。写操作校验状态与版本；事件、投影、审核失效、审计同事务；请求重试幂等，真实连续扫码不误判重复。撤销追加反向事件，归档不可覆盖。
## 规则
固定账面快照；新导入不覆盖。未盘与确认零区分；扫描正数不证明全商品已盘完；最终确认前处理未盘、未匹配和价格异常。差异页显示未管理、数量异常、数据异常、人工标记；货位延期不算异常。已审核默认隐藏但统计保留。数量差异=实盘-账面；零售和成本分别计算，盈亏分列，净额另列；未确认项不计最终损益。审核绑定修订号，变更失效。标签不修改客观差异。语音先预览确认；条码使用原编码。历史保留当时单价。
## 持久化与验收
SQLite 外键、事务、迁移版本；backup API 一致备份，恢复前备份当前库并校验。导出临时文件后原子替换。测试覆盖异常退出、重复请求、导入失败、历史不变、金额精度、未知条码、审核失效、真实扫码枪、Windows 安装与恢复。真实数据完整盘点，对照旧 Excel 已确认项目结果，记录实际耗时。
## 未决
旧源码、最新原型、设备、营业中变动、金额舍入、挂单延期范围待核。若营业中变动无法对齐，阻止受影响差异最终确认。产品经理更新 PRD，设计师调整工作台与差异页，协调人联合评审。本文件为本地 R02 的整理版，非逐字上传；不代表测试通过或开发授权。
