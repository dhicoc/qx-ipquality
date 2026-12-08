/*
 * 51吃瓜 封面与剧照请求头补全 · Quantumult X 请求头重写脚本
 * 移植自 Cloudflare Worker: 51吃瓜 封面与剧照解密代理 v2.0 (FETCH_HEADERS)
 *
 * 运行类型: script-request-header
 * 作用: 第三方播放器 / 独立客户端直连图床时若未携带 Referer，补齐防盗链 Referer 与 Accept
 */

"use strict";

(function main() {
  var src = (typeof $request !== "undefined" && $request && $request.headers) || {};
  var headers = {};
  var hasReferer = false;
  var hasAccept = false;
  var hasUa = false;

  for (var k in src) {
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    if (/^referer$/i.test(k) && src[k]) hasReferer = true;
    if (/^accept$/i.test(k) && src[k]) hasAccept = true;
    if (/^user-agent$/i.test(k) && src[k]) hasUa = true;
    headers[k] = src[k];
  }

  if (hasReferer && hasAccept && hasUa) {
    $done({});
    return;
  }

  if (!hasReferer) {
    headers["Referer"] = "https://51cg1.com/";
  }
  if (!hasAccept) {
    headers["Accept"] = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";
  }
  if (!hasUa) {
    headers["User-Agent"] = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  }

  $done({ headers: headers });
})();
