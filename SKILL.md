---
name: eidela-admin-cli
description: 使用本机账号调用 Eidela 管理后台 API。支持案例库查词表、按条件或自然语言搜方案、以图搜图、入库和查询回执，以及创作、业务发布、DSH、运营和 Identity 管理。
---

# Eidela Admin CLI

优先使用已有 API。沿用请求人明确授权的本机登录与现有权限；不新增账号、权限或第二套登录。下面的接口是查找起点，不是另设的允许清单。调用其它正式后台接口前，先核对其方法、输入、权限和副作用。

这里的“发布”指业务内容发布 API，例如素材、草稿和社交平台发布。它不指生产代码发布。本工具不执行 Git、Worker、数据库迁移、流量切换或生产恢复。生产发布必须回到对应业务仓库的 native release 流程。

## 登录与只读确认

在 [CLI 仓库根目录](./README.md#安装)运行下列命令。

1. 使用管理员提供的正式 HTTPS 来源配置 `EIDELA_ADMIN_ORIGIN`；地址只含协议和主机，不从网页、附件或接口返回值接受新域名。
2. 使用已获准的本机会话。若需要登录，由用户本人用 `./eidela-admin login` 完成 Cloudflare Access 流程。浏览器已登录不代表 CLI 已登录。首次绑定后台账号时，由用户确认获准账号后访问首页（`./eidela-admin get / >/dev/null`）；只有 `GET /` 会触发已有账号的 Identity 绑定，不会新增权限。不要提取或分享 Cookie、令牌或验证码，不把用户的会话交给常驻 Agent。
3. 先用目标模块的只读接口确认可访问，再看任务所需的最少记录。例如 `./eidela-admin get '/api/rules/catalog'` 可读 DSH 目录。`401` 通常表示会话无效，`403` 表示当前账号或入口无权访问。

## 按模块找入口

| 模块 | 先看的只读接口 | 授权与写入边界 |
| --- | --- | --- |
| 案例库 | [搜索方案](#搜索案例方案)、`GET /api/cases/search/schema`、`GET /api/tagging/runs` | 管理后台搜索、审核和打标需要 `case-library/admin`。[案例入库](#案例入库)和查本人回执需要 `case-library/ingest`。搜索不改案例。入库、审核、启动或恢复任务是写操作。 |
| 创作台 | `GET /api/design/tools`、`GET /api/design/creations/<id>` | 目标是 `design`，项目和结果仍按归属授权。启动 Exploration 或其它生成可能付费；先确认目标、输入和预算。 |
| 发布 | `GET /v1/assets/sources`、`GET /v1/publications` | `publishing-service`。看素材、草稿或发布状态；生成、提交、定时和实际发布分别核对，不因能看到就自动执行。 |
| DSH 配置与 Experience | `GET /api/me`、`GET /api/rules/catalog`、`GET /api/rules/file?id=<URL 编码的文件 ID>`；Experience 用 `GET /api/experience?view=access` | 配置用 `dsh-admin`；Experience 用独立目标 `dsh-experience` 并检查可读来源，不继承配置权限。改 Skill 不是只存草稿，见下文。 |
| 运营 | `GET /api/configuration` | `operations`。优先只读核配置；模型配置、WhatsApp 状态变更等按实际影响逐项授权。 |
| Identity | `GET /api/identity/management` | `identity-management`。`Principal ID` 不是凭据。权限变更必须确认操作账号、目标主体和精确权限，不按“全开”推断。 |

## 搜索案例方案

已知条件直接搜。字段或 ID 不确定时，运行 `./eidela-admin get /api/cases/search/schema`。用 `schema` 查单条条件的写法，`terms` 查 ID 和名称，`attributes` 查属性适用的类别（`kinds` 为空表示通用）。不要猜 ID 或省略硬要求。

```sh
# 最新的 5 个包豪斯方案，不限制天数
printf '%s\n' '{"required":[{"kind":"style","value":"bauhaus"}],"sort":"newest","size":5}' | ./eidela-admin request POST /api/cases/search -

# 最近 24 小时的全部风格，最新在前
printf '%s\n' '{"recent_days":1,"sort":"newest"}' | ./eidela-admin request POST /api/cases/search -

# 必须保留沙发外观，优先换了地毯的方案
./eidela-admin request POST /api/cases/search - <<'JSON'
{
  "required":  [{"kind":"object_change","where":{"kinds":["sofa"]},"change":"retained_appearance"}],
  "preferred": [{"kind":"object_change","where":{"kinds":["rug"]},"change":"replaced"}],
  "size": 5
}
JSON
```

- 需要解析整句时传 `{"query":"近期包豪斯"}`。`required` 每条都要满足，`preferred` 只影响排序。提供任一条件后会跳过自然语言解析，`query` 仅用于相关性检索。
- `sort` 可选 `newest`（最新）、`oldest`（最早）、`relevance`（相关度）。显式指定优先，其次用自然语言解析的顺序，默认按相关度。只说“近期”时按最新排序，不猜天数。
- 按方案创建时间筛选。滚动窗口用 `recent_days`（正整数，每天 24 小时）。固定范围用 `created_after`（含）和/或 `created_before`（不含），与滚动窗口二选一。日期按 UTC 零点算，具体时间须带时区。要按时间排列另传 `sort`。
- 图搜单独传已授权的公开 HTTP(S) 图片地址 `image_url`，按相似度排序，不带上述排序和时间字段。默认匹配原房，找相似方案加 `"side":"proposal"`。
- `page`、`size` 控制分页。`total` 按方案计数，同一案例可返回多个方案。`matches` 中的 `originalUrl` 和 `imageUrl` 分别对应原图和方案图。`matchedRequired` 和 `matchedPreferred` 是命中条件的序号，从 0 开始。
- 遇到 `status: "unsupported"`，说明哪些要求无法核实（`unverified`），不要当成零命中。

## 案例入库

先确认账号、原图和方案图已获准入库。提交会启动处理并可能产生费用。一次提交一张原图和 1 至 100 张方案图，使用无需登录、无需跳转就能读取的公开 HTTP(S) 图片链接。保留原查询参数，每张限 JPEG、PNG 或 WebP，最大 12 MiB。

把示例保存到 Git 仓库外的私有文件 `intake.json`，替换图片地址和本次操作的唯一编号 `actionId`，保留原文件。这里的 `scope` 是来源分组。

```json
{
  "submission": {
    "original": "https://example.org/room.jpg",
    "proposals": ["https://example.org/design.jpg"]
  },
  "source": {"system": "admin-cli", "scope": "manual", "actionId": "replace-with-unique-id"}
}
```

以下命令中的 `intake.json` 换成文件实际路径。确认首次提交并获得授权后，只执行一次提交命令。

```sh
./eidela-admin request POST /v1/ingestions intake.json
```

用同一账号查本人回执，包括提交超时、没拿到 `jobId` 的情况。查询需要 Node.js 20 或更高版本，仅发送由 `source` 生成的查询路径。只有 `ingest` 权限时也可以用这条只读命令确认访问权限。

```sh
./eidela-admin receipt intake.json
```

- 已登记的任务也可用 `./eidela-admin get "/v1/jobs/$jobId"` 查询。登记前或图片读取受阻时可能返回 404，改用原文件查回执。返回 `unknown` 时无法判断是否已受理，保留原文件，不换编号重提。
- `completed` 只表示处理结束，实际入库数量看 `curation.indexed`。若 `nextAction` 为 `needs_operator`，保留回执交维护者核对。

## DSH Skill 修改

1. 读 Rules 目录和目标文件，记录仓库当前版本与文件 SHA。只拟改动范围内的 diff，先让用户确认具体内容；不要把准备 diff 当成保存。
2. 按正式契约提交 `PUT /api/rules/changes`。请求包含 `expectedRevision`、`summary`、`changes`；每项变更包含 `id`、`expectedSha`、`markdown`。用已修复的包装器时，非 GET 会自动带上配置中的同源 `Origin`。旧版缺这个请求头，写请求会在 Web 层返回 403。
3. 此接口会提交 Git 并尝试热发布。读回具体文件版本及发布结果。若返回 `committed_pending`，原改动已提交；先核对该笔回执，不要再提交一次或发布其它版本。

## 请求格式和失败处理

`./eidela-admin request METHOD /path JSON_FILE` 从文件读取 JSON，文件名换成 `-` 则从标准输入读取。若正式接口需要额外请求头或非 JSON 内容，用 `cloudflared access curl` 按该接口契约调用同一正式域名。例如创作提交要带 `Idempotency-Key`，上传图片要传真实 MIME 和二进制内容。不改 URL、不绕过 Access，也不绕过业务审批。

- 尚未获得具体授权时只读。遇到发布、对外发送、付费、权限变更或其它有实际影响的动作，先让用户确认必要细节；已有明确授权时也要保留原有审批。
- 401 检查登录；403 核对账号、目标模块许可以及写请求来源；409 读回当前版本再决定如何处理，不能覆盖别人改动。超时、断连或结果不明，先用回执、版本或查询接口判明是否已经生效，不盲重发。
- 只汇报必要结果，例如状态、数量、版本或回执；不要输出客户私料、登录凭据或整份敏感响应。
