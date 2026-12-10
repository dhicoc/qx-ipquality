/**
 * AVPorn 封面解密（Quantumult X）
 *
 * 作用：拦截 aplovesoon.com（AVPorn）封面图请求，把站点加密过的图片
 *      （AES-128-CBC 加密的 JPEG/PNG/WebP，响应体是密文字节）解密回原图。
 * 原理：站点的封面在 CDN 上以 AES-128-CBC（NoPadding + PKCS#7 填充）存储，
 *      密钥/IV 写在站点页面的公开运行时配置 imageAesKeyHex / imageAesIvHex 里，
 *      官网前端也是拿这组密钥在浏览器里解密后才显示。本脚本做同样的事。
 * 失效处理：若内置密钥解密失败，脚本会自动去拉一次站点首页，
 *      从页面里重新提取最新的 imageAesKeyHex / imageAesIvHex，缓存后重试。
 *
 * Quantumult X 配置见同目录 avporn-cover.conf
 */

// ---------- 可配置项 ----------
var FALLBACK_KEY_HEX = "ea19c21e85d768da4165f5964ab886b2";
var FALLBACK_IV_HEX = "f4d53ecbc273901e0d9cd7848233c702";
var SITE_HOME = "https://aplovesoon.com/";
var CACHE_KEY = "avporn_cover_aes_v1";

