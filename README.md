# Eidela Admin CLI

在终端用自己的账号调用已有的 Eidela 后台 API。这个薄封装依赖 Cloudflare Access，不是另一套后台，不发放权限，也不会绕过审批。后台仍按账号和模块决定是否允许操作。

给本地 Agent 使用时，先读 [SKILL.md](./SKILL.md)。里面有各模块入口、身份检查和写入注意事项。

## 安装

安装 [Cloudflare 官方 cloudflared](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflared/download/)，并确保命令在 `PATH` 中。

```sh
git clone https://github.com/Shire31/eidela-admin-cli.git
cd eidela-admin-cli

# 示例占位地址。请换成你的管理员提供的官方 HTTPS 后台域名。
export EIDELA_ADMIN_ORIGIN='https://admin.example.com'
./eidela-admin login
./eidela-admin get /api/session
```

登录用 Cloudflare 官方流程。网页已登录不代表命令行已登录；按提示用自己获准的账号完成授权。不要分享任何登录态、凭据或会话输出。若用多个账号，先用只读会话接口确认当前身份再操作，不要把网页登录头像当成 CLI 身份凭证。

## 请求接口

```sh
./eidela-admin get '/api/session'
./eidela-admin request GET '/api/session'
```

已有 JSON 写接口可手动使用 `request METHOD /path JSON_FILE`。非 GET 请求会带上配置中的同源 `Origin`，满足后台的来源检查；这不会授予权限。请先确认正确契约与授权，写操作可能改变线上数据或产生费用，工具不会替你重试或批准。遇到 `403` 请核对后台地址、当前账号和模块权限。需要其他选项时，可以直接使用官方 `cloudflared access curl`。

本仓库不包含任何后台数据、授权配置或凭据。测试使用本地桩，不访问实际后台：`sh test.sh`。
