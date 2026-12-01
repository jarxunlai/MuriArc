# 架构治理工作簿

用途：从业务意图找到**应该改的地方、不能搬走的责任、必须跑的门禁**。不替代 [产品架构](../ARCHITECTURE_cn.md)、[安全模型](../SECURITY_cn.md)、[迁移策略](../MIGRATION_cn.md) 或发布验收。盘点起点：本地 main 的 `96091ba`。下表是当前工作树的代码导航，不是所有函数已经审计、所有平台都验收过的声明。

## 两种图，不要把调用方向当作编译依赖

```text
页面意图 → MuriArcGateway ┬→ LocalTauriGateway → Tauri command + 本机 operator ┐
                         └→ RemoteHttpGateway → Axum route + 服务端 principal ├→ Application → Core port
外部 REST / MCP → scopes 与人类权限交集 ──────────────────────────────────────┘                  ↑ 实现
AI 会话 → 允许的工具 → 预览 / 草稿 → 人类批准 → 同一事务能力                         SQLite / PostgreSQL
```

DemoGateway 仅用于演示/浏览器测试，没有正式写入权限；DataGateway 另有导入、重映射和二进制传输契约。两者都不是新增第三种持久化实现的先例。

Rust **真实依赖图**运行 `python3 scripts/check_architecture.py --graph` 获取：从当前 Cargo manifests 读取 19 个成员的普通、optional、target 和 build 依赖；不复制完整边表到文档。dev-dependency 单列理解，如 Application 测试借 SQLite 作为 fixture，并不改变生产依赖方向。Core 不引用具体 Store，两个 Store 引用 Core。MuriArcStore 目前还继承 WorkspaceStore 与 AiOperationStore；分设 trait 并不表示每个持有者只得到最窄能力。Vue 由构建器按实际解析的运行时图检查环，类型导入不算运行时环。CodeGraph 提供导航，Cargo 元数据、Rolldown、SQL 和行为测试分别验证不同事实。

|模块组（覆盖全部 Rust 成员）|公开边界与改动入口|不应由它负责|
|---|---|---|
|core、application|domain 类型、不变量、store port 与共享契约；Application 提供注册、转笼、入组、动物详情等用例|框架 request、SQL 连接、模型客户端|
|store-sqlite、store-postgres|同一 port；各实现 SQL、锁、解码、原子写入、运行兼容性观测|分别定义相同领域判定|
|importer、snapshot、data|表格编解码、离线归档格式、受限导入/导出工作流及文件完整性|从输入文件推定审批；把业务 snapshot 当作数据库恢复|
|ai|固定工具、权限交集、provider 协议、会话工作流、正式写入前的批准|任意 SQL、真实密钥的长期存储、代签|
|server、desktop（src-tauri）|身份、路由/commands、版本化 DTO 与依赖装配|各自发明实验或育种规则|
|upgrade、delivery、muriarcctl、upgrade-executor、physical-driver|控制面状态、制品与部署、操作员命令、分步执行与物理环境操作|让长运行 Server 自行迁库、管理 Docker 或签名|
|standard-fixture、release-fixture、release-evidence、verifier（muriarc-verifier）|合成场景、按正式制品生成兼容样本、证据结构和独立验证|替项目所有者发布；用源码测试冒充最终制品验收|

## 状态所有权与修改半径

