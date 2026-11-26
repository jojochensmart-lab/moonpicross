# MoonPicross Studio v1.0.0 候选交付说明

- **Studio**　解压 `MoonPicross-Studio-v1.0.0.zip`，用 Edge 或 Chrome 打开其中的 `studio/index.html`。建议保留原目录和浏览器配置，换目录或浏览器前从 Settings 导出备份。无需服务器、账号或外部资源。
- **MoonBit 核心**　解压 `jojochensmart-lab-moonpicross-1.0.0.zip` 至本地 `library` 目录，按 [README](../README.md) 的 `moon.work` 和依赖版本配置，在独立模块中导入 `jojochensmart-lab/moonpicross/core`。
- **冻结范围**　保留游戏、创作、图片转数织、40 道题、36 关、12 项成就、MP1/MP2 分享、PNG 题卡、二维码和 UTC 每日挑战。保留解题、输入校验、资源预算和生成算法。两个 ZIP 均为本地候选产物。

| 验收项 | 结果 |
| --- | --- |
| Windows JS、Wasm GC | 类型检查通过，测试各 18/18。三个示例、40 道内置题、40 条固定日题、15,745 组 Python Oracle 对照通过。 |
| Windows Edge、Chrome | Chromium 断网模式验证游戏、图片与二维码文件往返、分享、UTC 日期、断网启动和浏览器关闭后恢复。 |
| 存档 | 验证 v1、v2 启动迁移，v3 文件导入和 v4 恢复。损坏数据保留或使用有效恢复副本，另一标签页先写入的数据保留。 |
| 独立核心消费 | 从核心 ZIP 解包，独立模块成功运行 JS、Wasm GC 的 JSON、求解、唯一性、种子生成和 Budget 检查。 |
| Windows Native | 本机缺少 MSVC C++ 工具链和 Windows SDK，编译计划未生成。 |
| Linux、移动真机 | Linux 未运行，WSL Ubuntu 虚拟磁盘缺失，Docker Linux 引擎不可用。触控和横竖屏用 Chromium 模拟验证。Android Chrome、iOS Safari 与相机扫码尚未实测。 |
