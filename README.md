# 抖音视频链接下载

DeepSeek Harness（DSH）插件：把抖音分享链接、整段分享文案或作品 ID 里的公开作品下载到本机，默认放到桌面。

- 视频：通常保存为 1080p 无水印 MP4（按 1080p → 720p → 540p → 360p 依次尝试，失败时回退到平台提供的地址）。
- 图文：保存全部原图。
- 支持 `v.douyin.com` 短链、`www.douyin.com/video/...` 链接、`iesdouyin.com/share/video/...` 链接，以及整段分享文案。
- 纯 Node.js 实现（Node 18+ 内置 `fetch`），不依赖 Python、浏览器扩展或登录 Cookie。

## 安装

从 npm 安装：

```sh
dsh plugin --profile desktop add dsh-douyin-video-download
```

从 GitHub 安装（发布仓库之后）：

```sh
dsh plugin --profile desktop add github:<owner>/dsh-douyin-video-download
```

也可以在 DSH Desktop 的 **插件** 页面里安装 npm 包 `dsh-douyin-video-download`。

## 使用

安装并启用后，助手会多出一个 `douyin_video_download` 工具。直接对助手说：

> 用抖音视频下载把 https://v.douyin.com/xxxx/ 保存到桌面

工具参数：

| 参数 | 必填 | 说明 |
|---|---|---|
| `link` | 是 | 抖音分享链接、整段分享文案、作品 ID，或 `www.douyin.com/video/...` 链接 |
| `output_dir` | 否 | 保存目录；省略时保存到当前用户的桌面 |

保存后工具会返回文件路径和大小，文件名格式为 `作者-文案前 36 字-作品ID.mp4`。

## 工作原理

1. 跟随短链重定向拿到作品 ID（aweme_id）。
2. 用手机 UA 请求 `https://www.iesdouyin.com/share/video/<id>/`，读取页面内嵌的 `window._ROUTER_DATA` 作品数据。
3. 用 `video.play_addr.uri` 拼 `https://aweme.snssdk.com/aweme/v1/play/?line=0&ratio=1080p&video_id=...`，跟随 302 从 CDN 下载；失败时依次降级到 720p/540p/360p 和平台给的地址。
4. 图文作品逐张下载 `images[]` 里的原图。

## 网络与隐私

- 只访问 `v.douyin.com`、`www.iesdouyin.com`、`aweme.snssdk.com` 和抖音 CDN。
- 不读取浏览器 Cookie，不需要登录，不向任何第三方服务器发送数据。
- 下载文件只会写入 `output_dir`（默认桌面）。

## 已知限制

- 仅支持公开作品；私密、已删除、需要登录或验证的作品会失败。
- 抖音接口或分享页结构改版后可能失效，需要更新解析逻辑。
- 作者关闭下载权限不影响本工具：它走的是作品数据接口，而不是 App 的“保存本地”按钮。这属于绕过平台和作者的下载设置，请只用于个人收藏或学习，不要二次分发或商用。
- 短视频较长时下载可能需要一两分钟，工具超时为 5 分钟。

## 开发

```sh
# 不需要安装依赖
npm test
```

测试会真实请求抖音分享页并下载一条公开作品到 `test_out/`。

## License

MIT
