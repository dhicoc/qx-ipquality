// JAVPorn 网盘 CDN 请求头修正（Quantumult X script-request-header）
// CDN 校验 UA 必须是完整 Safari 串且 Referer 非空，否则 403。
var headers = $request.headers;
headers["User-Agent"] = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
headers["Referer"] = "https://luluvido.com/";
delete headers["user-agent"];
delete headers["referer"];
$done({ headers: headers });
