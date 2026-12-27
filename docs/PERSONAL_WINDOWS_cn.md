# MuriArc 个人版 · Windows 桌面和本机浏览器

> [English](PERSONAL_WINDOWS.md) | 简体中文

同一个人可以在桌面窗口录入，再到浏览器查看，也可以反过来操作。两边都向同一台电脑上的服务读写同一个数据库和附件目录。切换前请先保存，在另一边刷新。未提交的表单、登录状态和页面选择分别保留，不会实时同步。

**本包是未签名的开发预览，仅用于合成数据。** 请勿录入真实科研数据、个人密钥或暴露到公网。请使用自己信任的 Windows 账号。

## 第一次使用

1. 准备 Windows 10/11 x64、.NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。包内已含本地服务和数据库程序，无需安装 Docker、Python 或数据库服务。建库和日常记录无需联网。
2. 核对 ZIP 的 SHA-256，将整个目录解压至本机固定磁盘上的长期位置。不要从压缩包内直接运行。首次启动后保留原目录和所有文件。
3. 双击 MuriArc.exe。首次启动自动创建空库。看到登录页后，点窗口底部的“查看登录信息”。只在私密终端内查看，回车关闭，不要分享截图。
4. 需要浏览器时，点“在浏览器打开”，或双击包内的“在浏览器打开.cmd”。使用同一账号分别登录。只用 http://127.0.0.23:18723/ ，不要改为 localhost 或局域网地址。只使用浏览器时可在启动后双击“查看登录信息.cmd”。
5. 可在“笼位视图”新建一条合成笼位，在另一边刷新核对。两个窗口同时编辑同一记录时，如果提示版本冲突，请重新加载最新记录再修改。

## 关闭和备份

关闭窗口不会停掉服务，另一个入口仍能使用。先在两个入口保存工作，再点击“停止服务”或双击“停止服务.cmd”并确认。等待服务和数据库退出。再次打开任一入口会启动同一份实例。

默认数据目录为 %LOCALAPPDATA%\MuriArc-Personal-Preview 。停止服务后，私密备份整个数据目录及对应原程序包，保留原路径信息。目录含配置、密钥、数据库、附件和浏览器缓存，不能上传或发给他人。业务导出或快照不能替代完整备份。

本版使用独立的本机 Server 和 PostgreSQL 17。原 Tauri Desktop 的 SQLite、已有 Web 安装和标准演示均保持独立。不会自动接管旧数据，也不要把数据库文件互相覆盖。

## 遇到问题

- 地址打不开时，从程序包启动。服务只在本机 127.0.0.23 监听，网页端口为 18723，数据库端口为 55723。不要转发这两个端口。
- 如果 WebView2 缺失，可先使用浏览器入口。若提示端口占用，请检查是否已启动其他实例。不要终止不明进程。
- 如果解压目录含中文，启动器会在数据目录旁新建并校验 MuriArc-Personal-Tools-* 工具缓存，只包含程序文件。如果上级目录也含非英文字符，或遇到错误 17，首次启动前请将程序完整解压到 D:\MuriArc 等英文路径。数据目录的名称须能用 Windows 当前系统代码页表示。
- 如提示安装中断、程序不匹配或目录异常，保留原目录和备份。检查磁盘空间、可写权限以及程序是否被移动或部分替换。不要删除配置、清空数据或强行覆盖升级。

## 自选数据位置

在个人版目录打开 PowerShell，使用下列命令并替换为专用的新目录。每次启动、查看账号和停止时都传入同一个路径。双击入口始终使用默认目录。这个参数不能搬迁已有安装。

~~~powershell
.\MuriArc.exe "--home=D:\MuriArcData"
.\MuriArc.exe --browser "--home=D:\MuriArcData"
.\MuriArc.exe --access "--home=D:\MuriArcData"
.\MuriArc.exe --stop "--home=D:\MuriArcData"
~~~

## 开发构建

在 Windows x64 工作树按环境文档准备 Rust、Node、pnpm 11.5.0、Python 3.12+ 和仓库外的 CARGO_TARGET_DIR。用 Python 执行 scripts/package_personal_windows.py --output D:\Build\MuriArc-Personal --cache D:\Build\Downloads 。输出目录必须不存在。构建器按固定 SHA-256 校验分发依赖，首次需要联网或预先填充缓存。校验文件完整性不能替代发布签名。

开发验证需预装 Playwright Chromium。用 Python 执行 scripts/check_personal_windows.py --archive D:\Build\MuriArc-Personal.zip --output D:\Build\NewCheck 。仅使用本工作树构建的可信包和全新目录。测试先启动压缩包中的原程序，再在独立解压副本中编译允许调试的测试窗口，验证两个入口分别登录、双向写入以及停机重启后的回读。测试保留私密运行目录，不要分享或分发测试副本。
