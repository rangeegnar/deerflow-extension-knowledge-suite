# 知识中心套件 / DeerFlow Knowledge Suite

一个 Python 包、一条插件配置、一个安装入口。套件内有四层：WeKnora 管理适配、PostgreSQL 状态与权限/API、知识中心页面、聊天检索。安装不依赖原来的四个扩展；WeKnora 本身仍是独立服务。继承原有 WeKnora v0.8.3 接口，不迁移库或文档，不重新生成库、文件或检索范围 ID。

Independent extension for [DeerFlow](https://github.com/bytedance/deer-flow) and [WeKnora](https://github.com/Tencent/WeKnora): a knowledge-center UI, model management, and scoped chat retrieval.

## 一键安装

本仓库是 DeerFlow 扩展，不包含 DeerFlow 或 WeKnora 服务。已验证 Python 3.12、DeerFlow harness 2.3.0-dev / 扩展 API 0.2.13、WeKnora v0.8.3 兼容接口和 PostgreSQL 16。其他宿主/服务版本未逐一验收。

- 已有知识平台：继续使用原 PostgreSQL 状态和 WeKnora 连接，不需要复制数据。
- 全新知识平台：按 [PostgreSQL / WeKnora 初始化](docs/postgresql.md) 配置空库和只读连接。

准备好目标 DeerFlow checkout 的 `config.yaml` 和 `uv`，在安装终端与 Gateway 运行环境配置同一个 `KNOWLEDGE_PLATFORM_DATABASE_URL`。克隆本扩展后，**在本扩展仓库根目录**运行：

```bash
DEER_FLOW_PROJECT_ROOT=/absolute/path/to/your/deer-flow bash ./install.sh
```

如果把本扩展整个放进目标 checkout 的 `examples/`，也可以在目标根目录执行 `bash examples/deerflow-extension-knowledge-suite/install.sh`。

脚本调用官方扩展管理器保存源码快照、更新目标锁文件和配置，并启用 `knowledge-suite`。默认不会启动服务、初始化数据库、部署 WeKnora、停用旧插件或修改聊天工具。首次安装可加 `--init-db` [建表并登记只读连接](docs/postgresql.md#2-初始化-schema-和登记连接)；已安装的实例用 `--init-db-only`，不需要重装。配置 `WEKNORA_TENANT_ID` 与 `WEKNORA_BASE_URL` 后，初始化会登记空策略中的连接，不覆盖已有记录。可选 `--runtime-role deerflow` 会在初始化时给指定运行账号授予所需的最小表权限；不传则不授权。目标仍启用任一个旧知识扩展时，脚本停止并列出冲突。目标配置路径仍遵循 `DEER_FLOW_CONFIG_PATH`。

## 兼容切换与配置

1. 备份目标 `config.yaml`，记录旧 `weknora` 的 `config`，再停用原 `knowledge-center`、`knowledge-platform`、`knowledge-management`、`weknora`（若存在）。不要同时启用新旧插件。
2. 执行安装脚本。对照 [config.example.yaml](config.example.yaml) **合并**配置，不要覆盖整个配置文件。将旧 `weknora.config` 的**内容**原样移入新条目的 `config.retrieval`，包括已配置的检索数量、旧 `spaces` 模式或已有重排设置。新条目不写 `retrieval` 时默认使用 PostgreSQL 平台目录；不要把旧 `spaces` 和 `use_platform_catalog: true` 混用。
3. 原先有管理授权且需要上传、模型管理或变更检索设置时，显式设置 `management_enabled: true`。这不替代宿主管理员身份、原有两个插件权限命名空间、数据库里的管理开关或管理凭据。未开启时知识中心不显示这些管理入口，相关 API 不执行上游管理调用；原平台策略 API 仍受原来的平台权限约束。
4. 原聊天配置继续使用 `knowledge_search`、`provider: weknora` 和 `knowledge_base.scope_selection_enabled`。首次配置且没有这些项时，合并示例中的 `knowledge_base` 与 `tools` 项（不要重复定义同名工具）。配置后由操作者在自己的目标实例上重启 Gateway。
5. 在 **扩展 → 知识中心** 验证库、文档分块和图谱；在聊天的 **知识库范围** 分别试一次全部允许库、指定库/文件以及关闭。租户重排仍使用原生策略；仅配置模型不代表实际生效，应检查受控查询的原生 rerank 响应与结果顺序。

对外继续使用 `knowledge-center`、`knowledge-center.v1`、`library`、`/api/extensions/knowledge-platform` 和原有权限命名空间；无需搬迁 PostgreSQL 状态或重建已保存的库/文件范围。

### 更新和恢复

安装的是快照。更新本地源码后，使用
`make extension-upgrade SOURCE=/absolute/path/to/deerflow-extension-knowledge-suite` 更新，
不会重写扩展配置。需要回退时，先 `make extension-disable NAME=knowledge-suite`，
再按备份恢复其他设置并启用原本启用的旧条目，最后重启**目标** Gateway。
包安装、停用和回退均不会删除知识库数据。

正常卸载（`make extension-remove NAME=knowledge-suite`）也保留 PostgreSQL 连接策略。
如果重装 WeKnora 后空间 ID 或地址变了，先更新目标 DeerFlow 的 `.env`，再用
[`--init-db --replace-connection` 重装套件](docs/postgresql.md#重装时刷新单连接)。
已安装只想改连接时改用 `--init-db-only --replace-connection`。两种操作都不删表。
这个流程管理一条共享的 WeKnora 连接；多个管理员和多个知识库可以使用同一个空间。

## 验证

- `uv run --project backend --no-sync python scripts/check_extension.py /absolute/path/to/deerflow-extension-knowledge-suite` 校验项目、wheel 和已打包的 UI。
- 在已安装兼容 DeerFlow 宿主及本套件和开发依赖的 Python 环境运行 `pytest -q`。涉及重置 schema 的用例没有显式隔离配置时会跳过。
- 完整 PostgreSQL 集成测试：在本仓库运行 `uv build --wheel`，并准备 `postgres:16` 和兼容的本地 DeerFlow 测试镜像（需包含 `uv`、`pytest` 及 `/app/backend/.venv/bin/python`）。指定 `KNOWLEDGE_SUITE_TEST_IMAGE=your-test-image` 后，通过 `bash tests/run-isolated.sh /absolute/path/to/the.whl` 创建临时内部网络和独立数据库；该脚本不发布端口，也不接触现有实例。
- 浏览器模块测试：`node --test tests/browser/*.test.mjs`。

## 许可

[MIT](LICENSE)。本套件继承了 DeerFlow 扩展代码及其版权声明。WeKnora 是外部上游服务。
