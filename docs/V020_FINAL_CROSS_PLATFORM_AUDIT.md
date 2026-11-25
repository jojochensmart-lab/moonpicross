# v0.2.0 跨平台发布包验收

本轮在隔离分支 `codex/v020-package-probe-repair` 上审查 `1a6b854..ac5896e` 并重构 `.github/workflows/ci.yml`。新增共享工具链配置和中央对账脚本，调整 Studio 测试与清单来源，并将验收文档排除在发布包外。重构未修改核心算法和公开接口。

| 验收 | 本地证据 | GitHub Runner 状态 |
| --- | --- | --- |
| 核心测试 | 格式和类型检查通过，JS 18/18，Wasm GC 18/18，三个示例通过。Python Oracle 对照 15,745 组。生成器固定种子回归共通过并验证 1,449/1,500，原 20×20 组为 84/100，新 20×20 组为 168/200。Windows 本地重新读取原包和规范包并完成独立消费。 | 本轮新流程未运行。Native Windows 结果待该提交的 Runner 验证。 |
| Studio | Windows Edge 和 Windows Chrome 都验证真实磁盘导入、下载、重新导入、非法输入、15×15、20×20 和刷新。保留探针日志。 | Windows 和 Linux 均待复验。Windows Chrome 结果仅适用于 Windows。 |
| 上传与下载 | 本地用两组产物目录调用中央校验，没有调用 Artifact 服务。 | 等待两组核心产物和两组 Studio 产物的真实上传，以及中央 Job 的实际下载。 |
| 逐文件对账 | Windows 真实原包、受控的模拟 Linux 归档、实际本地冻结 ZIP 均为 44 个成员。模拟归档改变成员顺序、时间、压缩与行尾。三份规范 ZIP 的 SHA256 均为 `16d8ecefde0166d12701a6d5d69223f6600d94e48d656cd6b8245e8c02aed721`。 | 两个新 Runner 的实物对账待验证。 |
| 失败路径 | 缺少产物、参考 SHA256 错误、成员内容实质变更均退出 1。内容变化报告定位到 README.md。无效参考 ZIP 未进入输出。 | 待核对上传服务和下载失败时的运行记录。 |

本地 MoonBit 检查曾重写已跟踪的格式和接口快照。验收后恢复了检查引起的工作树变化，发布流水线提交保留原核心源码和接口。保留证据于隔离 worktree 的 `_build/r19` 与 `_build/r19-final`。中央正例为 `_build/r19-final/pass/audit.json`，三个失败用例为同级的 `missing-case`、`bad-reference` 和 `content-drift`。冻结参考位于项目实际的 `_build/v020-r16/final-local/local-v020-source.zip`。

历史未上传的 Runner 原包无法追溯到具体成员或 ZIP 字段。受控实验只验证脚本能辨识差异，真实差异以新运行下载的 ZIP 为准。历史日志和关联原因见 [根因报告](V020_CI_ROOT_CAUSE_REPORT.md)。作业依赖和授权后复验入口见 [流水线架构](V020_PIPELINE_ARCHITECTURE.md)。

**验收结论 B。** 本地链路与失败判定通过。等待授权推送最终提交并执行一次完整 GitHub Actions 手动验收，再依据真实 Runner 下载物审定正式发布条件。