|概念/状态|权威来源与可持久化者|派生状态、允许重复与验证|
|---|---|---|
|动物身份、生命周期、笼位、项目分配|Lab 拥有 Animal；Core 的 animal / project_animal / organization，Application 编排；Store 同事务写 event、revision、audit/provenance|Project 是关系与可见范围，不另造动物主档；动物详情是受限读模型，不是第二个写模型|
|遗传、繁育、入组|Core genetics / breeding / experiment；先按 animal 限定未删除、未作废的检测记录，再按 definition 选当前记录，以创建顺序及 id 决胜；入组时在原事务/锁内冻结|当前投影、全部历史和冻结快照不互相替代；ADR-0004、0005、0007；两库 contract、UI demo 行为|
|模板、观察、测量、样本|Core experiment / observation / records；Application 用例，Store 负责不可变发布与版本历史|页面草稿不是已签署的科学记录；数据索引不得脱离动物/实验关系|
|AI 模型、对话、权限与批准|版本化 profile、immutable binding、AiOperationStore；可信执行端核对 actor/scope 和 revision；附件来源解析核验对象字节；导入 Job 独立核对持久绑定、作用域和预览指纹|UI 只表达意图。Server 密钥加密与 Desktop keyring 引用不是平行实现；模型不可读取对象路径或私钥|
|附件、导入、导出|Core 元数据与 Job，data::AttachmentFiles / DataFiles 管字节与工件，importer 管解析|数据库行与文件是不同资产；普通导入与 AI 来源的归档条件不同；预览不能直接作为提交|
|身份、权限、项目选择、缓存|Server 会话/授权是权威；本机 operator 是不同信任边界；projectContext 拥有当前页的会话投影及项目选择|sessionStorage 是每用户便利缓存，不授权；组件只渲染，旧请求不得发布到新上下文。useAiAssistant 拥有临时 composer 和预览资源|
|品牌、UI、组件|branding/brand.json 为品牌源；ui/src/styles 下的 tokens、global 与 Naive theme 分别服务 CSS 与组件库|CSS 变量与 Naive 字面量目前有 theme 测试；不因看似相同就删除。在现有 views、composables、domain、services 放责任，不迁目录凑整齐|
|错误、重试、日志|Core/Store 错误 → Application → server/error.rs 的 HTTP envelope 或本机 command；AI provider 错误先脱敏；Server technical_logs 自有生命周期|错误投影可不同；重试/幂等取决于操作类型，不做全局自动重试。技术访问日志不是正式 Audit/Provenance；后者不可按日志策略清理|
|配置、迁移与交付|Cargo/前端 manifest 与锁文件；运行时由入口解析环境；SQL + checksums 固化库状态；ReleaseIdentity、generation 和 lease 绑定运行代际|不得为统一 2 个 edition 合并秘密或数据库；上游签名、独立 verifier、Python gate 各有不同信任来源|
|测试与工具链|core::store_contract 的共享场景在两个 Store 具体套件执行；Python 发布测试、Vitest、双端构建、Playwright、CI 的 Windows/物理门禁分工|一次 test 命令成功不是实际 PG、WebView 或正式 RC 通过；参考 [环境门禁](../ENVIRONMENTS_cn.md)|

## 重复/偏离台账与分派

已实施的垂直切片见下节。剩余事项按**下次能作的决定**分类，避免把文本重复数当作收益。

|优先级 / 状态|证据与风险|下一步与验收；禁止事项|
|---|---|---|
|P1 / 决策前置|Server technical_logs.rs 的预览与查询已共用 read_policy；delete_eligible 保留在删除语句内重读策略，预览与删除可能处于不同可见快照。是否允许期间新增行影响批准范围是行为问题|所有者定“同数还是同一批行”、并发更新/自动清理语义；以独立 PG 卡实选择集与审计。不可对实际日志执行清理，不改正式 Audit|
|P1 / 需要独立会话契约|RemoteHttpGateway 与 RemoteDataGateway 各自处理 HTTP、CSRF 和失败。前者含认证/改密，后者含文件下载、上传和幂等重映射|先列各自错误/重试/流式响应矩阵，特别是未登录、重新登录与不可重放 body。不能用统一重试器重放写入|
|已收口 / 工具链|ui/package.json 的 packageManager 是准确的 pnpm 版本；三条 CI 路径、Docker 与 Windows/Linux 工具链不再另设版本|Windows 保留“已运行版本必须等于 pin”的检查；示例文档由测试防漂移。测试脚本与源码构建不代替签名的正式制品验收|
|P2 / 有意保留|AI 数据工具双端多段类似的操作：Server JobRepository 与 DesktopDataState 的创建/重放时机、权限注入和失败映射并不完全相同|共用 binding、归档判定与白名单投影；若要合并事务编排，先补并发确认与重复作业契约，勿抽一个充满 edition flag 的基类|
|不立项|Store port 较宽；单一文件长；多个 SHA 字符串、日期/表单函数、HTTP 错误看似近似|仅有文件大小无理由新建 crate。裸 hex、带前缀摘要、严格小写发布 digest 不是一个契约；纯类型引用亦不等于运行时环|
|所有者决策|一般 snapshot 恢复、跨版同步、已发布 migration 变更、正式兼容性承诺|按 MIGRATION、UPGRADE 与最终物理 RC 独立验收；不把历史异常推定为研究者已确认|

## 工作批次与可验证产物

每条由调用方迁移而不是行数衡量；Git 提交是实际变更与回退单位，不把此文件当作第二份测试实现。

