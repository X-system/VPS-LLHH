# LLHH 统一总控

一个网页管理中转、出口和用户。中转与出口仅运行后台程序，执行总控生成的专属安装命令即可接入。

当前为 **0.1.0-test1 初版**，在 `next` 分支开发。旧三面板源码和历史版本保留在 [legacy 分支](https://github.com/X-system/VPS-LLHH/tree/legacy)，现有公开安装入口不受本分支影响。

## 五个部分

| 页面 | 功能 |
| --- | --- |
| 向导 | 激活、设置管理员、配置域名授权、引导接入和使用 |
| 用户管理 | 用户启停、额度、有效期、线路分配、订阅导出、用量与速度 |
| 线路管理 | 中转和出口接入、域名与证书、加密出口、线路启停、排序、名称与端口 |
| Bark | 推送链接、推送测试、重要异常及恢复提醒 |
| 面板设置 | 管理账户、安全入口、域名和 IP 访问、面板证书 |

不提供备份、恢复或高级维护页面。

## 开始使用

1. 在总控服务器安装总控，打开安装结束时显示的专属地址。
2. 在网页设置管理员，保存一次 CF API 令牌。
3. 打开线路管理，选择服务器角色，复制专属命令到对应 VPS 的 SSH 执行。
4. 服务器上线后，选择指向该服务器的已有域名、协议和出口，应用配置。
5. 创建用户、分配线路，复制订阅链接。

CF 令牌使用指定区域的“区域读取”和“DNS 编辑”权限。网页自动按服务器公网 IPv4 筛选 A 记录，无需反复输入域名或令牌；业务域名使用“仅 DNS”。证书申请、安装与续期由总控协调，私钥在节点本地生成和保存。

### 总控安装

```bash
apt-get -qq update && apt-get -qq -y -o DPkg::Lock::Timeout=180 install curl ca-certificates && f=$(mktemp) && curl -fsSL --retry 3 https://github.com/X-system/VPS-LLHH/releases/download/control-v0.1.0-test1/bootstrap-control.sh -o "$f" && bash "$f"
```

初版支持 Debian 12、Linux amd64。中转和出口的安装命令在总控网页中生成，不使用旧三面板的安装入口。

## 运行方式

- 节点主动通过 HTTPS 连接总控，不开放节点网页管理端口。
- 网页与后台通信使用独立端口，修改网页端口不会改变后台通信端口。
- 优先使用有效 IP 证书，域名 HTTPS 保留备用；IP 证书未就绪时继续通过域名通信。
- 配置有排队、执行和最终回执，未确认实际执行不会显示成功。
- 总控断线时沿用最后授权，保留本机有效期与手动停止状态；流量在恢复后补报，总额度在恢复后校准。
- SSH 输入 `llhh`，仅提供重新安装和彻底卸载；卸载不删除其他软件或依赖。
- 保留原有官方 Hysteria2、原始 VMess TCP 和 WireGuard 数据通路。

## 开发与检查

```bash
npm ci
npm run check
npm test
python scripts/build_next_release.py
```

源码入口、范围和测试说明见 [新总控说明](apps/control-next/README.md)，更新内容见 [0.1.0-test1](apps/control-next/releases/0.1.0-test1.md)。`next` 分支独立构建预览包，不覆盖旧中转、出口或总控版本；用户验收通过后再调整默认入口。
