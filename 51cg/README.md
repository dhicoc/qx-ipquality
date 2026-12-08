# 51吃瓜 封面与剧照透明解密 · Quantumult X 重写模块

将原 Cloudflare Worker（51吃瓜 封面与剧照解密代理 v2.0）移植为 Quantumult X 本地 MitM 重写，无需外部 Worker 中转，直接在设备端透明解密图床 AES-128-CBC 加密图片。

## 导入链接

### 方式一：远程重写引用（推荐）

打开 **Quantumult X → 重写 → 引用 → 右上角 `+`**，填入：

```text
https://raw.githubusercontent.com/dhicoc/qx-ipquality/master/51cg/51cg-img.conf
```

或在配置文件 `[rewrite_remote]` 中加入：

```ini
[rewrite_remote]
https://raw.githubusercontent.com/dhicoc/qx-ipquality/master/51cg/51cg-img.conf, tag=51吃瓜图片解密, update-interval=86400, opt-parser=false, enabled=true
```

### 方式二：iOS Safari 一键拉起 Quantumult X 导入

```text
quantumult-x:///add-resource?remote-resource=%7B%22rewrite_remote%22%3A%5B%22https%3A%2F%2Fraw.githubusercontent.com%2Fdhicoc%2Fqx-ipquality%2Fmaster%2F51cg%2F51cg-img.conf%2C%20tag%3D51%E5%90%83%E7%93%9C%E5%9B%BE%E7%89%87%E8%A7%A3%E5%AF%86%2C%20update-interval%3D86400%2C%20opt-parser%3Dfalse%2C%20enabled%3Dtrue%22%5D%7D
```

## 前置条件

1. 在 Quantumult X 中开启 **重写（Rewrite）** 与 **MitM**。
2. 生成并安装 MitM 根证书，并在 **iOS 设置 → 通用 → 关于本机 → 证书信任设置** 中信任该证书。
3. 确认 MitM `hostname` 包含以下图床域名（远程重写导入后会自动携带）：
   `pic.gyezbp.cn, pic.hkvadq.cn, pic.sfbjdu.cn, pic.myedua.cn, pic.vslaqe.cn`
4. 若之前未开重写时已缓存了未解密的裂图，清理浏览器/App 图片缓存后刷新即可。

## 文件说明

| 文件 | 作用 |
|---|---|
| `51cg-img.conf` | Quantumult X 远程重写模块（脚本指向本仓库 raw） |
| `51cg-img-local.conf` | 本地脚本版重写模块（适合将脚本放进 `Quantumult X/Scripts/`） |
| `51cg-img-req.js` | `script-request-header`：缺少 `Referer` 时自动补齐 `https://51cg1.com/` 防盗链头 |
| `51cg-img-decrypt.js` | `script-response-body`：零依赖纯 JS AES-128-CBC 透明解密、原图直通、非 2xx 302 故障转移 |

## 与原 Cloudflare Worker 的差异与边界

| 能力 | 原 Cloudflare Worker | Quantumult X 重写版 |
|---|---|---|
| AES-128-CBC 解密 | `crypto.subtle` | 纯 JS（`Uint8Array` + 预计算查表），适配 iOS JSC |
| 未加密标准图片 | 检测魔数后透传 | 检测魔数（JPEG/PNG/GIF/WebP/AVIF）后直接 `$done({})` 零拷贝放行 |
| Referer 防盗链补全 | 固定注入 `FETCH_HEADERS` | `51cg-img-req.js` 仅在缺失时补全，不破坏浏览器自带头 |
| 上游 4xx/5xx 故障转移 | Worker 内部 `fetch` 轮询 | `script-response-body` 返回 `302 Found` 切换备用域名（`$prefs` 15 秒防循环） |
| 域名完全超时（无 HTTP 响应） | Worker 内部超时后切换 | QX 响应脚本无法拦截 TCP 超时；可取消 `51cg-img.conf` 末尾 `url 302` 注释直接切主力域名 |
| 动态新域名支持 | 正则放行 `pic/img/cdn/static.*` | 为避免全局 MitM 误伤，默认仅托管 5 个已知图床域名；换新域名时在 `hostname` 与规则中追加即可 |