- 发布矩阵：统一可运行的 backend/profile 组合；planner 保持配置顺序，RC gate 仍独立核验完整集合。严格 JSON 保留入口各自的错误与编码；一次读取的字节同时用于报告解析和证据摘要。
- UI：文件选择/校验从重复常量收为 AI 文件策略，区分来源材料与私有图片；消除 demo → gateway 的运行时反向引用，生产构建检验环。
- 作用域：过期的项目初始化结果不再覆盖新上下文；已作废的导航不继续处理深链接。并发、失败重试及 router 行为由测试覆盖。
- 分组与入组：两 Store 不再各定一套获批分组载荷规则；在每个 adapter 内，普通入组和已批准分组通过同一路径冻结快照。窗口分页/历史查询保留；demo 新入组遵循 ADR-0007，不改既有历史。
- AI 来源：原 runtime 专属 resolver 合并；模型无关的附件解析仍在 data。两个 transport 注入可信 Store 与文件根，不提供路径给 UI/模型。旧 Job 与新 Job 使用同一绑定检验。
- 兼容性：Core 生成 ledger / release identity 的有序发现；两个 Store 观测真实数据库和活跃 generation/lease。没有修改 SQL 迁移或发布格式。
- 门禁：Python 用 Cargo 元数据落实现有层向；本机缓存、生成物及运行数据不纳入 Git。

并行开发时以一条业务意图认领写入范围。跨层切片由一人负责两个 adapter 与共享契约；独立复审者比较原调用次序、拒绝路径、事务/锁、对外 DTO 和测试。同一提交只包含认领切片，串行写共享 Cargo target；任何特定平台未跑的门禁单独记录。

### HTTP 客户端的边界对照

|行为|RemoteHttpGateway|RemoteDataGateway|
|---|---|---|
|会话与 CSRF|restore 合并 session/CSRF 加载；写入缺令牌直接拒绝|每个实例首次写入单独取 CSRF；schema、模板和工件读取不需要它|
|错误与下一次动作|401 清会话/项目并交给登录流程，指定错误可引导改密；网络错误归一|JSON 401/403 作废本实例的 token，下次显式操作重新取；文件下载与 JSON 的响应处理不同|
|写入与响应|按领域 DTO 映射，也有必须保留的二进制 Response|必须原样上传 File；下载保留原媒体类型；重映射幂等键按实例管理。两边均不应自动重放本次写入|

共同设置 cookie 和拼接 URL 不足以支撑再建一层 HTTP 框架。若将来决定两个 gateway 共享会话生命周期，先在这些差异上建立回归矩阵。

## 逐批进度（按可独立复审的变更查找）

|切片|提交|原来要同步维护的位置 → 现在的验证点|
|---|---|---|
|发布矩阵与证据解码|`857b182`, `b101b0c`|planner / driver / readiness 的 backend/profile 对照归一；严格 JSON 的入口共用解码器，fixture 原始字节只读一次。保留宽松入口与严格入口的差异|
|Rust / UI 结构门禁|`8d21cf0`, `8df4734`, `9c504dd`|禁止直接向外层依赖；消除 demo 的运行时反向 import；Linux 按工作区而非手工 crate 名单运行（此前漏两个 fixture producer 的直接门禁），Windows 另验|
|前端状态与展示契约|`23945c7`, `14514c2`, `ff2cd6a`|选择器与上传前置校验、demo 入组快照、项目加载迟到的成功/失败与清空后的导航均有行为测试|
|Store / Core|`cd06503`, `684d606`, `b257ca2`|同一分组申请与 provenance、同一会话/审批 preflight、同一事务内 enrollment 捕获；锁、实时状态复查及 rollback 仍属 adapter|
|AI 流程|`0a1b08f`, `22dc26a`, `03330f2`|两端附件 resolver、来源 Job 绑定、首次确认与幂等重放的 durable Job/ToolRun receipt；保留私有元数据但不把它作为模型输出|
|数据库兼容性|`3ee1b76`|一套有序 reporting：账本错误 → 未知版本 → 缺部署或身份不符 → 实库 generation / lease；SQLx 行解码、写入和不可变迁移未变|
|开发与测试工具|`8a5b071`, `669affc`, `59a8c4c`, `0a46a42`|文档检查只读本树源码；Postgres 测试不凭连接串中任意位置的子串判断库名；同库重复测试不再复用固定 token 或把另一轮审计计入本轮|
|技术日志|`ee6ad36`|一个策略读取实现；共享默认值。合成 PG 契约覆盖行数与保留天数的交集、人工与自动清理的不同审计；并发确认语义未变|

### 下一次复扫的判据

以最近两端共改的业务概念作入口，检索调用者与事务，再比较投影、SQL 及拒绝顺序。本轮另用跨文件连续代码片段对照辅助找候选：同名函数之外，找到了单动物入组、Desktop 时间线及 AI 工具输出中的复制。**相似块并非违规**：两库并行实现相同 Store 接口必然有相似签名、SQL 参数绑定与委托，删它们会把后端差异泄漏给上层。信任边界或锁/存储语义尚未证明等价时，默认保留。正式交付、跨版数据迁移和改变审批含义的工作不进入本轮安全重构。
