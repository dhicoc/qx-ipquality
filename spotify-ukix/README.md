# Spotify Premium + 歌词补全翻译 · Quantumult X 版

基于 [LinkPass888/Surge](https://github.com/LinkPass888/Surge/blob/main/sgmodule/Spotify.sgmodule)（源自 Reukix/ukix，MIT）移植并适配 Quantumult X 原生脚本 API（`$task.fetch`、`$prefs`、`$response.bodyBytes`、`HTTP/1.1 200 OK`）。

> 与仓库内原有 `spotify/` 目录完全独立，互不冲突，**请勿与 `spotify/spotify.conf` 同时启用**。

## 一键导入

Quantumult X → 重写 → 引用 → 添加：

```
https://raw.githubusercontent.com/dhicoc/qx-ipquality/master/spotify-ukix/spotify-ukix.conf
```

## 额外建议（分流拦截）

建议在圈 X `[filter_local]` 中添加以下规则（特别是禁用 QUIC，否则新版 Spotify 会绕过 MITM 重写）：

```ini
host-suffix, spotify.com, reject, quic=only
host, aet.spotify.com, reject
host, adeventtracker.spotify.com, reject
```

（若当前圈 X 版本不支持 `quic=only`，请确保已在全局/分流层面禁用 UDP 443 / QUIC。）

## 文件说明

- `spotify-ukix.conf` —— QX 重写模块引用文件
- `Spotify-proto.js` —— 会员配置与功能解锁（兼容 `bootstrap` / `customize` / `nebula` / `remote-config-resolver`）
- `Spotify-ads.qx.js` —— 音频与展示广告接口清空（适配 QX 状态行）
- `Spotify-home.qx.js` —— 首页去广告（适配 QX `bodyBytes`）
- `Spotify-search.qx.js` —— 搜索去赞助区块（适配 QX `bodyBytes`）
- `Spotify-lyrics.qx.js` —— 歌词补全与简中翻译（网易云/QQ音乐/酷狗/LRCLIB/Google，适配 QX `$task.fetch`、`$prefs` 与 `bodyBytes`）