// ---------- 纯 JS AES 实现（仅解密，128/192/256 均可） ----------
var AES = (function () {
  var SBOX_T = [
    99,124,119,123,242,107,111,197,48,1,103,43,254,215,171,118,
    202,130,201,125,250,89,71,240,173,212,162,175,156,164,114,192,
    183,253,147,38,54,63,247,204,52,165,229,241,113,216,49,21,
    4,199,35,195,24,150,5,154,7,18,128,226,235,39,178,117,
    9,131,44,26,27,110,90,160,82,59,214,179,41,227,47,132,
    83,209,0,237,32,252,177,91,106,203,190,57,74,76,88,207,
    208,239,170,251,67,77,51,133,69,249,2,127,80,60,159,168,
    81,163,64,143,146,157,56,245,188,182,218,33,16,255,243,210,
    205,12,19,236,95,151,68,23,196,167,126,61,100,93,25,115,
    96,129,79,220,34,42,144,136,70,238,184,20,222,94,11,219,
    224,50,58,10,73,6,36,92,194,211,172,98,145,149,228,121,
    231,200,55,109,141,213,78,169,108,86,244,234,101,122,174,8,
    186,120,37,46,28,166,180,198,232,221,116,31,75,189,139,138,
    112,62,181,102,72,3,246,14,97,53,87,185,134,193,29,158,
    225,248,152,17,105,217,142,148,155,30,135,233,206,85,40,223,
    140,161,137,13,191,230,66,104,65,153,45,15,176,84,187,22,
  ];
  var INV_SBOX_T = [
    82,9,106,213,48,54,165,56,191,64,163,158,129,243,215,251,
    124,227,57,130,155,47,255,135,52,142,67,68,196,222,233,203,
    84,123,148,50,166,194,35,61,238,76,149,11,66,250,195,78,
    8,46,161,102,40,217,36,178,118,91,162,73,109,139,209,37,
    114,248,246,100,134,104,152,22,212,164,92,204,93,101,182,146,
    108,112,72,80,253,237,185,218,94,21,70,87,167,141,157,132,
    144,216,171,0,140,188,211,10,247,228,88,5,184,179,69,6,
    208,44,30,143,202,63,15,2,193,175,189,3,1,19,138,107,
    58,145,17,65,79,103,220,234,151,242,207,206,240,180,230,115,
    150,172,116,34,231,173,53,133,226,249,55,232,28,117,223,110,
    71,241,26,113,29,41,197,137,111,183,98,14,170,24,190,27,
    252,86,62,75,198,210,121,32,154,219,192,254,120,205,90,244,
    31,221,168,51,136,7,199,49,177,18,16,89,39,128,236,95,
    96,81,127,169,25,181,74,13,45,229,122,159,147,201,156,239,
    160,224,59,77,174,42,245,176,200,235,187,60,131,83,153,97,
    23,43,4,126,186,119,214,38,225,105,20,99,85,33,12,125,
  ];
  var SBOX = SBOX_T, INV_SBOX = INV_SBOX_T;
  var RCON = [1, 2, 4, 8, 16, 32, 64, 128, 27, 54, 108, 216, 171, 77, 154, 47, 94, 188, 121, 242, 239, 197, 149, 57, 114, 228, 213, 181, 119, 238];

  function expandKey(key) {
    var Nk = key.length / 4, Nr = Nk + 6, w = [];
    var i, temp;
    for (i = 0; i < Nk; i++) w[i] = (key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3];
    for (i = Nk; i < 4 * (Nr + 1); i++) {
      temp = w[i - 1];
      if (i % Nk === 0) {
        temp = ((SBOX[(temp >> 16) & 0xff] << 24) | (SBOX[(temp >> 8) & 0xff] << 16) |
                (SBOX[temp & 0xff] << 8) | SBOX[(temp >> 24) & 0xff]) ^ (RCON[i / Nk - 1] << 24);
      } else if (Nk > 6 && i % Nk === 4) {
        temp = (SBOX[(temp >> 24) & 0xff] << 24) | (SBOX[(temp >> 16) & 0xff] << 16) |
               (SBOX[(temp >> 8) & 0xff] << 8) | SBOX[temp & 0xff];
      }
      w[i] = (w[i - Nk] ^ temp) >>> 0;
    }
    return { w: w, Nr: Nr };
  }

  function addRoundKey(state, w, round) {
    for (var i = 0; i < 4; i++) {
      var word = w[round * 4 + i];
      state[4 * i] ^= (word >> 24) & 0xff;
      state[4 * i + 1] ^= (word >> 16) & 0xff;
      state[4 * i + 2] ^= (word >> 8) & 0xff;
      state[4 * i + 3] ^= word & 0xff;
    }
  }

  function invSubBytes(state) { for (var i = 0; i < 16; i++) state[i] = INV_SBOX[state[i]]; }

  function invShiftRows(state) {
    var t;
    t = state[13]; state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t;
    t = state[2]; state[2] = state[10]; state[10] = t; t = state[6]; state[6] = state[14]; state[14] = t;
    t = state[3]; state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t;
  }

  function xtime(a) { return ((a << 1) & 0xff) ^ (a & 0x80 ? 0x1b : 0); }
  function mul(a, b) {
    var r = 0;
    while (b) { if (b & 1) r ^= a; a = xtime(a); b >>= 1; }
    return r;
  }

  function invMixColumns(state) {
    for (var c = 0; c < 4; c++) {
      var i = 4 * c, a0 = state[i], a1 = state[i + 1], a2 = state[i + 2], a3 = state[i + 3];
      state[i]     = mul(a0, 14) ^ mul(a1, 11) ^ mul(a2, 13) ^ mul(a3, 9);
      state[i + 1] = mul(a0, 9) ^ mul(a1, 14) ^ mul(a2, 11) ^ mul(a3, 13);
      state[i + 2] = mul(a0, 13) ^ mul(a1, 9) ^ mul(a2, 14) ^ mul(a3, 11);
      state[i + 3] = mul(a0, 11) ^ mul(a1, 13) ^ mul(a2, 9) ^ mul(a3, 14);
    }
  }

  function decryptBlock(exp, block, offset, out, outOffset) {
    var i, round;
    var s = new Array(16);
    for (i = 0; i < 16; i++) s[i] = block[offset + i];
    addRoundKey(s, exp.w, exp.Nr);
    for (round = exp.Nr - 1; round >= 1; round--) {
      invShiftRows(s); invSubBytes(s); addRoundKey(s, exp.w, round); invMixColumns(s);
    }
    invShiftRows(s); invSubBytes(s); addRoundKey(s, exp.w, 0);
    for (i = 0; i < 16; i++) out[outOffset + i] = s[i];
  }

  function decryptCBC(keyBytes, ivBytes, data) {
    if (!data || data.length === 0 || data.length % 16 !== 0) return null;
    var exp = expandKey(keyBytes);
    var out = new Uint8Array(data.length);
    var prev = ivBytes;
    var block = new Uint8Array(16);
    for (var off = 0; off < data.length; off += 16) {
      for (var i = 0; i < 16; i++) block[i] = data[off + i];
      decryptBlock(exp, block, 0, out, off);
      for (var j = 0; j < 16; j++) out[off + j] ^= prev[j];
      prev = block.slice();
    }
    return out;
  }

  return { decryptCBC: decryptCBC };
})();

