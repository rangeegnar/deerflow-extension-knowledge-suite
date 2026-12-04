# PostgreSQL 与 WeKnora：从空库开始

本扩展复用已存在的 WeKnora 服务，不会部署 WeKnora，也不会自动创建 PostgreSQL schema。**已有知识平台数据库直接沿用，不要运行下面的空库初始化步骤。**

## 1. 配置环境变量

把 [env.example](../env.example) 中的四个变量加入**目标 DeerFlow checkout 的私有 .env 或 Gateway 运行环境**，并替换占位值。不要在本扩展源码目录新建 .env 文件：官方扩展管理器会拒绝包含此类文件的安装源。实际 .env 不提交到 Git。

| 变量 | 用途 |
| --- | --- |
| `WEKNORA_BASE_URL` | Gateway 能连接到的 WeKnora 根地址。示例是 Docker 服务别名；不要加 `/api/v1`，也不要用指向错误容器的 `localhost`。 |
| `KNOWLEDGE_PLATFORM_DATABASE_URL` | 知识平台使用的 PostgreSQL 连接串。示例引用部署已有的 `DATABASE_URL`；未定义时，或需要单独数据库时，显式设为你的目标 DSN。 |
| `WEKNORA_USER_KEY` | WeKnora 读取凭据，用于浏览知识库、文档和聊天检索；请在上游按最小权限配置。 |
| `WEKNORA_ADMIN_KEY` | 仅启用管理时需要，用于模型、上传和检索设置等管理操作；请使用和读取 Key 不同的凭据。 |

启动前把需要的变量注入安装终端和 Gateway 运行环境。仅用不同变量名保存同一个上游 Key，不会让它变成两套权限。

## 2. 初始化 schema 和登记连接

在**扩展仓库**根目录，用具备建 schema 权限的连接运行：

```bash
psql "$KNOWLEDGE_PLATFORM_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -f deerflow_extension_knowledge_suite/platform/migrations/001_initial.sql

psql "$KNOWLEDGE_PLATFORM_DATABASE_URL" -X -v ON_ERROR_STOP=1 \
  -v tenant_id=123 -v base_url="$WEKNORA_BASE_URL" -v management_enabled=false \
  -f docs/seed-weknora-connection.sql
```

把 `123` 改成你的 WeKnora 租户数字 ID。登记时只保存服务地址和凭据**变量名**，不保存 Key 的值。成功时应看到 `UPDATE 1`；`UPDATE 0` 表示配置非空、租户 ID 无效或服务地址不合要求。脚本不会覆盖已有连接。Gateway 运行角色需要该 schema 的访问权限及 `knowledge_platform.state` 的读写权限，不一定需要 DDL 权限。

**如需从一开始就启用管理**，首次登记时将 `management_enabled=false` 改为 `true`，同时在 DeerFlow 的插件配置里设 `config.management_enabled: true`。管理操作仍要求 DeerFlow 管理员和插件权限。若已登记后才需要调整，先备份，再由管理员修改连接策略；重复执行初始化不会覆盖它。

## 3. 验证

安装并启动目标 DeerFlow Gateway 后，登录 **扩展 → 知识中心**。先检查库列表，再用聊天中的 **知识库范围** 选择一个库或文件。无法读到库时，检查租户 ID、Gateway 到 WeKnora 的网络、读取 Key 权限及 PostgreSQL 连接。反馈问题时不要附上账号密钥。
