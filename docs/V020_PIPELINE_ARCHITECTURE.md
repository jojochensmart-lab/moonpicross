# v0.2.0 发布流水线架构

| Job | 运行条件 | 验收与产物 |
| --- | --- | --- |
| Windows 核心 | 独立运行 | Native 构建与测试、JS、Wasm GC、三个示例。原包和规范包分别通过解包消费测试后，上传 `windows-v020-core`。 |
| Linux 核心 | 独立运行 | 格式和类型检查、JS、Wasm GC、Python Oracle、生成器回归、三个示例。原包和规范包分别通过解包消费测试后，上传 `linux-v020-core`。 |
| Studio | Windows 与 Linux 独立执行，矩阵禁用 fail-fast | 构建 Studio，实际连接 Edge 或 Ubuntu Runner 自带的 Chrome，检查磁盘导入、下载、回读、刷新和大棋盘。成功后分别上传 `v020-studio-windows` 和 `v020-studio`。 |
| 中央对账 | 手动触发整套工作流，依赖两个核心 Job | 官方下载步骤按名称下载当次运行的两个核心 Artifact。校验各自 ZIP、清单、哈希和工具链，再与本地冻结 ZIP 比较。上传 `v020-manifests`。 |

普通 push 和 PR 运行核心和 Studio。正式验收使用一次 `workflow_dispatch`，因此四部分都在同一个 run。Studio 失败会使 run 失败，两个核心的上传和中央对账仍可独立完成。核心测试、打包、上传或实际下载失败都会令验收失败。对账过程失败时保留已生成的诊断报告，退出码仍保持失败。

每个核心 Artifact 包含 MoonBit 原包、规范源码 ZIP、`manifest.json` 和 `SHA256SUMS`。清单记录提交、环境、MoonBit 版本、受版本控制的打包输入和测试摘要。Studio Artifact 只打包经过验证的构建产物，另附清单和哈希。中央 Artifact 包含审计 JSON、清单、哈希和通过验证的真实本地参考 ZIP。已配置 14 天保留。共享工具安装解析当前 MoonBit 版本。中央校验要求两端实际版本一致。

中央脚本核验 CRC、成员路径、原始 SHA256、压缩表示摘要和元数据。规范源码包按既有明确文件后缀范围统一 CRLF，按路径排序，固定时间和权限，并使用 ZIP_STORED。原始包和原始成员哈希均保留。缺失成员、未解释的内容变化和三份规范 ZIP 字节不一致都会失败。

## 授权后复验

在下一轮明确授权后，将最终提交推送到指定候选分支。用 `python scripts/reconcile-release.py encode-reference <本地冻结的规范源码 ZIP>` 离线生成 dispatch JSON。输入是 LZMA 压缩后的真实 ZIP 字节和 ZIP 原始 SHA256。本次参考编码为 46,104 字符。将该 JSON 作为标准输入传给 `gh workflow run ci.yml --ref <候选分支> --json`。核对 run 的 head SHA，等待 Windows、Linux、Studio 以及中央对账结束，再下载独立 Artifact 和日志。