// ---------- 工具 ----------
function hexToBytes(hex) {
  hex = String(hex || "").replace(/^0x/i, "").trim();
  if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
  var out = new Uint8Array(16);
  for (var i = 0; i < 16; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

function isImage(bytes) {
  if (!bytes || bytes.length < 12) return false;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true; // JPEG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true; // PNG
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return true; // GIF
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return true; // WebP
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return true; // AVIF/HEIC
  return false;
}

function imageMime(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89) return "image/png";
  if (bytes[0] === 0x47) return "image/gif";
  if (bytes[0] === 0x52) return "image/webp";
  return "image/jpeg";
}

function tryDecrypt(cipher, keyHex, ivHex) {
  var key = hexToBytes(keyHex), iv = hexToBytes(ivHex);
  if (!key || !iv || !cipher || cipher.length % 16 !== 0) return null;
  var plain = AES.decryptCBC(key, iv, cipher);
  if (!plain || plain.length === 0) return null;
  var pad = plain[plain.length - 1];
  if (pad < 1 || pad > 16) return null;
  for (var i = 0; i < pad; i++) if (plain[plain.length - 1 - i] !== pad) return null;
  var body = plain.subarray(0, plain.length - pad);
  return isImage(body) ? body : null;
}

function getCachedKeys() {
  try {
    var raw = $persistentStore.read(CACHE_KEY);
    if (!raw) return null;
    var obj = JSON.parse(raw);
    return obj && obj.keyHex && obj.ivHex ? obj : null;
  } catch (e) { return null; }
}

function saveKeys(keyHex, ivHex) {
  try { $persistentStore.write(JSON.stringify({ keyHex: keyHex, ivHex: ivHex }), CACHE_KEY); } catch (e) {}
}

function fetchFreshKeys() {
  return $task.fetch({ url: SITE_HOME, method: "GET", headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15" } })
    .then(function (resp) {
      var html = resp.body || "";
      var km = /imageAesKeyHex\\?":\\?"([0-9a-f]{32})"/.exec(html) || /imageAesKeyHex:"([0-9a-f]{32})"/.exec(html);
      var im = /imageAesIvHex\\?":\\?"([0-9a-f]{32})"/.exec(html) || /imageAesIvHex:"([0-9a-f]{32})"/.exec(html);
      if (km && im) { saveKeys(km[1], im[1]); return { keyHex: km[1], ivHex: im[1] }; }
      return null;
    }, function () { return null; });
}

// ---------- 主流程 ----------
(function main() {
  var bodyBytes = $response.bodyBytes;
  if (!bodyBytes) { $done({}); return; }
  var cipher = new Uint8Array(bodyBytes);
  if (cipher.length === 0 || isImage(cipher)) { $done({}); return; } // 本来就是明图，不处理

  var candidates = [];
  var cached = getCachedKeys();
  if (cached) candidates.push(cached);
  candidates.push({ keyHex: FALLBACK_KEY_HEX, ivHex: FALLBACK_IV_HEX });

  for (var i = 0; i < candidates.length; i++) {
    var hit = tryDecrypt(cipher, candidates[i].keyHex, candidates[i].ivHex);
    if (hit) { respond(hit); return; }
  }

  // 内置/缓存密钥都失效 → 去站点首页刷新密钥后重试一次
  fetchFreshKeys().then(function (fresh) {
    if (fresh) {
      var hit2 = tryDecrypt(cipher, fresh.keyHex, fresh.ivHex);
      if (hit2) { respond(hit2); return; }
    }
    console.log("[AVPorn封面解密] 解密失败，放行原始响应: " + ($request.url || ""));
    $done({});
  });

  function respond(plain) {
    var buf = plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength);
    var headers = {};
    var orig = $response.headers || {};
    Object.keys(orig).forEach(function (k) {
      var lk = k.toLowerCase();
      if (lk === "content-length" || lk === "content-encoding" || lk === "etag" || lk === "content-type") return;
      headers[k] = orig[k];
    });
    headers["Content-Type"] = imageMime(plain);
    $done({ headers: headers, bodyBytes: buf });
  }
})();
