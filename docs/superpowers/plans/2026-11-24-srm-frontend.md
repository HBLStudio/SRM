# SRM前端规范落地实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 将现有供应商协作前端调整为 SRM 规范要求的统一工作台、业务列表/详情、反馈和响应式体验。

**Architecture:** 保留现有 React 路由、接口和业务组件；用 `common.tsx` 提供统一页面头部、状态反馈、弹窗与通知提示；在 `App.tsx` 统一壳层和顶栏，在 `Orders.tsx`/`OrderDetail.tsx` 调整业务展示，在样式文件集中实现 232px 导航、56px 顶栏、4px 间距、浅色变量和断点。

**Tech Stack:** React 19、TypeScript strict、Vite、原生 CSS 变量、Phosphor Icons、Playwright。

**Spec:** `docs/superpowers/specs/2026-11-24-srm-frontend-design.md`；外部规范 `D:/组件库与前端开发规范/docs/SRM供应商管理开发规范.md`。

## Global Constraints

- 只使用 React 19、TypeScript strict、Vite、现有 CSS 变量和 Phosphor 图标库。
- 232px 侧栏、56px 顶栏、1440px 内容最大宽度、左右 24px 留白。
- 页面标题使用中文业务名称；缺失数据用“—”或明确待核实。
- 所有交互保留语义元素、可见标签、焦点环和键盘行为。
- 不新增没有接口支撑的业务字段，不改变已验证业务规则和供应商数据隔离。

## Review Focus

- 供应商端是否把未授权订单、来源内容或内部信息渲染到页面、错误或附件入口。
- 筛选、搜索、刷新及数据失败时是否清空已成功内容或丢失用户输入。
- 375px/768px 下订单列表是否横向溢出、点击区域是否小于触屏标准。
- 弹窗关闭、Esc、提交失败和重复提交是否符合焦点与状态要求。
- 页面标题与主操作是否在首屏可见，是否误用装饰性副标题和无功能按钮。

### Task 1: 统一页面壳层与公共反馈

**Files:**
- Modify: `web/App.tsx`
- Modify: `web/common.tsx`
- Modify: `web/styles.css`
- Test: `tests/e2e/workflow.spec.ts`

**Interfaces:**
- `PageHead` 保持现有 props，新增可选的状态计数 slot 但不改变调用方必填项。
- `Feedback`/`ErrorBox` 继续通过业务组件传入中文业务结果。

- [x] 增加壳层验收断言：桌面顶栏 56px、导航 232px；供应商端只显示允许的工作入口；所有视口无横向溢出。
- [x] 运行相关浏览器测试，确认新补充的安全焦点断言在修正前失败。
- [x] 调整 `App.tsx` 顶栏为面包屑、全局搜索入口、帮助入口、通知入口、账号区；无通知接口时入口显示“暂未接入通知中心”，不渲染假数据；搜索名称随身份使用正确业务称呼。
- [x] 调整 `PageHead` 为固定标题区，显示真实状态和范围计数；保留现有 props 兼容旧调用方，不再显示装饰性说明。
- [x] 完善 `Modal` 的标题唯一性、关闭后焦点回归和 Esc 关闭；发货确认默认聚焦返回修改。
- [x] 用 CSS 变量和媒体查询实现骨架、焦点、按钮状态、移动端底部导航及完整可见的手机端内部导航。
- [x] 运行浏览器测试与 `npm run typecheck`；完整复验结果见本文末尾。

### Task 2: 订单列表与空/失败状态

**Files:**
- Modify: `web/Orders.tsx`
- Modify: `web/common.tsx`
- Modify: `web/styles.css`
- Test: `tests/e2e/workflow.spec.ts`

**Interfaces:**
- 继续消费 `GET /orders` 返回的 `Order[]` 与 `orderStatus`、`qty`。
- `OrderRows` 对外保持 `orders: Order[]`。

- [x] 增加列表筛选后显示当前记录数与筛选状态的浏览器检查。
- [x] 把标题、筛选栏、搜索、列表和分页语义整理为规范顺序，筛选/搜索变化回到第一页语义。
- [x] 缺失日期、数量、供应商等值按“—”或明确待核实呈现；保留状态文字、进度和下一步动作。
- [x] 桌面保留列信息，768px 以下切为名称/状态/负责人/下一步紧凑行，不靠横向滚动。
- [x] 处理无数据、筛选无结果和加载失败三类状态；失败时保留上次成功列表。
- [x] 运行浏览器测试、类型检查和相关测试。

