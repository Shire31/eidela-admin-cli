# Eidela Admin CLI

在终端用自己的账号调用已有的 Eidela 管理后台 API。CLI 沿用 Cloudflare Access 登录和原有审批，管理后台按账号和模块判断权限。

给本地 Agent 使用时，先读 [SKILL.md](./SKILL.md)。里面有各模块入口、身份检查和写入注意事项。

本工具只调用管理后台 API。它不负责 Git checkout、Worker 部署、数据库迁移、生产流量切换或发布恢复。生产发布必须使用对应业务仓库的正式流程。

## 安装

安装 [Cloudflare 官方 cloudflared](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflared/download/)，并确保命令在 `PATH` 中。

```sh
git clone https://github.com/Shire31/eidela-admin-cli.git
cd eidela-admin-cli

# 示例占位地址。请换成你的管理员提供的官方 HTTPS 后台域名。
export EIDELA_ADMIN_ORIGIN='https://admin.example.com'
./eidela-admin login
# 首次使用已获准的账号时，从后台首页完成 Identity 绑定；首页返回 HTML。
./eidela-admin get / >/dev/null
```

`login` 是 Cloudflare Access 登录。网页登录不等于 CLI 已登录；按提示使用本人获准的账号。首次 Identity 绑定只发生在后台首页的 `GET /`，不会给账号增加权限。

## 搜索案例方案

```sh
printf '%s\n' '{"query":"沙发别换，最好换地毯","size":5}' | ./eidela-admin request POST /api/cases/search -
```

要直接指定条件，用 `./eidela-admin get /api/cases/search/schema` 查当前词表和条件格式。[搜索语法与例子](./SKILL.md#搜索案例方案) 包括按方案创建时间排序、限定日期范围、筛选风格和以图搜图。

## 案例入库

用具备 `ingest` 权限的账号，按[入库示例](./SKILL.md#案例入库)准备私有文件。获准后提交一次，之后用同一账号和原文件查询，包括提交超时的情况。

```sh
./eidela-admin request POST /v1/ingestions intake.json
./eidela-admin receipt intake.json
```

仅 `receipt` 命令需要 Node.js 20 或更高版本，无需安装 npm 依赖。随 CLI 分发的 `case-receipts.mjs` 取自 `eidela-case-library` 的 `@eidela/case-receipts` 1.0.0（`b9318af2`）。更新时从该仓库 `npm pack ./receipts` 生成的包中原样提取 `package/index.js`。

## 请求接口

```sh
# 示例：读取创作台的工具列表。请换成实际要用的模块及其只读接口。
./eidela-admin get '/api/design/tools'
./eidela-admin request GET '/api/design/tools'
```

首页能打开不代表每个模块都有权限。`401` 通常表示会话无效，`403` 表示当前账号或入口无权访问。不要分享登录态、凭据或会话输出。多个账号并用时，先确认 CLI 使用的是获准账号，不要从网页登录头像推断。

用 `request METHOD /path JSON_FILE` 发送文件，或用 `-` 从标准输入读 JSON。非 GET 请求会带上配置中的同源 `Origin`，满足后台的来源检查。写操作可能改变线上数据或产生费用，请先确认契约与授权。遇到 `403` 请核对后台地址、当前账号和模块权限。需要其他选项时，可以直接使用官方 `cloudflared access curl`。

本仓库不包含任何后台数据、授权配置或凭据。测试使用本地桩，不访问实际后台：`sh test.sh`。
