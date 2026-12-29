# Eidela Admin CLI

在终端用自己的账号调用已有的 Eidela 后台 API。这个薄封装依赖 Cloudflare Access，不是另一套后台，不发放权限，也不会绕过审批。后台仍按账号和模块决定是否允许操作。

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

要直接指定条件，用 `./eidela-admin get /api/cases/search/schema` 查当前词表和条件格式。[搜索语法与例子](./SKILL.md#搜索案例方案) 包括必选条件、排序偏好和图搜。

## 请求接口

```sh
# 示例：读取创作台的工具列表。请换成实际要用的模块及其只读接口。
./eidela-admin get '/api/design/tools'
./eidela-admin request GET '/api/design/tools'
```

首页能打开不代表每个模块都有权限。`GET /api/session` 属于案例库管理，需要 `case-library-admin`；返回 403 不代表 CLI 没登录。不要分享登录态、凭据或会话输出。多个账号并用时，先确认 CLI 使用的是获准账号，不要从网页登录头像推断。

用 `request METHOD /path JSON_FILE` 发送文件，或用 `-` 从标准输入读 JSON。非 GET 请求会带上配置中的同源 `Origin`，满足后台的来源检查。写操作可能改变线上数据或产生费用，请先确认契约与授权。遇到 `403` 请核对后台地址、当前账号和模块权限。需要其他选项时，可以直接使用官方 `cloudflared access curl`。

本仓库不包含任何后台数据、授权配置或凭据。测试使用本地桩，不访问实际后台：`sh test.sh`。
