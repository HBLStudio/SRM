# 尚达 SRM

面向采购人员和供应商的订单协作系统。采购订单可接收 AIBJ 合同下单资料，供采购员核对后下发。供应商可查看订单、回复变更并登记发货。

- 内部人员使用飞书登录。供应商使用公司分配的账号登录。
- 采购订单支持筛选、排序、字段配置、Excel 批量新增和采购单号回填。
- 「列表」滚动模式保留工具栏、表头和分页，仅滚动订单表格。

## 本地运行

需要 Node.js 24 或更新版本、PostgreSQL 17。以下初始化命令用于 Windows，数据库默认在本机独立端口运行。

```powershell
npm ci
powershell -NoProfile -File scripts/setup-local.ps1
npm run dev
```

启动后访问 [本机开发入口](http://127.0.0.1:4327)。按 [.env.example](.env.example) 配置飞书应用和回调。填写 `INITIAL_SUPERADMIN_NAME` 后运行 `npm run bootstrap:superadmin`，系统会核对飞书通讯录中的唯一在职人员。`npm run demo:seed` 可在本地隔离库生成演示资料。

`npm run build` 检查类型并生成页面。`npm run check` 运行发布前检查。接口结构及演示样例见 [接口样例](docs/contracts)。
