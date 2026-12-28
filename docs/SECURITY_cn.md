# 安全

> [English](SECURITY.md) | 简体中文

## 安全状态

本文描述 `1.0.0 / E0001 / permanent-upgrade` 候选源码已实现的控制和强制部署边界，不代表真实 RC 或外部安全审计已经通过。

## 信任边界

浏览器输入、上传文件、REST/MCP 客户端、模型输出、Provider 响应、反向代理 header、备份介质和更新 metadata，在其责任边界完成校验前都属于不可信输入。

Desktop 的无密码本地入口只在可信 OS 账号内确认操作者；Server 才是具有完整账号安全边界的运行形态。

Windows 个人版在本机 Server 上使用专用入口。只有个人版启动器显式启用，且服务绑定固定回环地址、处于私有模式并禁用外部 API 时才能工作。服务核对请求的 Host、Origin、同源浏览器标记以及直连 TCP 客户端的 Windows 用户 SID 和会话编号。无法核对时拒绝进入。普通共享 Server 不提供此入口，个人版也不接受邀请码注册。

兼容更新时，固定入口从浏览器直连的套接字取得对端地址和端口，通过限定在本机、按次启动核验的内部连接传给处理进程。处理进程用原始连接和固定入口地址查询 Windows TCP 表并核验所有者，拒绝代理转发头。更新预检没有浏览器身份，无法用个人入口登录。实例目录包含受保护的进程控制信息，不能共享。

本机入口在服务端为既有操作者建立或恢复常规会话。页面不会拿到部署密码。权限检查、CSRF、操作记录、签署和敏感操作二次验证照常执行。已解锁的 Windows 会话属于信任范围，使用者应在离开时锁屏。实时通知只传递变更序号、类别和临时窗口标识，页面通过原有权限接口重读数据。

## Server 身份与会话

- 密码保存为 Argon2id PHC hash；管理 API 永不返回明文密码或 hash。
- Session/外部 Token 明文只在协议必需时出现，PostgreSQL 只保存不可复用 digest。
- 浏览器 Session 使用 HttpOnly、SameSite Cookie 和会话派生 CSRF；生产环境必须在 HTTPS 后启用 Secure Cookie。
- 身份验证实时读取 User、Credential、Membership、到期、撤销、停用、软删除和强制改密状态，治理变更立即生效。
- 公共端点不能泄露邮箱是否存在。账号级登录退避使用 HMAC 键控且有上限，仅在 Cloudflare Public profile（`MURIARC_AUTH_RATE_LIMIT_KEY_FILE`）下启用；Private profile 没有应用层登录限流，必须部署在可信网络内，或由对 `POST /api/v1/auth/login` 限流的代理保护。

`EnvironmentRoot` 由部署配置声明并在事务中核对。Root 密码通过宿主秘密轮换和重启修改，不能由读取现有凭据的 UI 修改。Root 治理权限也不能绕过 Lab/Project 数据授权。

## 私网邀请注册

支持 PostgreSQL 账号治理的 Private Server 提供受邀注册，登录页按运行时能力显示入口。无邀请的访客不能创建账号。Cloudflare Public、Desktop 和离线演示均不提供这组接口。在私网入口同时限制 `POST /api/v1/auth/login` 和 `POST /api/v1/auth/register`，禁止采集这两个接口及成员管理请求和响应的正文。

- 只有实验室管理员可用当前浏览器会话、CSRF 和本人密码签发或撤销邀请。项目管理员、外部令牌和 AI 均无此权。
- 邀请绑定实验室、邮箱和一个项目，生成后只返回一次明文。库内只保存邀请码摘要。24 小时后失效，同一实验室最多保留 500 个未过期待处理邀请。同一邮箱有待注册邀请时须先撤销才能重发。
- 注册时锁定并核对邀请、当前实验室、项目状态以及签发者账号、角色和凭据的版本。签发者变更后可撤销并重新邀请。每个邀请仅可创建一名项目只读成员。注册、凭据、成员关系、审计和邀请码消费在同一事务内完成。注册成功不会自动登录。
- 管理员应核对接收人的身份并私下转交邀请码。系统不发送邮件，也不会验证邮箱收件箱的归属。过期、已使用、已撤销、邮箱不符等情况对未认证调用者返回同一错误。

## 授权

权限同时核对 actor、Lab role、Project role、资源关系、operation 和 revision。外部 Token 只能进一步收窄人的有效权限。关闭外部 API 时，应在工具执行前卸载或拒绝 bearer 入口。

项目成员只看显式分配的动物及相关科研记录；同笼、同 Lab 或共享附件库均不自动构成授权。

## AI Provider 秘密

- **Server**：Provider 秘密按用户/档案版本使用 AES-256-GCM 加密，并用身份绑定 AAD。Master Key 版本推进前必须先成功解密并重新加密全部既有密文。
- **Desktop**：API Key 保留在 OS keyring；SQLite 只保存版本化 opaque reference。
- Root、Editor、Viewer 都不能读取或使用其他用户的 Provider 配置。
- API Key、密码、Session、CSRF、Token、签名私钥和解密后的 Provider body 不得进入 Debug、Audit、普通日志、Snapshot 或 UI state。
- 存在加密行时，Server 拒绝生成替代 Master Key。

