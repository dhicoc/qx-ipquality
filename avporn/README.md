# AVPorn 封面透明解密 · Quantumult X 重写模块

`aplovesoon.com`（AVPorn）的封面图在 CDN 上是 AES-128-CBC 加密存储的：直接请求封面地址拿到的是密文，不是图片，所以 Rex 等 App 直接加载会显示不出来（官网靠前端 JS 在浏览器里解密后才显示）。本模块在 Quantumult X 代理层透明解密后再返回给 App。

解密密钥来自站点每个页面公开的运行时配置 `imageAesKeyHex` / `imageAesIvHex`；脚本内置当前密钥，解密失败时会自动拉取站点首页刷新密钥并缓存（`$persistentStore`），站点轮换密钥也能自适应。

## 导入链接

### 方式一：远程重写引用（推荐）

打开 **Quantumult X → 重写 → 引用 → 右上角 `+`**，填入：

```text
https://raw.githubusercontent.com/dhicoc/qx-ipquality/master/avporn/avporn-img.conf
```

或在配置文件 `[rewrite_remote]` 中加入：

```ini
[rewrite_remote]
https://raw.githubusercontent.com/dhicoc/qx-ipquality/master/avporn/avporn-img.conf, tag=AVPorn图片解密, update-interval=86400, opt-parser=false, enabled=true
```

## 前置条件

1. 在 Quantumult X 中开启 **重写（Rewrite）** 与 **MitM**。
2. 生成并安装 MitM 根证书，并在 **iOS 设置 → 通用 → 关于本机 → 证书信任设置** 中信任该证书。
3. 确认 MitM `hostname` 包含以下图床域名（远程重写导入后会自动携带）：
   `media.xnmedias.com, media.lizdj009.com, media.lizdj010.com, api.aifuliji.com, media.xnmediaserver.com, images.xnimageservice.com, aplovesoon.com`
4. 脚本使用 `$response.bodyBytes` 处理二进制响应，请使用较新版本的 Quantumult X。
5. 若之前未开重写时已缓存了未解密的裂图，清理 App 图片缓存后刷新即可。

## 文件说明

| 文件 | 作用 |
|---|---|
| `avporn-img.conf` | Quantumult X 远程重写模块（脚本指向本仓库 raw） |
| `avporn-img-local.conf` | 本地脚本版重写模块（适合将脚本放进 `Quantumult X/Scripts/`） |
| `avporn-img-decrypt.js` | `script-response-body`：零依赖纯 JS AES-128-CBC 透明解密、明图直通、密钥自动刷新 |

## 校验

已用真实封面（`media.xnmedias.com`、`media.lizdj010.com` 两个图床）做离线验证：脚本解密结果与官网前端解密逐字节一致，均为有效 JPEG。

## 边界

- 规则只命中「路径为单个 UUID、无扩展名」的图片响应；视频分片、API 等不受影响。
- 若站点更换加密方式（不只是换密钥），脚本会放行原始响应并在日志输出 `[AVPorn封面解密] 解密失败`，需要再更新。
