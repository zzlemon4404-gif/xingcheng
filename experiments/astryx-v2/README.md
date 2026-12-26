# 羽落星城 V2 · Astryx 界面实验
基于最新桌面试用版 dfd61d4 分离的实验目录，不修改原有 Electron、SQLite、业务源码或构建入口。只演示视觉层级、布局、真实 Astryx 组件和少量内存交互。合成数据，不连接门店数据库，刷新即恢复。不是可实际盘点的版本。
使用 @astryxdesign/core / theme-neutral 0.7.36（React 19，MIT），见 https://github.com/meta/astryx 。页面使用真实 Table/Button/TextInput/Badge/Card；左侧导航、布局和部分交互由实验代码实现。
## 运行
```sh
npm ci
npm run dev
npm run build
python preview.py
```
可把生成的单文件 HTML 直接用浏览器打开。验证版使用数字输入模拟扫码；没有对接真实扫码枪、SQLite、权限、导入/导出、完整库存字段或卖场场景。满意后先对齐六页完整信息架构和业务字段，再接入原有命令/读模型；不得用本实验计算代替现有生产逻辑。
## 已测
Chromium 1440×900，运行生成的 HTML：差异表 8 行、盘亏筛选、详情加一、模拟扫码、全部核对、结束进入记录均通过，无页面 JS 异常。测试脚本 smoke.py 需要 Python Playwright 及 CHROME_PATH 指向可用 Chromium。
