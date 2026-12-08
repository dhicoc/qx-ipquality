/*
 * 51吃瓜 封面与剧照透明解密 · Quantumult X 响应重写脚本
 * 移植自 Cloudflare Worker: 51吃瓜 封面与剧照解密代理 v2.0
 * 解密算法: AES-128-CBC (PKCS#7), Key: f5d965df75336270, IV: 97b60394abc2fbe1
 *
 * 运行类型: script-response-body
 * 特性:
 *   1. 零外部依赖，纯 JS (Uint8Array + 查表) 实现 AES-128-CBC，适配 iOS JavaScriptCore
 *   2. 已是明文 JPEG/PNG/GIF/WebP 直接 $done({}) 零拷贝放行
 *   3. 严格 PKCS#7 校验 + 解密后魔数校验，失败安全兜底不破坏原响应
 *   4. 上游返回非 2xx 时，按原 Worker 备用池自动 302 故障转移（带防循环保护）
 *   5. 自动剥离旧 Content-Length / Content-Encoding / ETag，并按真实图片魔数修正 Content-Type
 */

"use strict";

var KEY_TEXT = "f5d965df75336270";
var IV_TEXT  = "97b60394abc2fbe1";
var LOG_PREFIX = "[51cg-img]";
var DEBUG_LOG = false;

var STATIC_ALLOWED_HOSTS = {
  "pic.gyezbp.cn": true,
  "pic.hkvadq.cn": true,
  "pic.sfbjdu.cn": true,
  "pic.myedua.cn": true,
  "pic.vslaqe.cn": true
};

var FALLBACK_HOSTS = {
  "pic.gyezbp.cn": ["pic.myedua.cn", "pic.hkvadq.cn", "pic.sfbjdu.cn"],
  "pic.hkvadq.cn": ["pic.gyezbp.cn", "pic.myedua.cn", "pic.sfbjdu.cn"],
  "pic.sfbjdu.cn": ["pic.gyezbp.cn", "pic.myedua.cn", "pic.hkvadq.cn"],
  "pic.myedua.cn": ["pic.gyezbp.cn", "pic.hkvadq.cn", "pic.vslaqe.cn"],
  "pic.vslaqe.cn": ["pic.gyezbp.cn", "pic.myedua.cn", "pic.hkvadq.cn"]
};

var DEFAULT_FALLBACK_HOSTS = ["pic.gyezbp.cn", "pic.myedua.cn", "pic.hkvadq.cn"];
var FB_PREF_PREFIX = "cg51_fb_";
var FB_TTL_MS = 15000;

function log(msg) {
  if (DEBUG_LOG && typeof console !== "undefined" && console.log) {
    console.log(LOG_PREFIX + " " + msg);
  }
}

/* ==================== URL 与路径校验 ==================== */

function parseUrl(rawUrl) {
  var m = String(rawUrl || "").match(/^(https?):\/\/([^\/?#]+)(\/[^?#]*)?(\?[^#]*)?/i);
  if (!m) return null;
  var hostPort = m[2];
  var colon = hostPort.indexOf(":");
  var hostname = (colon === -1 ? hostPort : hostPort.slice(0, colon)).toLowerCase();
  return {
    protocol: m[1].toLowerCase() + ":",
    hostPort: hostPort,
    hostname: hostname,
    pathname: m[3] || "/",
    search: m[4] || ""
  };
}

function isEncryptedPath(pathname) {
  return /\/upload_01\//i.test(pathname) ||
         /\/xiao\//i.test(pathname) ||
         /\/uploads\//i.test(pathname) ||
         /\/upload\/upload\//i.test(pathname) ||
         /\/upload-images\//i.test(pathname) ||
         /\/hc\d+\//i.test(pathname) ||
         /\.(jpg|jpeg|png|gif|webp|bmp|avif)$/i.test(pathname);
}

function isAllowedImageUrl(parsed) {
  if (!parsed) return false;
  var host = parsed.hostname;
  var path = parsed.pathname.toLowerCase();
  if (!isEncryptedPath(path)) return false;
  if (STATIC_ALLOWED_HOSTS[host]) return true;
  return /^(pic|img|cdn|static)[a-z0-9-]*\.[a-z0-9-]+\.[a-z]{2,10}$/i.test(host);
}

/* ==================== 图片魔数与 MIME ==================== */

function detectImageMime(b) {
  if (!b || b.length < 4) return null;
  // JPEG: FF D8 FF
  if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return "image/jpeg";
  // PNG: 89 50 4E 47
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return "image/png";
  // GIF: 47 49 46
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  // WebP: RIFF....WEBP
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b.length > 12 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return "image/webp";
  }
  // AVIF: ....ftypavif / ....ftypavis
  if (b.length >= 12 &&
      b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 &&
      b[8] === 0x61 && b[9] === 0x76 && b[10] === 0x69 && (b[11] === 0x66 || b[11] === 0x73)) {
    return "image/avif";
  }
  return null;
}

function contentTypeFromPath(pathname) {
  var lower = String(pathname || "").toLowerCase();
  if (lower.indexOf(".png")  !== -1) return "image/png";
  if (lower.indexOf(".gif")  !== -1) return "image/gif";
  if (lower.indexOf(".webp") !== -1) return "image/webp";
  if (lower.indexOf(".svg")  !== -1) return "image/svg+xml";
  return "image/jpeg";
}

/* ==================== 纯 JS AES-128-CBC (FIPS-197 T-Table 加速) ==================== */

var SBOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
]);