### Task 3: 详情、发货表单和交互反馈

**Files:**
- Modify: `web/OrderDetail.tsx`
- Modify: `web/ShipmentForm.tsx`
- Modify: `web/ChangePanel.tsx`
- Modify: `web/styles.css`
- Test: `tests/e2e/workflow.spec.ts`

**Interfaces:**
- 继续使用现有 `Detail`、`api`、`ShipmentForm`、`ChangePanel` 接口。
- 不新增删除、更正、作废等未确认业务动作。

- [x] 增加失败恢复与提交锁定浏览器断言，确认失败保留表单输入。
- [x] 详情页按“头部—主体—资料/操作侧栏”整理，来源资料与协作变更明确分组。
- [x] 发货表单继续三步内完成，日期/数量控件补充可见约束提示；草稿、待核对、正式发货状态用文字与标签共同表达。
- [x] 采购变更/取消按钮写明确动作与对象，提交中显示进行中，不使用默认浏览器确认弹窗。
- [x] 1024px 以下改单列，375px 保证触屏点击区和输入字号；日期键盘操作、日期上限及确认弹窗安全焦点已覆盖。
- [x] 运行浏览器流程、类型检查和后端测试。

### Task 4: 管理页与交付验收

**Files:**
- Modify: `web/Management.tsx`
- Modify: `web/management.css`
- Modify: `web/styles.css`
- Create: `.local/screenshots/srm-*` (generated evidence only)

**Interfaces:**
- 继续使用现有 `/suppliers`、`/admin/users`、`/admin/feishu-users`、`/integration-events`、`/admin/audit` 接口。

- [x] 统一供应商、账号、接入和日志页面的标题、主操作、状态标签、真实计数、空/错/加载状态；刷新失败时保留上次成功内容。
- [x] 供应商创建表单继续只收已支持的字段；采购负责人来自通讯录，不回退到演示人员；默认显示合作中并记住筛选选择。
- [x] 账号角色配置保持超级管理员限制，375px/768px/1024px/1440px移动与桌面列表无横向溢出。
- [x] 运行 `npm run typecheck`、`npm run build`、`npm test`、`npm run test:e2e`。
- [x] 使用 375px 和 1440px 截图检查首屏主操作、状态、无截断和无横向溢出；运行业务术语检查。

## 实际复验（2026-11-25）

- `npm run typecheck`：通过。
- `npm run build`：通过。
- `npm test`：47项通过，包含当前工作区采购员管理检查。
- `npm run test:e2e -- --output=.local/e2e-utility-final`：35项通过。本轮新增8项辅助面板和任务范围回归，独立复审后的5项修复和当前采购员管理检查一并通过；实际通讯录只读入口按当前页面更新。
- axe 4.14.1 对登录页、工作台、采购订单、供应商、账号管理、采购推送接入及操作日志，以及375px/1440px帮助和通知展开扫描：7个页面与4个状态均为0项违规，使用本地脱敏模拟资料。
- `git diff --check`：通过。实际视觉证据保存在本机 `.local/screenshots`。

### Task 5: 按用户纠正减轻辅助面板并统一任务范围

- [x] 先增加通知不可用、无模态遮罩、任务直达、帮助与订单同时操作、窄屏和键盘、供应商空状态的浏览器回归，观察旧实现失败。
- [x] 将帮助改为并排辅助区，通知改为轻量面板，按身份和当前页面组织任务帮助。
- [x] 统一工作台及列表“需关注”范围，通知按钮直接应用条件；修正供应商无待回复状态。
- [x] 运行针对与全套回归、类型和构建、无障碍、文档及术语检查，正常尺寸复核截图并更新记录。

## Verification Commands

- `npm run typecheck`
- `npm run build`
- `npm test`
- `npm run test:e2e`
- `python C:/Users/28400/.codex/tools/check_business_artifact.py <交付文档或文本>`（若本轮新增业务文档）
