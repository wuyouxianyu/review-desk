# 本机接入指南

默认只启用 demo，模拟进程不分析工程。真实适配器是实验功能，未用付费账户联调。需自行安装、登录并指定可信的原生程序绝对路径。Windows 只接受 .exe，不能传脚本、命令串或额外参数。可选配置示例（PowerShell，路径需替换）：

```powershell
$env:DESK33_ROOTS='C:\Examples\ProjectA;C:\Examples\ProjectB'
$env:DESK33_CODEX='C:\Tools\codex.exe'
$env:DESK33_CLAUDE='C:\Tools\claude.exe'
node server.mjs
```

只需要配置自己使用的程序。目录分隔符 Windows 用分号，其他平台用冒号。Codex 请求只读分析，Claude Code 使用无内置工具的文本分析。目录白名单不是操作系统沙箱。外部程序可能加载项目指令、访问本机登录态、发送内容或产生费用。不要在不可信仓库内使用。本地验证只使用模拟程序，未验证具体 CLI 版本。

## MCP 与 REST

先启动服务。在你信任的 MCP 客户端中配置 stdio 程序 `node`，参数为 `mcp.mjs` 的绝对路径；默认端口 17333。不要把账户凭据写入示例。

| 工具 | 接口 |
|---|---|
| review_list | GET /api/v1/rounds |
| review_submit | POST /api/v1/rounds |
| review_status | GET /api/v1/rounds/{project}/{revision} |
| review_document | GET /api/v1/rounds/{project}/{revision}/document |
| review_get_decisions | GET /api/v1/rounds/{project}/{revision}/feedback |

`review_submit` 提交的是提案，不是人的最终意见。请求体为 `document`（参照 example.json）和可选的 `carry` 旧轮次 ID。详情见运行时的 `/openapi.json`。以上接口不提供派工、自动授权、附件下载或代投操作。
