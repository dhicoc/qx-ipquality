# JAVPorn 流请求头修正

javporn.guru 的播放流来自第三方网盘 CDN（*.tnmr.org / *.cdn-tnmr.org），CDN 校验：
UA 必须是完整 Safari 串（Version/ + Mobile/ + Safari/）且 Referer 非空，否则 403。
Rex 播放器发出的 UA 不符合，源取得到但播不了。

## 使用
1. Quantumult X 导入重写：https://raw.githubusercontent.com/dhicoc/qx-ipquality/master/javporn/javporn-stream.conf
2. 开启 MitM 并信任证书（hostname 已含 *.tnmr.org 与 *.cdn-tnmr.org / *.cdn-tnmr.org）。
3. 回 Rex 重新播放。
