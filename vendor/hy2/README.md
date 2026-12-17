# HY2 2.14.0-llhh.5.2

本项目的服务端兼容性补丁基于 [Hysteria 2.14.0](https://github.com/HyNetworks/hysteria/tree/c2b181e0b0e72b077e4b0b7297735af14d1f9929)，遵循随附的 MIT 许可。它是项目自编译版本。参考上游讨论 #1726、#1702 和 #1703。

对仅 IPv4 出口可选配 resolver.udp.fallback4，主解析 250 毫秒无响应或出现临时故障后使用备用地址。有效的 NXDOMAIN 和空答案结束查询。两次查询共用一个超时和相同进程的出口策略。未配置时保留原有双栈行为。可在源码根目录运行 go test ./extras/outbounds -run "TestFallback4|TestStandardResolver"。

在上述源码根目录执行 git apply 并传入 core.patch 的绝对路径。使用 Go 1.26.11，在 core 目录运行 go test ./server ./internal/integration_tests ./internal/protocol ./internal/frag。用 build.ps1 的 -SourceRoot 参数指定打补丁后的源码根目录。发布文件的散列以 config/releases.json 为准。外层仓库的版本信息可能影响重新构建的散列。

已认证会话中的异常首个 DATA 帧只取消对应流。这会改变官方 HTTP/3 错误处理行为。没有手动配置窗口时，单流初始接收窗口从 8 MiB 调为 4 MiB，最大值仍为 8 MiB，会话保持 20 MiB。单次目标 TCP 写入持续阻塞约 5 秒后触发超时。默认至少五路同时阻塞时部分写入可提前超时。严重反压可能导致单条上传断开。该机制不能保证消除所有停顿。