## AI 执行控制

- 不向模型暴露 raw SQL、任意 URL、任意文件系统、账号/权限变更、migration 或部署控制。
- 工具 schema 固定且有边界；执行时再次核对授权和作用域。
- Ask/Auto/Full 不能覆盖人的权限、项目作用域、科研签署、加强审批或动作级禁止项。
- 模型写入先成为可审阅草稿。动物转移/死亡、删除、批量导入、用户治理、科研签署、图片证据批准和技术日志删除始终由人完成。
- Provider/模型失败只返回稳定脱敏诊断，不回显凭据、body 或内部数据库错误。

### 项目内助手审批

跨项目对话只读。来自网页或本地应用的单项目会话使用当前人的权限。新管理工具不向外部令牌开放。会话中换模型或切换 Auto、Full 均不会扩大权限。

| 拟执行的动作 | 需要的权限 | 确认时的核对项 |
| --- | --- | --- |
| 登记并分配项目 | 动物写入、项目动物分配 | 项目、编号、性别、品系、出生日期。初始笼位为空 |
| 添加动物备注 | 动物写入、项目读取 | 项目分配、动物版本、备注原文 |
| 创建实验草案 | 实验写入 | 研究者签署。已选模板必须仍是同一实验室的已发布版本 |
| 实验分组与纳入 | 实验写入 | 研究者签署。显示分组种子、每组编号和排除项。再次核对成员、版本和分组预览 |
| 繁育配对 | 实验室繁育管理、项目读取 | 研究者签署。重查繁育群、动物、角色、状态、分配和版本。交配与产仔另行记录 |

测量草稿权限本身不授权实验分组。审批与业务变更、审计和来源记录共享事务。冲突时整笔回滚，用户可以重新核对或拒绝旧稿。模型摘要只用于当前请求。模型无法通过摘要传达审批、替换事实或恢复用户已关闭的历史。

## 上传、附件与私有 AI 资产

文件名只是普通 metadata，不能成为路径或响应 header。上传分别限制大小、扩展名、media、结构、像素/帧和解压预算；图片必须净化后才能进入模型。对象读取/删除前校验 object key 和 hash；路径穿越、符号链接等攻击 fail closed。

私有 AI 图片、来源、Prompt、候选和 Job 只对 owner 可见。人工建立并批准正式关系前，它们不进入项目作用域或业务 Snapshot。

## Audit、Provenance 与日志

正式业务写入保存 actor、source、revision、时间、Audit 和适用的 Provenance。Audit 不是秘密仓库：transport 证明、Key、私有对象路径和敏感 Provider payload 必须排除。

Server 技术访问日志与正式 Audit/Provenance 分离。保留策略同时受条数和天数约束，只有 Environment Root 能预览策略变更或手动清理；正式 Audit/Provenance 不参与技术日志清理。

## 数据库与升级安全

原生开发预览的自动更新使用单独的预览信任根。安装时必须独立核实启动包来源，安装包中的公开根元数据固定客户端信任。GitHub Releases 列表只提供版本线索。客户端下载受限大小的签名元数据，使用项目的 TUF 验证器核对 Ed25519 签名、到期时间、父子摘要、平台和版本号，下载后再核对长度、SHA-256、内容清单及运行兼容性。只允许同一存储身份下的 M0 工作进程和静态资源，更新不能改写本机启动器、验证器、数据库工具或信任根。保护私有数据目录及其控制文件。离线发布私钥必须放在仓库和分发目录之外，禁止上传。预览签名不代表正式制品签名或正式验收。

已发布 migration 文件和 checksum 不可变。Server/Desktop 普通启动只做兼容核对，不会静默迁移既有稳定数据库。Schema 变更、备份、实际隔离恢复、Candidate 验证、激活与 Write Lease 属于升级控制面。

数据库、附件、数据产物、配置、generation manifest、密钥材料与 AI 状态组成一个恢复集合。目标首次写入前可以原子恢复已验证 source generation；首次写入后禁止自动降级，只能前向修复或执行带操作者数据损失确认的显式恢复。

禁止通过清空生产数据、手改 migration SQL、更换 Master Key 或删除附件 volume 绕过升级失败。

## 网络与部署

- PostgreSQL 和内部服务端口保持私有。
- 应用默认只发布到 loopback，在可信反向代理或文档规定的 Cloudflare Tunnel 终止 TLS。
- 不把 Docker socket 挂入 `muriarc-server`，也不让长期应用进程承担升级/备份权限。
- 生产环境启用 Secure Cookie 和精确 trusted origin。
- Cloudflare 公网 Profile 默认关闭外部 REST/MCP；启用时必须同时限定 host 和 Cloudflare service token。

详见 [Server 部署](DEPLOYMENT_cn.md)和 [Cloudflare 公网 Profile](CLOUDFLARE_PUBLIC_PROFILE_cn.md)。

## 安全报告

禁止在公开 issue 中提交真实动物数据、凭据、含身份信息的日志、数据库/附件归档或更新签名材料。应使用维护者私有渠道，提供受影响版本和合成复现步骤，并在共享诊断前轮换任何可能暴露的秘密。
