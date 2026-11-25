# v0.2.0 发布流水线根因审计

范围从已推送 1a6b854 到本地 ac5896e。cb894be 改解包浏览器就绪和启动诊断，eba9bb4 把同一矩阵 Job 内的核心上传提前，ac5896e 保留启动 ENOENT。后两类修改从未在 Runner 上执行。

| 问题 | 证据与因果 |
|---|---|
| 早期为何没有实物 | 运行 45604621651、45611887770 的 ci.yml 只执行 moon package 与 package_smoke 并打印清单、整体 SHA。没有上传步骤，结束后临时文件无法获取。两次 artifacts.json 为 0。 |
| 核心为何被 Studio 阻塞 | 1a6b854 的 ci.yml 中 Prepare release evidence 合并生成、核心规范包消费和解包 Studio 文件测试，Upload verified release evidence 排在其后，默认只在成功时执行。45627486844 两个 Job 的核心原包和规范包自检成功，但准备步骤在浏览器测试退出 1，上传步骤记录 skipped。 |
| 两平台浏览器为何不同 | Windows 源目录探针通过，解包探针在 test-studio-files.mjs 首次 chooseFile 的 Runtime.evaluate 堆栈报 Uncaught，之后 Python TemporaryDirectory 清理报 WinError 145。测试在目标发现后立刻访问控件且把 Chromium 配置放进同步删除范围，这是可核实的设计缺口。旧日志没有 JS 异常详情，不能确认那次具体表达式的内部异常。Linux 在读取 DevToolsActivePort 前超时，对应启动或端口初始化阶段。旧 spawn 丢弃 stderr，无法从历史日志断言沙箱或其他具体原因。 |
| 本地验证为何不能证明上传 | r18-final/workflow-gates.log 只核对 YAML 顺序及本地产物，故障注入保留核心哈希。它未执行 upload-artifact 服务，也没有 artifact ID 或下载回执。 |
| ZIP SHA 为何不同 | 45627486844 两个 Moon 原包摘要不同，但同一 Moon 0.1.20261119 输出的规范源码 ZIP 都为 fd772aab9efb4d6d861f5e52ee4d9775dd86ff8d0b6fc516ccb6d1643bf64178。日志能证明归一化输出摘要相同，不能证明历史原包差异只来自换行。可拿到的本地 LF/CRLF 控制实验仅改变行尾即可改变成员和容器哈希。历史两端原包、中央目录和压缩流缺失，精确归因待下载实物。 |
| 逐成员哈希为何没保住 | 旧 package_smoke 只输出整包 SHA。1a6b854 的 release-evidence.py 能生成成员哈希，但 manifest 留在准备步骤的临时工作区。与 Studio 检查共同失败的门槛使 manifest 同样没有上传。 |
| 为何没有一次运行闭环 | 已验收的矩阵只有各端自检，未定义官方下载步骤或依赖两端的审定 Job。1a6b854 增加上传条件但未拆 Job。ac5896e 仅本地分支，且仍共享矩阵 Job，无中央下载。 |

复核材料位于 _build/v020-final-ci-45611887770 和 _build/v020-package-ci-45627486844 的完整 Windows/Linux 日志、run.json 和 artifacts.json。 [失败运行](https://github.com/jojochensmart-lab/moonpicross/actions/runs/45627486844)
