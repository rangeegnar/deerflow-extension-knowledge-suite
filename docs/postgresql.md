# PostgreSQL 与 WeKnora：从空库开始

本扩展复用已存在的 WeKnora 服务，不会部署 WeKnora，也默认不会自动创建 PostgreSQL schema。**已有知识平台数据库直接沿用，不要运行下面的空库初始化步骤。**

## 1. 配置环境变量

把 [env.example](../env.example) 中的四个变量加入**目标 DeerFlow checkout 的私有 .env 或 Gateway 运行环境**，并替换占位值。不要在本扩展源码目录新建 .env 文件：官方扩展管理器会拒绝包含此类文件的安装源。实际 .env 不提交到 Git。

| 变量 | 用途 |
| --- | --- |
| `WEKNORA_TENANT_ID` | 可选，首次登记用的 WeKnora 空间数字 ID，不是知识库 ID。未设置时，初始化只建表。 |
| `WEKNORA_BASE_URL` | Gateway 能连接到的 WeKnora 根地址。示例是 Docker 服务别名；不要加 `/api/v1`，也不要用指向错误容器的 `localhost`。 |
| `KNOWLEDGE_PLATFORM_DATABASE_URL` | 知识平台使用的 PostgreSQL 连接串。示例引用部署已有的 `DATABASE_URL`；未定义时，或需要单独数据库时，显式设为你的目标 DSN。 |
| `WEKNORA_USER_KEY` | WeKnora 读取凭据，用于浏览知识库、文档和聊天检索；请在上游按最小权限配置。 |
| `WEKNORA_ADMIN_KEY` | 仅启用管理时需要，用于模型、上传和检索设置等管理操作；请使用和读取 Key 不同的凭据。 |

把 `KNOWLEDGE_PLATFORM_DATABASE_URL` 注入安装终端和 Gateway 运行环境。两把 Key 的实际值只需提供给 Gateway，不必传给初始化命令。仅用不同变量名保存同一个上游 Key，不会让它变成两套权限。

## 2. 初始化 schema 和登记连接

### 选择操作

| 场景 | 安装选项 |
| --- | --- |
| 只装插件，不改数据库 | 不加参数 |
| 第一次安装，同时初始化空库 | `--init-db` |
| 插件已安装，只想补建表或登记 | `--init-db-only`，不会重装或同步扩展依赖 |

初始化使用操作者指定的迁移角色，不需要给 Gateway 运行账号建表权限。已经有可用连接的部署不需要重跑初始化。

### 执行初始化

先在安装终端设置 `DEER_FLOW_PROJECT_ROOT` 和 `KNOWLEDGE_PLATFORM_DATABASE_URL`，再在**扩展仓库根目录**执行。以下以已安装的实例为例；首次安装换成 `--init-db`。

- **Docker 内部 PostgreSQL**（不需要对外发布数据库端口）：

  ```bash
  PGDATABASE=deerflow PGUSER=postgres bash ./install.sh --init-db-only \
    --postgres-container deerflow-docker-postgres-1 --runtime-role deerflow
  ```

  容器必须已运行，并且迁移角色能通过容器内 Unix socket 登录。按实际容器、数据库和角色替换示例。若终端未提供 `WEKNORA_TENANT_ID` 或 `WEKNORA_BASE_URL`，脚本会通过 Docker Compose 从目标 DeerFlow 的 `.env`（或 `DEER_FLOW_COMPOSE_ENV_FILE` 指定的文件）读取；终端环境优先。

- **宿主机可直接连接的 PostgreSQL**（需要本地 `psql`）：

  ```bash
  PGHOST=db.example.internal PGDATABASE=deerflow PGUSER=migration_owner \
    WEKNORA_TENANT_ID=123 WEKNORA_BASE_URL=https://weknora.example.internal \
    bash ./install.sh --init-db-only
  ```

  将 `123` 和地址换成实际值。使用 libpq 凭据配置（如 `PGPASSFILE`），不要在命令里写密码；可以另设 `PGPORT`。两种方式的 `PGDATABASE` 都必须与运行时连接串里的数据库名一致，并由操作者确认指向同一个 PostgreSQL 实例。

### 核对登记和授权

- **配置了空间 ID**：脚本会在建表后，尝试往空的初始策略登记一条**只读连接**。看到 `UPDATE 1` 表示登记成功；`UPDATE 0` 时先核对是否已有连接，不要删表重试。重复执行不会覆盖已有数据。
- **没有配置空间 ID**：只建表，不登记连接。Key 的实际值始终留在 Gateway 的环境里，数据库只记录变量名。
- **授权可选**：加 `--runtime-role deerflow` 会在建表的同一事务中授予该角色 schema `knowledge_platform` 的 `USAGE` 和表 `knowledge_platform.state` 的 `SELECT`、`UPDATE`，不授予建表或删表权限。角色必须已存在、与运行连接串里明确指定的用户名相同，且不能是迁移账号。不传该选项时，不改权限；按部署需要单独授权。

### 手动操作或启用管理

也可以用具备迁移权限的账号手动执行以下命令。先明确设置 `PGHOST`、`PGDATABASE`、`PGUSER` 和 libpq 凭据；不要依赖默认数据库。用 Docker 时，在指定容器中运行 `psql`，并将宿主机上的 SQL 文件通过标准输入传给 `-f -`。

```bash
# 已建表时可跳过这条命令。
psql -X -v ON_ERROR_STOP=1 --single-transaction \
  -f deerflow_extension_knowledge_suite/platform/migrations/001_initial.sql

# 仅对尚未登记连接的空策略执行。
psql -X -v ON_ERROR_STOP=1 \
  -v tenant_id="$WEKNORA_TENANT_ID" -v base_url="$WEKNORA_BASE_URL" -v management_enabled=false \
  -f docs/seed-weknora-connection.sql
```

如果首次登记就需要管理功能，可以**手动**把登记命令里的 `management_enabled=false` 改为 `true`，同时配置 DeerFlow 的 `config.management_enabled: true`，并为管理 Key 授予所需的上游权限。已登记为只读的连接应由管理员修改现有策略；重复初始化不会切换权限。

## 3. 验证

安装并启动目标 DeerFlow Gateway 后，登录 **扩展 → 知识中心**。先检查库列表，再用聊天中的 **知识库范围** 选择一个库或文件。无法读到库时，检查租户 ID、Gateway 到 WeKnora 的网络、读取 Key 权限及 PostgreSQL 连接。反馈问题时不要附上账号密钥。
