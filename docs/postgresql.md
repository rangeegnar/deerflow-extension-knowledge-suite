# PostgreSQL 与 WeKnora：从空库开始

本扩展复用已存在的 WeKnora 服务，不会部署 WeKnora，也默认不会自动创建 PostgreSQL schema。**已有知识平台数据库直接沿用，不要运行下面的空库初始化步骤。**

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

### 创建 schema（首次）

如果还没安装插件，可以在安装时加 `--init-db`。它在扩展冲突检查通过后，用操作者指定的 PostgreSQL 连接执行 `001_initial.sql`；重复执行不会覆盖已有策略。需要具备建 schema 和表的权限，**不要把这类权限授予 Gateway 运行账号**。初始化失败则不会继续安装并启用插件；若建表成功、后面的包安装失败，已创建的 schema 会保留，可安全重试。

先按上一节设置目标 checkout 和 Gateway 的 `KNOWLEDGE_PLATFORM_DATABASE_URL`，再在**扩展仓库**根目录任选一种：

- **Docker 内部 PostgreSQL**（无需对外发布端口）：

  ```bash
  PGDATABASE=deerflow PGUSER=postgres bash ./install.sh --init-db \
    --postgres-container deerflow-docker-postgres-1
  ```

  容器必须已运行，且允许通过容器内 Unix socket 以指定角色登录。按实际容器名和迁移角色替换示例。

- **宿主机可直接连接的 PostgreSQL**（需要本地 `psql`）：

  ```bash
  PGHOST=db.example.internal PGDATABASE=deerflow PGUSER=migration_owner \
    bash ./install.sh --init-db
  ```

  使用已有的 libpq 凭据配置（如 `PGPASSFILE`），不把密码填入命令。可以另设 `PGPORT`。两种方式的 `PGDATABASE` 都须与 Gateway 连接串里的数据库名一致；仍需操作者确认指向同一个 PostgreSQL 实例。

如果已安装，或者希望继续把迁移分开执行，也可由 schema 所有者手动执行。以下本机 `psql` 命令要求在终端中事先明确设置 `PGHOST`、`PGDATABASE` 和 `PGUSER`，并配置 libpq 凭据；不要依赖系统默认连接。使用 Docker 时，在指定容器中以相同角色执行 `psql`，并用宿主机文件重定向到 `-f -`。

```bash
psql -X -v ON_ERROR_STOP=1 --single-transaction \
  -f deerflow_extension_knowledge_suite/platform/migrations/001_initial.sql
```

### 登记 WeKnora 连接

`--init-db` 只创建 schema 和初始状态表，不写租户、Key 或授权。继续用同一个迁移连接登记空间：

```bash
psql -X -v ON_ERROR_STOP=1 \
  -v tenant_id=123 -v base_url="$WEKNORA_BASE_URL" -v management_enabled=false \
  -f docs/seed-weknora-connection.sql
```

把 `123` 改成你的 WeKnora 租户数字 ID。登记时只保存服务地址和凭据**变量名**，不保存 Key 的值。成功时应看到 `UPDATE 1`；`UPDATE 0` 表示配置非空、租户 ID 无效或服务地址不合要求。脚本不会覆盖已有连接。Gateway 运行角色需要该 schema 的访问权限及 `knowledge_platform.state` 的读写权限，不一定需要 DDL 权限。

**如需从一开始就启用管理**，首次登记时将 `management_enabled=false` 改为 `true`，同时在 DeerFlow 的插件配置里设 `config.management_enabled: true`。管理操作仍要求 DeerFlow 管理员和插件权限。若已登记后才需要调整，先备份，再由管理员修改连接策略；重复执行初始化不会覆盖它。

## 3. 验证

安装并启动目标 DeerFlow Gateway 后，登录 **扩展 → 知识中心**。先检查库列表，再用聊天中的 **知识库范围** 选择一个库或文件。无法读到库时，检查租户 ID、Gateway 到 WeKnora 的网络、读取 Key 权限及 PostgreSQL 连接。反馈问题时不要附上账号密钥。
