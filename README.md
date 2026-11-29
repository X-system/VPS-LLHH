# VPS-LLHH · 流量来来回回

提供中转端、出口端与独立总控端三种面板，入口协议限定为 VMess 原始 TCP 与 Hysteria2。

**当前版本 0.3.3-test2（测试版，同版本修正版）。安装环境为 Debian 12 amd64；其他系统尚未开放安装。**

运行数据、登录凭证、私钥和实际运维报告不进入代码仓库。面板仍处于测试阶段，请先在可重装的测试VPS上验收。

## 选择你需要的面板

| 面板 | 负责什么 | 独立版本与说明 | 状态 |
| --- | --- | --- | --- |
| **中转端** | 用户、订阅、直出和连接出口 | [中转端入口](apps/relay/README.md) · [版本发布](https://github.com/X-system/VPS-LLHH/releases?q=relay-) | 0.3.3-test2 测试版，保留旧版 |
| **出口端** | 接收中转连接、提供出口 | [出口端入口](apps/exit/README.md) · [版本发布](https://github.com/X-system/VPS-LLHH/releases?q=exit-) | 0.3.3-test2 测试版，保留旧版 |
| **总控端** | 统一管理用户、线路分配和订阅 | [总控端入口](apps/controller/README.md) · [版本发布](https://github.com/X-system/VPS-LLHH/releases?q=controller-) | 0.1.0-test1 测试版 |

**一条安装命令 → 选择面板 → 选择该面板的版本 → 自动安装。** 固定版本看 Release / Tag，main 是开发代码。中转和出口共享底层程序，但按角色分别发布，避免混淆。

## 本地开发

需要 Node.js 24。使用内置 HTTP、SQLite 与密码学模块，不需要数据库服务。

```sh
npm ci
npm run check
npm test
npm start
# 在另一个终端查看入口
node src/cli.mjs address
```

首次启动会生成随机管理员密码和强制随机入口。地址在本机终端显示；首次凭证保存在运行目录的 `.bootstrap.json`（0600权限），不写入服务日志。默认仅监听 `127.0.0.1:18443`，本地开发使用 HTTP；生产部署必须配置 HTTPS。运行数据存放于忽略提交的 `data/`。

## Linux安装与维护

当前安装器开放Debian12 amd64；Debian13尚未开放正式安装。安装会校验固定版本的Node、Xray及Hysteria下载，创建独立账户与系统服务，自动检查WG和防火墙能力。安装完成只启动管理服务，代理保持停止。

以root登录Debian12 amd64，执行这一条命令：

```sh
apt-get update && apt-get -o DPkg::Lock::Timeout=600 install -y curl ca-certificates && f=$(mktemp) && curl -fsSL --retry 3 https://github.com/X-system/VPS-LLHH/releases/download/v0.2.0/bootstrap.sh -o "$f" && bash "$f"
```

安装时先选择中转端、出口端或总控端，再选择该角色的可安装版本。总控与一套中转/出口面板可以同机独立运行。安装完成后打开终端显示的一次性激活链接，继续网页引导。IP证书最多等待60秒；失败时明确提示并提供HTTP入口，24小时后自动重试，每天一次、最多三次。

也可使用已经取得并检查的完整源码目录安装，例如：

```sh
bash /opt/vps-panel-source/install.sh --source /opt/vps-panel-source
```

源码安装可明确指定 `--role relay`、`--role exit` 或 `--role controller`。安装结束仅显示首次激活链接，用户名与密码在网页创建。按中文引导设置账户、名称、协议、证书、Bark和可选ATT配对，最后由程序自动配置并检查；总控使用独立的接入与用户管理流程。只用TCP直出无需域名或WG。安装器检测公网IPv4和可用端口；开发测试可通过VPS_INSTALL_BIND=127.0.0.1与VPS_INSTALL_IP=127.0.0.1限制为回环访问。

SSH输入`llhh`打开应急菜单。停止和急停可绕过网页及本机管理器；修复网页可重置管理服务的启动失败限制。完整安装的重复执行不会覆盖配置；未完成安装可保留数据重新部署程序。

卸载分为保留数据和清除数据。保留数据后恢复安装使用`install.sh --source /绝对源码目录 --restore`，沿用管理员、入口、用户和用量，代理保持急停；网页从恢复引导继续，不重复设置已有账户，重新确认配对和启动。

安装入口只列出对应角色已发布且获准安装的版本，测试版标注“（测试版）”。无人值守可指定 `--version v0.3.3-test2 --role relay`。已安装时提供跳过、保留数据覆盖、全新安装；禁止降级或跨组件覆盖。完整规则见 [版本管理](docs/versioning.md)。

网页支持面板版本更新及回滚，变更期间代理停止，自检失败自动恢复。当前不自动升级Node或协议核心二进制，遇到组件摘要变化会拒绝该版本。代码仓库：[X-system/VPS-LLHH](https://github.com/X-system/VPS-LLHH)。安装和在线更新使用[公开Release](https://github.com/X-system/VPS-LLHH/releases/latest)，安装包和脚本均附带SHA256校验文件。已在干净的Debian12中转测试机验证公网安装入口；正式使用前仍建议在自己的服务器验收。

## 当前版本：0.3.3-test2（测试版，同版本修正版）

首次安装只输出激活链接：欢迎页 → 激活面板 → 在网页创建用户名和密码 → 后续配置。SSH备用菜单统一使用`llhh`，无需在终端设置初始账户。

默认申请受信任的公网IPv4证书，需要TCP 80端口可被签发机构访问；短期证书每天检查两次并自动续期。首次申请超时或失败时使用明确标识的HTTP入口，页面会提示明文传输风险；不停止占用80端口的其他服务。ATT配对优先使用已签发的域名HTTPS，均无有效证书时需主动确认HTTP风险；总控通信仍要求HTTPS。

`llhh`先选择需要管理的面板，提供“卸载并保留数据”和“彻底卸载此面板”。彻底卸载清理程序、配置、运行数据、证书、服务和专用缓存，以及已登记且未改动的临时安装脚本。保留其他软件、共享依赖、用户文件和系统共享日志。手工下载并修改的文件不擅自删除。

本次按用户要求替换同版本测试包；旧源码另存归档引用，旧程序附件保留为archive附件。已有旧版test2用户建议完成配置备份后在测试环境重新安装，版本号相同不视为普通自动升级。完整变更见[发布说明](docs/releases/0.3.3-test2.md)。

## 同机安装总控

总控版本为`0.1.0-test1`，中转/出口维持`0.3.3-test2`。总控默认端口18445，节点面板默认18443。各自账户、数据、服务、证书、更新和卸载分离；BBR/BBRX属于整台VPS的共享内核设置。总控断线时节点沿用最后授权，本地到期及手动停止仍执行；跨服务器总流量额度在恢复通信后校准。详见[SSH管理与共存](docs/ssh-management.md)与[总控说明](apps/controller/README.md)。总控0.1.0-test1为首个公开测试版本，真实多机验收和长期运行测试仍在进行。