var INV_SBOX = new Uint8Array(256);
var TD0 = new Int32Array(256);
var TD1 = new Int32Array(256);
var TD2 = new Int32Array(256);
var TD3 = new Int32Array(256);

(function initAesTables() {
  function gfMul(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) {
      if (b & 1) p ^= a;
      var hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1b;
      b >>= 1;
    }
    return p;
  }
  for (var x = 0; x < 256; x++) {
    var sx = SBOX[x];
    INV_SBOX[sx] = x;
    var m14 = gfMul(x, 14);
    var m9  = gfMul(x, 9);
    var m13 = gfMul(x, 13);
    var m11 = gfMul(x, 11);
    var v = (m14 << 24) | (m9 << 16) | (m13 << 8) | m11;
    TD0[sx] = v;
    TD1[sx] = (v >>> 8)  | (v << 24);
    TD2[sx] = (v >>> 16) | (v << 16);
    TD3[sx] = (v >>> 24) | (v << 8);
  }
})();

var RCON = [0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];

function asciiBytes(str) {
  var out = new Uint8Array(str.length);
  for (var i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function buildDecryptKeySchedule(keyBytes) {
  var ek = new Int32Array(44);
  for (var i = 0; i < 4; i++) {
    ek[i] = (keyBytes[i * 4] << 24) | (keyBytes[i * 4 + 1] << 16) |
            (keyBytes[i * 4 + 2] << 8) | keyBytes[i * 4 + 3];
  }
  for (var k = 4; k < 44; k++) {
    var t = ek[k - 1];
    if ((k & 3) === 0) {
      t = (SBOX[(t >>> 16) & 0xff] << 24) |
          (SBOX[(t >>> 8) & 0xff] << 16) |
          (SBOX[t & 0xff] << 8) |
          SBOX[(t >>> 24) & 0xff];
      t ^= (RCON[(k >> 2) - 1] << 24);
    }
    ek[k] = ek[k - 4] ^ t;
  }
  // Equivalent Inverse Cipher 轮密钥：反序 + 中间 9 轮应用 InvMixColumns
  var dk = new Int32Array(44);
  for (var r = 0; r <= 10; r++) {
    var src = (10 - r) * 4;
    var dst = r * 4;
    for (var j = 0; j < 4; j++) {
      var w = ek[src + j];
      if (r > 0 && r < 10) {
        w = TD0[SBOX[(w >>> 24) & 0xff]] ^
            TD1[SBOX[(w >>> 16) & 0xff]] ^
            TD2[SBOX[(w >>> 8) & 0xff]] ^
            TD3[SBOX[w & 0xff]];
      }
      dk[dst + j] = w;
    }
  }
  return dk;
}

var INV_RK   = buildDecryptKeySchedule(asciiBytes(KEY_TEXT));
var IV_BYTES = asciiBytes(IV_TEXT);
var IV_W0 = (IV_BYTES[0]  << 24) | (IV_BYTES[1]  << 16) | (IV_BYTES[2]  << 8) | IV_BYTES[3];
var IV_W1 = (IV_BYTES[4]  << 24) | (IV_BYTES[5]  << 16) | (IV_BYTES[6]  << 8) | IV_BYTES[7];
var IV_W2 = (IV_BYTES[8]  << 24) | (IV_BYTES[9]  << 16) | (IV_BYTES[10] << 8) | IV_BYTES[11];
var IV_W3 = (IV_BYTES[12] << 24) | (IV_BYTES[13] << 16) | (IV_BYTES[14] << 8) | IV_BYTES[15];

function decryptAes128Cbc(cipher) {
  var len = cipher ? cipher.length : 0;
  if (len < 16 || (len & 15) !== 0) return null;

  var out = new Uint8Array(len);
  var dk = INV_RK;
  var td0 = TD0, td1 = TD1, td2 = TD2, td3 = TD3, isbox = INV_SBOX;
  var prev0 = IV_W0, prev1 = IV_W1, prev2 = IV_W2, prev3 = IV_W3;
  var dk0 = dk[0], dk1 = dk[1], dk2 = dk[2], dk3 = dk[3];
  var dk40 = dk[40], dk41 = dk[41], dk42 = dk[42], dk43 = dk[43];

  for (var offset = 0; offset < len; offset += 16) {
    var c0 = (cipher[offset]      << 24) | (cipher[offset + 1]  << 16) | (cipher[offset + 2]  << 8) | cipher[offset + 3];
    var c1 = (cipher[offset + 4]  << 24) | (cipher[offset + 5]  << 16) | (cipher[offset + 6]  << 8) | cipher[offset + 7];
    var c2 = (cipher[offset + 8]  << 24) | (cipher[offset + 9]  << 16) | (cipher[offset + 10] << 8) | cipher[offset + 11];
    var c3 = (cipher[offset + 12] << 24) | (cipher[offset + 13] << 16) | (cipher[offset + 14] << 8) | cipher[offset + 15];

    var s0 = c0 ^ dk0;
    var s1 = c1 ^ dk1;
    var s2 = c2 ^ dk2;
    var s3 = c3 ^ dk3;
    var t0, t1, t2, t3;

    // Rounds 1..9
    for (var rkIdx = 4; rkIdx < 40; rkIdx += 4) {
      t0 = td0[(s0 >>> 24) & 0xff] ^ td1[(s3 >>> 16) & 0xff] ^ td2[(s2 >>> 8) & 0xff] ^ td3[s1 & 0xff] ^ dk[rkIdx];
      t1 = td0[(s1 >>> 24) & 0xff] ^ td1[(s0 >>> 16) & 0xff] ^ td2[(s3 >>> 8) & 0xff] ^ td3[s2 & 0xff] ^ dk[rkIdx + 1];
      t2 = td0[(s2 >>> 24) & 0xff] ^ td1[(s1 >>> 16) & 0xff] ^ td2[(s0 >>> 8) & 0xff] ^ td3[s3 & 0xff] ^ dk[rkIdx + 2];
      t3 = td0[(s3 >>> 24) & 0xff] ^ td1[(s2 >>> 16) & 0xff] ^ td2[(s1 >>> 8) & 0xff] ^ td3[s0 & 0xff] ^ dk[rkIdx + 3];
      s0 = t0; s1 = t1; s2 = t2; s3 = t3;
    }

    // Final round + CBC XOR
    var p0 = ((isbox[(s0 >>> 24) & 0xff] << 24) | (isbox[(s3 >>> 16) & 0xff] << 16) | (isbox[(s2 >>> 8) & 0xff] << 8) | isbox[s1 & 0xff]) ^ dk40 ^ prev0;
    var p1 = ((isbox[(s1 >>> 24) & 0xff] << 24) | (isbox[(s0 >>> 16) & 0xff] << 16) | (isbox[(s3 >>> 8) & 0xff] << 8) | isbox[s2 & 0xff]) ^ dk41 ^ prev1;
    var p2 = ((isbox[(s2 >>> 24) & 0xff] << 24) | (isbox[(s1 >>> 16) & 0xff] << 16) | (isbox[(s0 >>> 8) & 0xff] << 8) | isbox[s3 & 0xff]) ^ dk42 ^ prev2;
    var p3 = ((isbox[(s3 >>> 24) & 0xff] << 24) | (isbox[(s2 >>> 16) & 0xff] << 16) | (isbox[(s1 >>> 8) & 0xff] << 8) | isbox[s0 & 0xff]) ^ dk43 ^ prev3;

    out[offset]      = (p0 >>> 24) & 0xff;
    out[offset + 1]  = (p0 >>> 16) & 0xff;
    out[offset + 2]  = (p0 >>> 8)  & 0xff;
    out[offset + 3]  =  p0         & 0xff;
    out[offset + 4]  = (p1 >>> 24) & 0xff;
    out[offset + 5]  = (p1 >>> 16) & 0xff;
    out[offset + 6]  = (p1 >>> 8)  & 0xff;
    out[offset + 7]  =  p1         & 0xff;
    out[offset + 8]  = (p2 >>> 24) & 0xff;
    out[offset + 9]  = (p2 >>> 16) & 0xff;
    out[offset + 10] = (p2 >>> 8)  & 0xff;
    out[offset + 11] =  p2         & 0xff;
    out[offset + 12] = (p3 >>> 24) & 0xff;
    out[offset + 13] = (p3 >>> 16) & 0xff;
    out[offset + 14] = (p3 >>> 8)  & 0xff;
    out[offset + 15] =  p3         & 0xff;

    prev0 = c0; prev1 = c1; prev2 = c2; prev3 = c3;
  }

  // PKCS#7 unpad
  var pad = out[len - 1];
  if (pad < 1 || pad > 16 || pad > len) return null;
  for (var p = len - pad; p < len; p++) {
    if (out[p] !== pad) return null;
  }

  // 返回独立副本，确保 .buffer 精确等于明文长度（不含尾部 padding）
  return out.slice(0, len - pad);
}

/* ==================== 字节提取与 Base64 兜底 ==================== */

function toUint8Array(raw) {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  var tag = Object.prototype.toString.call(raw);
  if (tag === "[object ArrayBuffer]") return new Uint8Array(raw);
  if (tag === "[object Uint8Array]") return raw;
  if (raw.buffer && typeof raw.byteLength === "number" && typeof raw.byteOffset === "number") {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (typeof raw.byteLength === "number") {
    try { return new Uint8Array(raw); } catch (e) {}
  }
  if (Array.isArray(raw)) return new Uint8Array(raw);
  return null;
}

var B64_LOOKUP = (function () {
  var table = new Int16Array(128);
  for (var i = 0; i < 128; i++) table[i] = -1;
  var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (var j = 0; j < chars.length; j++) table[chars.charCodeAt(j)] = j;
  return table;
})();

function tryDecodeBase64(str) {
  if (typeof str !== "string" || str.length < 24) return null;
  var clean = str.replace(/\s+/g, "");
  if (clean.length < 24 || (clean.length & 3) !== 0) return null;
  var pad = 0;
  if (clean.charCodeAt(clean.length - 1) === 61) pad++;
  if (clean.charCodeAt(clean.length - 2) === 61) pad++;
  var outLen = (clean.length >> 2) * 3 - pad;
  if (outLen < 16 || (outLen & 15) !== 0) return null;
  var out = new Uint8Array(outLen);
  var oi = 0;
  for (var i = 0; i < clean.length; i += 4) {
    var c0 = clean.charCodeAt(i);
    var c1 = clean.charCodeAt(i + 1);
    var c2 = clean.charCodeAt(i + 2);
    var c3 = clean.charCodeAt(i + 3);
    if (c0 > 127 || c1 > 127 || c2 > 127 || c3 > 127) return null;
    var v0 = B64_LOOKUP[c0];
    var v1 = B64_LOOKUP[c1];
    var v2 = c2 === 61 ? 0 : B64_LOOKUP[c2];
    var v3 = c3 === 61 ? 0 : B64_LOOKUP[c3];
    if (v0 < 0 || v1 < 0 || (c2 !== 61 && v2 < 0) || (c3 !== 61 && v3 < 0)) return null;
    var n = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (oi < outLen) out[oi++] = (n >> 16) & 0xff;
    if (oi < outLen) out[oi++] = (n >> 8) & 0xff;
    if (oi < outLen) out[oi++] = n & 0xff;
  }
  return out;
}

/* ==================== 失败域名 302 故障转移 ==================== */

function hashKey(str) {
  var h = 2166136261;
  for (var i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul ? Math.imul(h, 16777619) : ((h * 16777619) | 0);
  }
  return (h >>> 0).toString(36);
}

function pickFallbackUrl(parsed) {
  if (typeof $prefs === "undefined") return null;
  var candidates = FALLBACK_HOSTS[parsed.hostname] || DEFAULT_FALLBACK_HOSTS;
  var prefKey = FB_PREF_PREFIX + hashKey(parsed.pathname + parsed.search);
  var now = Date.now();
  var tried = {};
  try {
    var raw = $prefs.valueForKey(prefKey);
    if (raw) {
      var rec = JSON.parse(raw);
      if (rec && rec.ts && (now - rec.ts) < FB_TTL_MS && Array.isArray(rec.tried)) {
        for (var k = 0; k < rec.tried.length; k++) tried[rec.tried[k]] = true;
      }
    }
  } catch (e) {}

  tried[parsed.hostname] = true;
  var nextHost = null;
  for (var i = 0; i < candidates.length; i++) {
    if (!tried[candidates[i]]) {
      nextHost = candidates[i];
      break;
    }
  }
  if (!nextHost) return null;

  var triedList = Object.keys(tried);
  try {
    $prefs.setValueForKey(JSON.stringify({ ts: now, tried: triedList }), prefKey);
  } catch (e) {}

  return parsed.protocol + "//" + nextHost + parsed.pathname + parsed.search;
}

function buildImageHeaders(srcHeaders, mime) {
  var h = {};
  if (srcHeaders && typeof srcHeaders === "object") {
    for (var k in srcHeaders) {
      if (!Object.prototype.hasOwnProperty.call(srcHeaders, k)) continue;
      if (/^(content-length|content-encoding|transfer-encoding|content-type|etag)$/i.test(k)) continue;
      h[k] = srcHeaders[k];
    }
  }
  h["Content-Type"] = mime;
  h["Cache-Control"] = "public, max-age=604800, immutable";
  h["Access-Control-Allow-Origin"] = "*";
  h["Access-Control-Allow-Methods"] = "GET, OPTIONS";
  return h;
}

/* ==================== 主入口 ==================== */

(function main() {
  var url = (typeof $request !== "undefined" && $request && $request.url) || "";
  var parsed = parseUrl(url);
  if (!isAllowedImageUrl(parsed)) {
    $done({});
    return;
  }

  var status = (typeof $response !== "undefined" && $response)
    ? ($response.statusCode || $response.status || 200)
    : 200;

  // 非 2xx：尝试 302 故障转移到备用图片域名
  if (status < 200 || status >= 300) {
    if (status !== 304) {
      var nextUrl = pickFallbackUrl(parsed);
      if (nextUrl) {
        log("upstream " + status + " -> 302 " + nextUrl);
        $done({
          status: "HTTP/1.1 302 Found",
          headers: {
            "Location": nextUrl,
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*"
          },
          body: ""
        });
        return;
      }
    }
    $done({});
    return;
  }

  var rawBytes = toUint8Array($response.bodyBytes);
  if (!rawBytes || rawBytes.length === 0) {
    // 兼容极少数服务端返回 text/plain Base64 密文的情况
    rawBytes = tryDecodeBase64($response.body);
  }
  if (!rawBytes || rawBytes.length === 0) {
    $done({});
    return;
  }

  // 已是未加密标准图片，零拷贝直接放行
  if (detectImageMime(rawBytes)) {
    $done({});
    return;
  }

  var decrypted = null;
  try {
    decrypted = decryptAes128Cbc(rawBytes);
  } catch (e) {
    log("decrypt error: " + (e && e.message ? e.message : e));
  }

  if (!decrypted || decrypted.length === 0) {
    $done({});
    return;
  }

  var detectedMime = detectImageMime(decrypted);
  if (!detectedMime) {
    // 解密结果不是有效图片，兜底放行原始响应
    $done({});
    return;
  }

  var mime = detectedMime || contentTypeFromPath(parsed.pathname);
  var headers = buildImageHeaders($response.headers, mime);
  var outBuffer = (decrypted.byteOffset === 0 && decrypted.buffer.byteLength === decrypted.byteLength)
    ? decrypted.buffer
    : decrypted.slice().buffer;
  log("decrypted " + parsed.hostname + parsed.pathname + " (" + rawBytes.length + " -> " + decrypted.length + " B, " + mime + ")");
  $done({
    headers: headers,
    bodyBytes: outBuffer
  });
})();
