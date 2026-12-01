# DSH Chrome Bridge

让 AI 操作你本机已登录的 Chrome：不用重启浏览器、不用开调试端口、不打断现有登录状态。

## 结构

```
bridge.py              本地 HTTP 服务，监听 127.0.0.1:8787
extension/             Chrome 扩展（MV3），主动长轮询 bridge 取指令
cb.py                  小命令行：eval / shot / open / tabs / use
start.sh / stop.sh     手动启停
install-bridge-agent.sh  装成 launchd 常驻（macOS）
```

数据流：

```
调用方 --HTTP--> bridge.py <--长轮询-- extension --chrome.*--> 标签页
```

## 安装

1. Chrome 打开 `chrome://extensions`，右上角开启「开发者模式」。
2. 点「加载已解压的扩展程序」，选择本目录的 `extension/`。
3. 启动 bridge：

```bash
./start.sh
curl -s http://127.0.0.1:8787/health
```

`polls: 0` / `ext_age_ms: null` 表示 bridge 在跑、扩展没连上。

macOS 想让它登录自启：

```bash
bash install-bridge-agent.sh
```

脚本会把 `bridge.py` 复制到 `~/.local/bin`（launchd 读不了 `~/Documents`），再生成
`~/Library/LaunchAgents/local.chrome-bridge.plist`。

## 命令行

```bash
python3 cb.py tabs                      # 列出标签页
python3 cb.py open https://example.com  # 新开标签页
python3 cb.py eval 'document.title'     # 在页面主世界执行 JS（支持 await）
python3 cb.py shot out.png              # 截图
python3 cb.py use 123456                # 按 tab id 或 URL 片段切换
```

## 支持的命令

| 命令 | 说明 |
| --- | --- |
| ping | 探活 |
| tabs | 列出所有标签页 |
| open / close / activate | 新开 / 关闭 / 切到前台 |
| navigate / reload / back | 导航 |
| snapshot | 页面文本 + 可交互元素清单（选择器、坐标） |
| click | 按 selector / 文字 / 坐标点击 |
| type | 填表单（原生 setter，兼容 React） |
| press / scroll | 按键、滚动 |
| html | 取 outerHTML |
| eval | 在页面主世界执行 JS，`awaitPromise: true` |
| screenshot | 截图，返回 base64 |
| cdp | 直接发任意 Chrome DevTools Protocol 命令 |

## 安全

- 扩展请求了 `<all_urls>`，因为它要操作任意页面；它只连 `127.0.0.1:8787`，不向外发数据。
- 这相当于把完整的浏览器控制权交给调用方，等同于你本人在操作。别在挂着网银、学校账号的标签页上跑不可信的自动化。
- `eval` / `screenshot` 走 DevTools 协议时，标签页顶部会出现「已开始调试」提示条，命令结束即断开。

## 排障

- 扩展消失：Chrome 大版本更新或换 profile 后，未打包的扩展可能整个不见，重新「加载已解压的扩展程序」。
- 装了 launchd agent 后不要再 `./start.sh`，两边会抢 8787 端口。

## License

MIT
