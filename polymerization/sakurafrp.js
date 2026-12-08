/*
    name: "樱花映射"
    cron: 20 9 * * *
    脚本兼容: 金山文档（airscript 1.0 / 2.0）
    更新时间: 20251208
    环境变量名: sakurafrp
    备注：纯 HTTP 实现，无浏览器。
         金山文档的 Crypto 只有 createHash/createHmac，没有 AES/RSA，
         所以 AES-128-CBC 在这里手写实现；RSA 用离线预计算的密文对替代。
         子表列：A=账号  B=是否执行(是/否)  C=账号名称(可选)  D=密码
*/

var logo = "艾默库 : https://github.com/imoki/sign_script";

/* ═══════ 第一部分：可移植加密与编码核心 ═══════ */

/*
 * SakuraFrp / GeeTest v3 —— 纯 JS 可移植核心
 *
 * 目标环境：WPS AirScript（金山文档）。那里只有 Crypto.createHash / createHmac，
 * 没有 AES、没有 RSA、没有 require()，所以：
 *   - AES-128-CBC + PKCS7 在这里手写实现
 *   - RSA 不用实现：GeeTest 公钥固定，RSA(aeskey) 可离线预计算后硬编码
 *
 * 本文件不引用任何宿主 API（除全局 Crypto.createHash 用于 md5）。
 */

/* ── UTF-8 编码 ───────────────────────────────────────────── */
function sfrpUtf8(str) {
  var out = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      var c2 = str.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        var cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63),
                 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
        i++;
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      }
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
  }
  return out;
}

function sfrpMd5(str) {
  return Crypto.createHash("md5").update(str, "utf8").digest("hex");
}

/* ── AES-128-CBC + PKCS7 ──────────────────────────────────── */
var SFRP_SBOX = [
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
];
var SFRP_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function sfrpGmul(a, b) {
  var p = 0;
  for (var i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    var hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p & 0xff;
}

function sfrpExpandKey(key) {
  var w = key.slice(0);
  var rcon = 0;
  while (w.length < 176) {
    var t = w.slice(w.length - 4, w.length);
    if (w.length % 16 === 0) {
      var tmp = t[0];
      t[0] = SFRP_SBOX[t[1]];
      t[1] = SFRP_SBOX[t[2]];
      t[2] = SFRP_SBOX[t[3]];
      t[3] = SFRP_SBOX[tmp];
      t[0] ^= SFRP_RCON[rcon++];
    }
    for (var k = 0; k < 4; k++) w.push(w[w.length - 16] ^ t[k]);
  }
  return w;
}

function sfrpEncryptBlock(s, w) {
  var i, t;
  for (i = 0; i < 16; i++) s[i] ^= w[i];
  for (var round = 1; round <= 10; round++) {
    for (i = 0; i < 16; i++) s[i] = SFRP_SBOX[s[i]];

    t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;

    if (round !== 10) {
      for (var c = 0; c < 4; c++) {
        var a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
        s[4 * c]     = sfrpGmul(a0, 2) ^ sfrpGmul(a1, 3) ^ a2 ^ a3;
        s[4 * c + 1] = a0 ^ sfrpGmul(a1, 2) ^ sfrpGmul(a2, 3) ^ a3;
        s[4 * c + 2] = a0 ^ a1 ^ sfrpGmul(a2, 2) ^ sfrpGmul(a3, 3);
        s[4 * c + 3] = sfrpGmul(a0, 3) ^ a1 ^ a2 ^ sfrpGmul(a3, 2);
      }
    }
    for (i = 0; i < 16; i++) s[i] ^= w[round * 16 + i];
  }
  return s;
}

function sfrpAesCbc(plainStr, keyStr) {
  var w = sfrpExpandKey(sfrpUtf8(keyStr));
  var data = sfrpUtf8(plainStr);
  var pad = 16 - (data.length % 16);
  for (var p = 0; p < pad; p++) data.push(pad);

  var prev = [0x30,0x30,0x30,0x30,0x30,0x30,0x30,0x30,
              0x30,0x30,0x30,0x30,0x30,0x30,0x30,0x30]; // IV = "0000000000000000"
  var out = [];
  for (var off = 0; off < data.length; off += 16) {
    var blk = data.slice(off, off + 16);
    for (var j = 0; j < 16; j++) blk[j] ^= prev[j];
    sfrpEncryptBlock(blk, w);
    for (var j2 = 0; j2 < 16; j2++) out.push(blk[j2]);
    prev = blk;
  }
  return out;
}

/* ── GeeTest 自定义 base64 ────────────────────────────────── */
var SFRP_CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789()";

function sfrpCharAt(idx) {
  return (idx >= 0 && idx < SFRP_CHARSET.length) ? SFRP_CHARSET.charAt(idx) : ".";
}

function sfrpTv(value, mask) {
  var result = 0;
  for (var r = 23; r >= 0; r--) {
    if ((mask >> r) & 1) result = (result << 1) + ((value >> r) & 1);
  }
  return result;
}

function sfrpEncode(bytes) {
  var s = "", pad = "", n = bytes.length;
  for (var i = 0; i < n; i += 3) {
    var len = Math.min(3, n - i);
    if (len === 3) {
      var v3 = (bytes[i] << 16) + (bytes[i + 1] << 8) + bytes[i + 2];
      s += sfrpCharAt(sfrpTv(v3, 7274496)) + sfrpCharAt(sfrpTv(v3, 9483264)) +
           sfrpCharAt(sfrpTv(v3, 19220)) + sfrpCharAt(sfrpTv(v3, 235));
    } else if (len === 2) {
      var v2 = (bytes[i] << 16) + (bytes[i + 1] << 8);
      s += sfrpCharAt(sfrpTv(v2, 7274496)) + sfrpCharAt(sfrpTv(v2, 9483264)) +
           sfrpCharAt(sfrpTv(v2, 19220));
      pad = ".";
    } else {
      var v1 = bytes[i] << 16;
      s += sfrpCharAt(sfrpTv(v1, 7274496)) + sfrpCharAt(sfrpTv(v1, 9483264));
      pad = "..";
    }
  }
  return s + pad;
}

/* ── 鼠标轨迹编码 ─────────────────────────────────────────── */
function sfrpPadBin(e, t) {
  var n = (typeof e === "number") ? e.toString(2) : String(e);
  var r = "";
  var i = n.length + 1;
  while (i <= t) { i += 1; r += "0"; }
  return r + n;
}

function sfrpBFIQ(e) {
  var t = 32767;
  if (typeof e !== "number") return e;
  if (t < e) e = t;
  else if (e < -t) e = -t;
  return Math.round(e);
}

function sfrpPreprocess(path) {
  // 1) 按首个事件的指针类型过滤（BGAB）
  var probe = "", n = 0;
  while (n < path.length && !probe) {
    if (path[n]) probe = path[n][4];
    n += 1;
  }
  var a;
  if (!probe) {
    a = path.slice(0);
  } else {
    var kinds = ["mouse", "touch", "pointer", "MSPointer"];
    var prefix = "";
    for (var s = 0; s < kinds.length; s++) {
      if (probe.indexOf(kinds[s]) === 0) prefix = kinds[s];
    }
    a = path.slice(0);
    for (var idx = a.length - 1; idx >= 0; idx--) {
      var item = a[idx];
      var etype = item[0];
      if (etype === "move" || etype === "down" || etype === "up") {
        var value = item[4] || "";
        if (value.indexOf(prefix) !== 0) a.splice(idx, 1);
      }
    }
  }

  // 2) 转成 [type, [dx,dy], dt] / [type, dt]
  var res = [];
  if (a.length <= 0) return res;
  var lastX = 0, lastY = 0, lastT = 0, seen = false;
  var start = a.length < 300 ? 0 : a.length - 300;
  for (var l = start; l < a.length; l++) {
    var u = a[l], h = u[0];
    if (h === "down" || h === "move" || h === "up" || h === "scroll") {
      if (!seen) seen = true;
      res.push([h, [u[1] - lastX, u[2] - lastY],
                sfrpBFIQ(lastT ? u[3] - lastT : lastT)]);
      lastX = u[1]; lastY = u[2]; lastT = u[3];
    } else if (h === "blur" || h === "focus" || h === "unload") {
      res.push([h, sfrpBFIQ(lastT ? u[1] - lastT : lastT)]);
      lastT = u[1];
    }
  }
  return res;
}

var SFRP_TYPEID = { move: 0, down: 1, up: 2, scroll: 3, focus: 4, blur: 5, unload: 6, unknown: 7 };

function sfrpEncodeTypes(types) {
  var t = [], n = types.length, r = 0;
  while (r < n) {
    var cur = types[r], s = 0;
    while (true) {
      if (s >= 16) break;
      var o = r + s + 1;
      if (o >= n) break;
      if (types[o] !== cur) break;
      s += 1;
    }
    r += 1 + s;
    var id = SFRP_TYPEID[cur];
    if (s !== 0) { t.push(id | 8); t.push(s - 1); }
    else t.push(id);
  }
  var head = sfrpPadBin(n | 32768, 16), body = "";
  for (var l = 0; l < t.length; l++) body += sfrpPadBin(t[l], 4);
  return head + body;
}

function sfrpEncodeNums(arr, withSign) {
  // 相同值游程合并
  var rle = [];
  var n = arr.length, r = 0;
  while (r < n) {
    var s = 1, o = arr[r], absO = Math.abs(o);
    while (true) {
      if (n <= r + s) break;
      if (arr[r + s] !== o) break;
      if (absO >= 127 || s >= 127) break;
      s += 1;
    }
    if (s > 1) rle.push((o < 0 ? 49152 : 32768) | (s << 7) | absO);
    else rle.push(o);
    r += s;
  }

  var lens = [], vals = [];
  for (var i = 0; i < rle.length; i++) {
    var v = rle[i];
    var bits = Math.ceil(Math.abs(v) + 1 <= 0 ? 0 : Math.log(Math.abs(v) + 1) / Math.log(16));
    if (bits === 0) bits = 1;
    lens.push(sfrpPadBin(bits - 1, 2));
    vals.push(sfrpPadBin(Math.abs(v), bits * 4));
  }

  var signBits = "";
  if (withSign) {
    var tmp = [];
    for (var k = 0; k < rle.length; k++) {
      var x = rle[k];
      if (x !== 0 && (x >> 15) !== 1) tmp.push(x < 0 ? "1" : "0");
    }
    signBits = tmp.join("");
  }
  return sfrpPadBin(rle.length | 32768, 16) + lens.join("") + vals.join("") + signBits;
}

function sfrpBitsToChars(bits) {
  var charset = "()*,-./0123456789:?@ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz~";
  var out = "", n = Math.floor(bits.length / 6);
  for (var r = 0; r < n; r++) {
    out += charset.charAt(parseInt(bits.substr(6 * r, 6), 2));
  }
  return out;
}

function sfrpPostprocess(str, c, s) {
  var out = str, idx = 0;
  var p0 = c[0], p2 = c[2], p4 = c[4];
  while (true) {
    var pair = s.substr(idx, 2);
    if (!pair) break;
    idx += 2;
    var code = parseInt(pair, 16);
    var ch = String.fromCharCode(code);
    var pos = (p0 * code * code + p2 * code + p4) % str.length;
    out = out.substring(0, pos) + ch + out.substring(pos);
  }
  return out;
}

function sfrpEncodeMousePath(path, c, s) {
  var prepared = sfrpPreprocess(path);
  var types = [], nums = [], xs = [], ys = [];
  for (var i = 0; i < prepared.length; i++) {
    var cur = prepared[i], len = cur.length;
    types.push(cur[0]);
    nums.push(len === 2 ? cur[1] : cur[2]);
    if (len === 3) { xs.push(cur[1][0]); ys.push(cur[1][1]); }
  }
  var bits = sfrpEncodeTypes(types) + sfrpEncodeNums(nums, false) +
             sfrpEncodeNums(xs, true) + sfrpEncodeNums(ys, true);
  var L = bits.length;
  if (L % 6 !== 0) bits += sfrpPadBin(0, 6 - (L % 6));
  return sfrpPostprocess(sfrpBitsToChars(bits), c, s);
}

/* 把字符按 s 的十六进制对插进字符串（ajax 用） */
function sfrpTransform(bitsStr, c, s) {
  if (!c || !s) return bitsStr;
  var arr = bitsStr.split("");
  var p0 = c[0], p2 = c[2], p4 = c[4];
  var idx = 0;
  while (idx < s.length) {
    var pair = s.substr(idx, 2);
    idx += 2;
    var code = parseInt(pair, 16);
    var ch = String.fromCharCode(code);
    var pos = (p0 * code * code + p2 * code + p4) % arr.length;
    arr.splice(pos, 0, ch);
  }
  return arr.join("");
}

/* ── 三个请求的明文构造（顺序必须与 Python 版完全一致） ── */

function sfrpBuildGetCs(gt, challenge, typeData, iField) {
  var p = [];
  p.push('"gt":' + JSON.stringify(gt));
  p.push('"challenge":' + JSON.stringify(challenge));
  p.push('"offline":false');
  p.push('"new_captcha":true');
  p.push('"product":"float"');
  p.push('"width":"100%"');
  p.push('"https":true');
  p.push('"protocol":"https://"');
  for (var k in typeData) {
    if (Object.prototype.hasOwnProperty.call(typeData, k)) {
      p.push(JSON.stringify(k) + ":" + JSON.stringify(typeData[k]));
    }
  }
  p.push('"cc":16');
  p.push('"ww":true');
  p.push('"i":' + JSON.stringify(iField));
  return "{" + p.join(",") + "}";
}

function sfrpBuildAjax(tt, rp, now) {
  var s = '{';
  s += '"lang":"zh-cn","type":"fullpage","tt":' + JSON.stringify(tt);
  s += ',"light":"DIV_0"';
  s += ',"s":"c7c3e21112fe4f741921cb3e4ff9f7cb"';
  s += ',"h":"321f9af1e098233dbd03f250fd2b5e21"';
  s += ',"hh":"39bd9cad9e425c3a8f51610fd506e3b3"';
  s += ',"hi":"09eb21b3ae9542a9bc1e8b63b3d9a467"';
  s += ',"vip_order":-1,"ct":-1';
  s += ',"ep":{"v":"9.1.9-dbjg5z","te":false,"me":true';
  s += ',"ven":"Google Inc. (Intel)"';
  s += ',"ren":"ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A0) Direct3D11 vs_5_0 ps_5_0, D3D11)"';
  s += ',"fp":["scroll",0,1602,' + (now - 5000) + ',null]';
  s += ',"lp":["up",386,217,' + (now - 3000) + ',"pointerup"]';
  s += ',"em":{"ph":0,"cp":0,"ek":"11","wd":1,"nt":0,"si":0,"sc":0}';
  s += ',"tm":{"a":' + (now - 8000) + ',"b":' + (now - 7970) + ',"c":' + (now - 7960) + ',"d":0,"e":0';
  s += ',"f":' + (now - 8000) + ',"g":' + (now - 8000) + ',"h":' + (now - 8000);
  s += ',"i":' + (now - 7990) + ',"j":' + (now - 7880) + ',"k":' + (now - 7990);
  s += ',"l":' + (now - 7880) + ',"m":' + (now - 7970) + ',"n":' + (now - 7968);
  s += ',"o":' + (now - 7950) + ',"p":' + (now - 7400) + ',"q":' + (now - 7400);
  s += ',"r":' + (now - 5000) + ',"s":' + (now - 4000) + ',"t":' + (now - 4000);
  s += ',"u":' + (now - 4000) + '}';
  s += ',"dnf":"dnf","by":0}';
  s += ',"passtime":1600';
  s += ',"rp":' + JSON.stringify(rp);
  s += ',"captcha_token":"1198034057","du6o":"eyjf7nne"';
  s += '}';
  return s;
}

function sfrpBuildVerify(pic, tt, points, rp, now) {
  var s = '{';
  s += '"lang":"zh-cn","passtime":1600';
  s += ',"a":' + JSON.stringify(points.join(","));
  s += ',"pic":' + JSON.stringify(pic);
  s += ',"tt":' + JSON.stringify(tt);
  s += ',"ep":{"ca":[{"x":524,"y":209,"t":0,"dt":1819},{"x":558,"y":299,"t":0,"dt":428}';
  s += ',{"x":563,"y":95,"t":0,"dt":952},{"x":670,"y":407,"t":3,"dt":892}]';
  s += ',"v":"3.1.2","$_FG":false,"me":true';
  s += ',"tm":{"a":' + (now - 5000) + ',"b":0,"c":0,"d":0,"e":0';
  s += ',"f":' + (now - 4994) + ',"g":' + (now - 4994) + ',"h":' + (now - 4994);
  s += ',"i":' + (now - 4994) + ',"j":' + (now - 4992) + ',"k":0';
  s += ',"l":' + (now - 4990) + ',"m":' + (now - 4959) + ',"n":' + (now - 4958);
  s += ',"o":' + (now - 4952) + ',"p":' + (now - 4905) + ',"q":' + (now - 2598);
  s += ',"r":' + (now - 2598) + ',"s":' + (now - 1509) + ',"t":' + (now - 1509);
  s += ',"u":' + (now - 1509) + '}}';
  s += ',"h9s9":"1816378497"';
  s += ',"rp":' + JSON.stringify(rp);
  s += '}';
  return s;
}


/* ── 常量：GeeTest 关键字段 ─────────────────────────────── */

/* get.php 里那个超长 i 字段 */
var SFRP_I = "-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1!!-1";

/* 鼠标轨迹（已过滤为 pointer 事件；preprocess 会再取最后 300 条） */
var SFRP_MOUSE = [["move",170,514,1721639139496],["move",171,514,1721639139518],["move",172,514,1721639139564],["move",174,514,1721639139578],["move",174,514,1721639139586],["move",175,514,1721639139646],["move",178,514,1721639139651],["move",179,514,1721639139660],["move",182,514,1721639139676],["move",186,514,1721639139682],["move",190,514,1721639139690],["move",195,514,1721639139697],["move",202,514,1721639139705],["move",210,514,1721639139712],["move",218,514,1721639139719],["move",230,513,1721639139727],["move",242,512,1721639139735],["move",254,510,1721639139741],["move",263,507,1721639139749],["move",274,504,1721639139757],["move",283,503,1721639139765],["move",292,501,1721639139772],["move",302,500,1721639139779],["move",310,500,1721639139787],["move",316,499,1721639139795],["move",322,498,1721639139801],["move",326,498,1721639139810],["move",328,497,1721639139817],["move",330,497,1721639139825],["move",331,497,1721639139831],["move",332,497,1721639139839],["move",334,496,1721639139856],["move",335,496,1721639139861],["move",336,496,1721639139869],["move",338,496,1721639139886],["move",339,496,1721639139891],["move",342,495,1721639139900],["move",346,495,1721639139907],["move",350,494,1721639139916],["move",354,493,1721639139921],["move",359,493,1721639139929],["move",364,492,1721639139937],["move",370,491,1721639139946],["move",375,490,1721639139951],["move",382,489,1721639139959],["move",387,488,1721639139967],["move",394,487,1721639139975],["move",400,487,1721639139981],["move",406,486,1721639139989],["move",411,485,1721639139997],["move",415,483,1721639140006],["move",419,482,1721639140011],["move",422,481,1721639140019],["move",426,480,1721639140028],["move",427,479,1721639140041],["move",430,478,1721639140050],["move",430,477,1721639140057],["move",431,476,1721639140066],["move",431,475,1721639140072],["move",431,474,1721639140088],["move",431,472,1721639140102],["move",431,471,1721639140110],["move",431,469,1721639140118],["move",431,468,1721639140126],["move",431,466,1721639140132],["move",431,464,1721639140148],["move",431,462,1721639140156],["move",431,460,1721639140186],["move",431,459,1721639140261],["move",432,460,1721639140530],["move",432,462,1721639140538],["move",434,462,1721639140546],["move",434,463,1721639140552],["move",432,464,1721639140912],["move",429,466,1721639140920],["move",426,467,1721639140928],["move",422,470,1721639140934],["move",417,471,1721639140942],["move",413,472,1721639140950],["move",408,474,1721639140964],["move",404,475,1721639140972],["move",399,475,1721639140980],["move",395,476,1721639140988],["move",390,478,1721639140994],["move",386,478,1721639141002],["move",381,479,1721639141010],["move",376,479,1721639141018],["move",370,479,1721639141024],["move",364,479,1721639141032],["move",357,479,1721639141040],["move",352,479,1721639141048],["move",347,479,1721639141054],["move",342,479,1721639141062],["move",339,478,1721639141070],["move",336,478,1721639141078],["move",334,478,1721639141084],["move",333,478,1721639141100],["move",332,479,1721639141138],["move",331,479,1721639141152],["move",330,479,1721639141160],["move",329,480,1721639141168],["move",328,482,1721639141182],["move",327,483,1721639141198],["move",326,483,1721639141204],["move",324,484,1721639141212],["move",322,486,1721639141220],["move",319,487,1721639141228],["move",316,488,1721639141234],["move",313,491,1721639141242],["move",310,494,1721639141250],["move",306,495,1721639141258],["move",304,495,1721639141264],["move",301,498,1721639141272],["move",299,499,1721639141280],["move",297,499,1721639141288],["move",295,499,1721639141294],["move",293,499,1721639141302],["move",292,500,1721639141310],["move",291,500,1721639141324],["down",291,500,1721639141543],["up",291,500,1721639141580],["move",294,500,1721639141654],["move",299,500,1721639141662],["move",306,500,1721639141670],["move",314,499,1721639141678],["move",323,498,1721639141684],["move",334,497,1721639141692],["move",344,495,1721639141708],["move",356,493,1721639141714],["move",367,491,1721639141722],["move",378,489,1721639141730],["move",387,487,1721639141738],["move",395,485,1721639141744],["move",402,483,1721639141752],["move",407,482,1721639141760],["move",410,481,1721639141768],["move",412,480,1721639141774],["move",414,479,1721639141924],["move",415,479,1721639141932],["move",416,478,1721639141940],["move",419,477,1721639141949],["move",422,475,1721639141954],["move",426,475,1721639141962],["move",430,473,1721639141970],["move",434,472,1721639141978],["move",436,470,1721639141984],["move",440,469,1721639141992],["move",443,468,1721639142000],["move",446,467,1721639142008],["move",450,466,1721639142014],["move",450,466,1721639142022],["move",451,466,1721639142030],["move",452,466,1721639142038],["move",454,466,1721639142044],["down",454,466,1721639142082],["up",454,466,1721639142134],["move",454,467,1721639142194],["move",454,471,1721639142202],["move",451,475,1721639142210],["move",448,479,1721639142216],["move",444,483,1721639142224],["move",439,488,1721639142232],["move",434,494,1721639142240],["move",429,499,1721639142246],["move",424,503,1721639142262],["move",419,508,1721639142270],["move",415,512,1721639142276],["move",411,516,1721639142284],["move",407,520,1721639142292],["move",404,524,1721639142300],["move",402,527,1721639142306],["move",399,530,1721639142314],["move",398,531,1721639142322],["move",397,531,1721639142330],["move",396,532,1721639142336],["move",395,534,1721639142344],["move",394,535,1721639142352],["move",393,535,1721639142360],["move",392,536,1721639142366],["move",391,538,1721639142374],["move",390,539,1721639142382],["move",389,539,1721639142390],["move",387,540,1721639142396],["move",386,542,1721639142404],["move",384,543,1721639142412],["move",383,546,1721639142420],["move",381,547,1721639142426],["move",379,550,1721639142434],["move",378,551,1721639142450],["move",377,551,1721639142456],["move",376,554,1721639142464],["move",376,555,1721639142472],["move",375,556,1721639142480],["move",373,558,1721639142486],["move",372,559,1721639142495],["move",371,562,1721639142502],["move",370,563,1721639142511],["move",370,564,1721639142516],["move",369,566,1721639142524],["down",369,566,1721639142554],["up",369,566,1721639142606],["move",369,564,1721639142652],["move",369,562,1721639142661],["move",368,558,1721639142666],["move",366,554,1721639142674],["move",363,548,1721639142682],["move",359,541,1721639142690],["move",353,534,1721639142696],["move",346,524,1721639142704],["move",337,514,1721639142712],["move",328,505,1721639142720],["move",318,496,1721639142726],["move",308,487,1721639142734],["move",299,480,1721639142742],["move",291,474,1721639142750],["move",283,468,1721639142756],["move",277,464,1721639142764],["move",273,460,1721639142772],["move",270,457,1721639142780],["move",268,455,1721639142786],["move",266,453,1721639142794],["move",265,451,1721639142802],["move",264,448,1721639142816],["move",263,446,1721639142824],["move",262,444,1721639142832],["move",262,442,1721639142840],["move",261,440,1721639142846],["move",261,438,1721639142854],["move",261,436,1721639142862],["move",261,434,1721639142870],["move",261,432,1721639142876],["move",261,430,1721639142884],["move",261,428,1721639142892],["move",261,426,1721639142900],["move",261,424,1721639142906],["move",261,423,1721639142914],["move",261,421,1721639142922],["move",261,420,1721639142930],["move",261,418,1721639142936],["move",261,415,1721639142952],["move",260,414,1721639142960],["move",259,412,1721639142974],["move",258,411,1721639142982],["move",258,410,1721639142990],["move",258,407,1721639143012],["move",257,406,1721639143020],["move",256,404,1721639143034],["move",256,403,1721639143042],["move",255,402,1721639143050],["down",255,401,1721639143124],["up",255,401,1721639143192],["move",256,404,1721639143252],["move",258,410,1721639143260],["move",262,415,1721639143266],["move",266,423,1721639143274],["move",271,431,1721639143282],["move",276,439,1721639143290],["move",282,448,1721639143296],["move",286,459,1721639143304],["move",294,470,1721639143312],["move",300,482,1721639143320],["move",307,492,1721639143326],["move",314,503,1721639143334],["move",322,515,1721639143342],["move",330,523,1721639143348],["move",336,535,1721639143356],["move",344,544,1721639143372],["move",354,555,1721639143378],["move",362,563,1721639143386],["move",370,572,1721639143394],["move",375,580,1721639143402],["move",380,587,1721639143408],["move",386,595,1721639143416],["move",391,600,1721639143424],["move",396,607,1721639143433],["move",402,612,1721639143438],["move",406,619,1721639143446],["move",410,624,1721639143454],["move",415,630,1721639143462],["move",419,635,1721639143468],["move",422,640,1721639143476],["move",426,644,1721639143484],["move",430,647,1721639143492],["move",431,650,1721639143498],["move",434,651,1721639143506],["move",434,652,1721639143514],["move",435,655,1721639143522],["move",436,656,1721639143528],["move",436,658,1721639143536],["move",438,659,1721639143544],["move",438,659,1721639143552],["move",438,660,1721639143574],["move",439,660,1721639143656],["move",440,662,1721639143672],["move",442,663,1721639143678],["move",443,663,1721639143686],["move",444,664,1721639143695],["move",446,666,1721639143702],["move",446,666,1721639143708],["move",447,667,1721639143716],["move",448,667,1721639143724],["move",450,667,1721639143732],["move",450,670,1721639143746],["move",452,671,1721639143754],["move",454,672,1721639143762],["move",456,675,1721639143768],["move",458,676,1721639143776],["move",460,679,1721639143784],["move",462,680,1721639143792],["move",466,683,1721639143798],["move",467,684,1721639143806],["move",470,687,1721639143814],["move",470,688,1721639143822],["move",472,691,1721639143828],["move",474,692,1721639143836],["move",475,695,1721639143844],["move",478,696,1721639143852],["move",479,699,1721639143858],["move",482,700,1721639143866],["move",482,703,1721639143874],["move",483,703,1721639143882],["move",483,704,1721639143888],["move",483,706,1721639143912],["down",483,706,1721639143965],["focus",1721639143965],["up",483,706,1721639144024]];

/* 预计算的 (aeskey, RSA(aeskey)) 对。
   PKCS#1 v1.5 加密填充是随机的，所以密文每次不同；
   但任意一个合法密文都能被服务端解出 aeskey，固定使用即可，
   这样运行时不需要实现 RSA。 */
var SFRP_KEYS = [
  ["d6fb38ed3aaf3cba", "63fd3491771bd90e90875260a7950de5f86dcc4bd73690d98104e4bfad9796ffee7cf4e3a6c43866484d12e8dbf8cba8642417acb0d53b0f852a1244a8ea8a88ebe3c6267169e4f1205aa6cf1ee8808c51295eff610b2a7914d789a9dd100cf27b1f21744fc79375ddfcc7f6609a2cf6e189141e6f9da4557063471abbb6eb34"],
  ["0e9fe1c0b2b2fc68", "9cf0219ee4538d54fafd0c2e7d82f7f4c4b65435ea1669905ff1cfc7c9c099704db858db66478e6ef4e53c397ab7e520b8bc00a7dacf105d38a86c06d76a3680ce5eeae92c9132d60fa645a5e8d9c5b6d0b11330625eabcd7ec3a85afbd5cbcaf5648601ff8a80df67558a109a149d96ee1400f14abb2ca9c1ca7036cf958f7e"],
  ["356ee65944be4d06", "463e6a6a773ef7a4e1149a08503d8e5fe2ab874f63c5d26af0e89b71abafb3e49de52b706ec3143102aacb26158e39b210d0a1f98eed803c318da6943720baca8cc597302712979bff992e506d24e544e331effeed39b32b6371b25e394470c8c4a606c2f2eeaa3cb39041d97488f4fe762285608f5dc711906166b31f263056"],
  ["3ba4b36af1c9ff2d", "68a669b294f316a82f2aa707d9762ad4a00aeeb2e852ca94157f2a866f7a49d8ae6e2b97624dfbd11dfb67765bd0cd69213c88c8c69a7891bcf02ee4ff312a1c04629cd778b17dcf6198dd00a33d54060b293343b1069f2a9d930cd9064b718b974a8ed32d128e0d5c4e24873b1d42ac49d38e01f437d90ab920f42f4920044b"],
  ["49aa636689d9a707", "9688415e7f2c6df1b1254ee21d55b9a9ebb4a3fa1340c8a80ccd21fce6d5d989449c2cdc1f8a381056b40711e14007c07b4f7c8e8314468fa712cdfc938768ea6f2499870294851c56f83caefe4dd8c8ff2064e159cd5dd7c5dae0f1a46770894349f87edfa6feae78a66b79e8b79a49e455a1a96413b7f11bb7c8c0357310e1"],
  ["e954ee8db9498b31", "6de6837c3effdaa1b22b93ff608af982e4d4402ba9917afb13761a232dec6dd549c51ae3ad288a5da76ea6dffa92c1493d9f9730f1fce2dfd85a55d300f2c8d5080757cb75f689c7ea507715d88a05f5cd45b1af6069cfb533ca60e11436e02a6457dba6dec6aa1ca8e7819d22e02f0f82e1d9a7e6aa553a06bff7fedebd0ecc"],
  ["c2888390e1c417c4", "32fdd37527a74f8bbc1e4a1b31a05e1bc9ceec3ca788bf330dd912eb3bede95775af9637e7ab734fc78f140c1fa3834993788f0c15b1c71f268f3b9adccd5bc9118d39cd4023eb3f21b82fee9bf2f0d5dbf84cb7b7f55ad52a5b6c59e5335aa138f107004e599a25b5d66c66f24bd9797acfb1780356c06debc1d8ca58a49d86"],
  ["6def98ba72f08d3d", "6514d25733630dd2d4b48054359f1619652395267e06269c81cbded57bd77cad69a83107a2bb030cde5b9e0309d69dc0f75181c04235e678b5cacd4320e79810af93e34d02a18892ff09040534a8fb212e56fd8d2f3df454c89249677c559d0dd0882825b5c6d40e9aefb556a563da74ffda4a781887fd1ea93c40978fec6113"],
  ["d7b30de8fcaec9c5", "3546580d4fcfc1d7b8bbf4663d23aadc44bbd0eb14034c5f856454f9d19811d5403324588276cc0874546fee234aaa2375fe3807ee49330556a165b6754431bb4f65bcb8b840c65486bc7cc31ef69e02d13b31e7cd4f1de6ac3ff51b954038392174bedcf4cce1bb5bf372c658ec764402119a358bab2d5db31d198be2eb25f0"],
  ["a89ff43925254921", "7ee4fec8b9f2782883bd8cffd5778d498217fba273c84073f03996fd229b380b19f5d0604229bf96ed4a180bb3b39c4689d6c944a2d70f0dddc738cc962f7a1d9ccc8a39a0e192c6714a8d90ab83ab0351b036a57bd18e492fc897028066407dd7bb1fbc4b9cd44f10e0e34ab01b6b79d91896aa5f50bf76b0c98e79101de552"],
  ["2a8695b3224b7dbc", "96582929cba007b6c627622a2b719d025ccc7f9fed2bab7d454f61874e5a2288b210546b5de69e84aa76b18b02d30e0564dbc46231aa0872349ef72d752b5b3cf2ab4ae2728f3e760f7545a901cfa24b5adf6caf296037979153823450f3f3f8726e4d5a7a0d0dfec96adbb980d3591dae625810075aad0efa01662aa4deefb5"],
  ["0e7719e70a81d151", "bf5d550573f48fdf92ee51c9c58cbb580a0f41450dd928cf3104a81f83b153a67c463302bcbd89efd74019ca6087ab10438bc28f10ed19b8f5d8fc3015f1fa85cbeb31af2bffe42d5fb69f8cb0a638dbd84ae7f68528063658f25bf6a8ade5c66a9db461fb9f0196cb09f523a5fb1f7fa8fc90686908f742e2ca9cab567098dd"],
  ["461e75c6054db8a3", "370d28a125cc971edd8cdc843ecdd9ac4424b009685591bfe0d2a35e61eace96c7fae48462f7033b175b6269f15e99a2add12b4bf7bf0f2dcfaaaac3cd2a6c9f350bbd94265aa0b849fbd1b7caaef0c5457c896894de65f6e3db16c322affcb70b1ffdddc90733c4a2c6c58d4af4d2d7d9487d8dc198e563b04c4edfeacd6ad3"],
  ["73333d400d383e80", "4ce8f5b63678923daa894dd1e417d21363853a11b2e53e252ddc6f474816d45e8ab885c735cb964be8f0caa4999eba95945adccb29888c44c26265bd33f0c57a67e357a7aaafd8ddc0e2bdc7657ed45515dae592341a41e9a424f4a5ebd15a61f926dda523bfbfe9303722d911f269550598013772bf584559fa0994e9452a78"],
  ["8ef47356af39713d", "a531357d43480f106de2831c64f2eb449b0f7f1fc65ef1ff9a37aee645472f5e2faaa612fb362eab2f0a64f953046e0ba09c5d75508c12df4d0fa2a2f63b82d247ecb9aeaf931a812bf8fff798b49e83b1baa6d10da7b93917c629b62fec98ec7cf825a63be6c1f63c4c692686e49194b4718e0f97399dfb401e0aed60fa08b9"],
  ["f3221ae776e10cd8", "ba4b87c84feec79c0a0c34e12feec48c570dec41f14df89c5220b033d2d959014577e492d25fd7adce53008d06656688bffed47be8769a4290aaa0835386d7ebda8b6cce4813353466f0b1a2f79b0f45a57330eb5a25c6680006ff1f5893e7fca97b391de9216257e4211c12da70738dc07afc7db105c3c501102f116e925e52"],
];

/* ══════════════════════════════════════════════════════════
   网络层：自带 Cookie 罐
   AirScript 的 HTTP 不保证跨请求保持 Cookie，所以这里手动管理，
   把 Set-Cookie 收下来，之后显式用 Cookie 头发回去。
   ══════════════════════════════════════════════════════════ */

var SFRP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
              "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

var SFRP_JAR = {};

function sfrpLog(msg) {
  console.log(msg);
}

function sfrpSleep(ms) {
  try {
    Time.sleep(ms);
  } catch (e) {
    var t = Date.now();
    while (Date.now() - t <= ms) { /* busy wait */ }
  }
}

function sfrpJarReset() {
  SFRP_JAR = {};
}

function sfrpCookieHeader() {
  var parts = [];
  for (var k in SFRP_JAR) {
    if (Object.prototype.hasOwnProperty.call(SFRP_JAR, k)) {
      parts.push(k + "=" + SFRP_JAR[k]);
    }
  }
  return parts.join("; ");
}

/* 从响应里收集 Set-Cookie，兼容多种返回形态 */
function sfrpAbsorbCookies(resp) {
  if (!resp) return;
  var vals = [];
  try {
    if (typeof resp.header === "function") {
      var one = resp.header("set-cookie");
      if (one) vals.push(one);
    }
  } catch (e) { /* ignore */ }

  var h = resp.headers;
  if (h) {
    var names = ["set-cookie", "Set-Cookie", "SET-COOKIE"];
    for (var i = 0; i < names.length; i++) {
      var v = null;
      try { v = h[names[i]]; } catch (e2) { v = null; }
      if (v === null || v === undefined) {
        try { v = h.get ? h.get(names[i]) : null; } catch (e3) { v = null; }
      }
      if (!v) continue;
      if (typeof v === "string") vals.push(v);
      else if (typeof v.length === "number") {
        for (var j = 0; j < v.length; j++) vals.push(String(v[j]));
      }
    }
  }

  for (var n = 0; n < vals.length; n++) {
    var raw = String(vals[n]);
    // 一个头里可能塞了多条
    var chunks = raw.split(/,(?=[^;=]+=)/);
    for (var m = 0; m < chunks.length; m++) {
      var kv = chunks[m].split(";")[0];
      var eq = kv.indexOf("=");
      if (eq <= 0) continue;
      var name = kv.substring(0, eq).trim();
      var val = kv.substring(eq + 1).trim();
      if (!name) continue;
      SFRP_JAR[name] = val;
    }
  }
}

function sfrpHeaders(extra) {
  var base = {
    "user-agent": SFRP_UA,
    "accept": "application/json, text/plain, */*",
    "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
  };
  var ck = sfrpCookieHeader();
  if (ck) base["cookie"] = ck;
  if (extra) {
    for (var k in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, k)) base[k] = extra[k];
    }
  }
  return base;
}

function sfrpRespText(resp) {
  if (!resp) return "";
  try {
    if (typeof resp.text === "function") return String(resp.text());
  } catch (e) { /* fall through */ }
  try { return String(resp.body); } catch (e2) { return ""; }
}

function sfrpRespStatus(resp) {
  if (!resp) return 0;
  var s = resp.status;
  if (s === undefined || s === null) s = resp.statusCode;
  return Number(s) || 0;
}

function sfrpHdr(resp, name) {
  try {
    var h = resp.headers;
    if (!h) return null;
    if (h[name]) return h[name];
    if (h.get) {
      var v = h.get(name);
      if (v) return v;
    }
    var lower = name.toLowerCase();
    for (var k in h) {
      if (String(k).toLowerCase() === lower) return h[k];
    }
  } catch (e) { /* ignore */ }
  return null;
}

/* 单次 GET（不自动跟重定向时，由调用方循环） */
function sfrpRawGet(url, extraHeaders) {
  var resp = HTTP.get(url, { headers: sfrpHeaders(extraHeaders) });
  sfrpAbsorbCookies(resp);
  return resp;
}

function sfrpRawPost(url, body, extraHeaders) {
  var resp = HTTP.post(url, body, { headers: sfrpHeaders(extraHeaders) });
  sfrpAbsorbCookies(resp);
  return resp;
}

/* 手动跟随重定向，确保每一跳的 Set-Cookie 都被收下 */
function sfrpGet(url, referer, extraHeaders) {
  var hdrs = extraHeaders ? extraHeaders : {};
  if (referer) hdrs["referer"] = referer;
  var resp = sfrpRawGet(url, hdrs);
  var hops = 0;
  while (hops < 8) {
    var st = sfrpRespStatus(resp);
    if (st < 300 || st >= 400) break;
    var loc = sfrpHdr(resp, "location");
    if (!loc) break;
    var next = sfrpResolve(String(resp.__url || url), String(loc));
    sfrpLog("    ↪ " + st + " → " + next);
    resp = sfrpRawGet(next, { "referer": String(url) });
    hops += 1;
  }
  return resp;
}

function sfrpResolve(base, loc) {
  if (/^https?:\/\//i.test(loc)) return loc;
  var m = base.match(/^(https?:\/\/[^\/]+)/i);
  var origin = m ? m[1] : "";
  if (loc.charAt(0) === "/") return origin + loc;
  return origin + "/" + loc;
}

/* 严格百分号编码（对齐 Python urlencode：只保留字母数字和 -_.~） */
function sfrpQuote(str) {
  var s = String(str), out = "";
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    var code = s.charCodeAt(i);
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        ch === "-" || ch === "_" || ch === "." || ch === "~") {
      out += ch;
    } else {
      var bytes = sfrpUtf8(ch);
      for (var b = 0; b < bytes.length; b++) {
        var hex = bytes[b].toString(16).toUpperCase();
        out += "%" + (hex.length < 2 ? "0" + hex : hex);
      }
    }
  }
  return out;
}

function sfrpForm(obj) {
  var parts = [];
  for (var k in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, k)) {
      parts.push(sfrpQuote(k) + "=" + sfrpQuote(obj[k]));
    }
  }
  return parts.join("&");
}

/* 解析 JSONP: cb({...}) */
function sfrpJsonp(text) {
  var s = String(text);
  var l = s.indexOf("(");
  var r = s.lastIndexOf(")");
  if (l >= 0 && r > l) return JSON.parse(s.substring(l + 1, r));
  return JSON.parse(s);
}

function sfrpNow() {
  return new Date().getTime();
}

function sfrpCallback() {
  return "geetest_" + sfrpNow();
}

/* ══════════════════════════════════════════════════════════
   GeeTest v3 流程
   ══════════════════════════════════════════════════════════ */

var SFRP_GEETEST_REFERER = "https://openid.13a.com/";

/*
 * 跑完 gettype → get.php → ajax.php，拿到 validate。
 * 若服务端要求点选九宫格，这里返回 {needClick:true} 交给上层报错，
 * 因为 AirScript 环境不适合做图像识别。
 */
function sfrpGeeTest(gt, challenge, referer) {
  var ref = referer || SFRP_GEETEST_REFERER;
  var key = SFRP_KEYS[Math.floor(Math.random() * SFRP_KEYS.length)];
  var aeskey = key[0], encKey = key[1];

  // 1) gettype
  var u1 = "https://api.geetest.com/gettype.php?gt=" + sfrpQuote(gt) +
           "&callback=" + sfrpCallback();
  var t = sfrpJsonp(sfrpRespText(sfrpRawGet(u1, { "referer": ref })));
  if (!t || !t.data) throw new Error("gettype 失败: " + JSON.stringify(t).substring(0, 120));

  // 2) get.php —— 取 c / s（w 末尾拼上预计算好的 RSA 密文）
  var plain = sfrpBuildGetCs(gt, challenge, t.data, SFRP_I);
  var w1 = sfrpEncode(sfrpAesCbc(plain, aeskey)) + encKey;
  var u2 = "https://api.geetest.com/get.php?gt=" + sfrpQuote(gt) +
           "&challenge=" + sfrpQuote(challenge) +
           "&lang=zh-cn&pt=0&client_type=web&callback=" + sfrpCallback() +
           "&w=" + sfrpQuote(w1);
  var csResp = sfrpJsonp(sfrpRespText(sfrpRawGet(u2, { "referer": ref })));
  if (!csResp || !csResp.data || !csResp.data.c) {
    throw new Error("get.php 失败: " + JSON.stringify(csResp).substring(0, 120));
  }
  var cList = csResp.data.c;
  var sVal = csResp.data.s;
  var ajaxHost = "https://api.geevisit.com";
  if (csResp.data.api_server) {
    ajaxHost = String(csResp.data.api_server).replace(/^https?:\/\//, "");
    ajaxHost = "https://" + ajaxHost;
  }

  // 3) ajax.php
  var ttRaw = sfrpEncodeMousePath(SFRP_MOUSE, cList, sVal);
  var tt = sfrpTransform(ttRaw, cList, sVal);
  var rp = sfrpMd5(gt + challenge + sVal);
  var now = sfrpNow();
  var plain2 = sfrpBuildAjax(tt, rp, now);
  var w2 = sfrpEncode(sfrpAesCbc(plain2, aeskey));
  var u3 = ajaxHost + "/ajax.php?gt=" + sfrpQuote(gt) +
           "&challenge=" + sfrpQuote(challenge) +
           "&lang=zh-cn&pt=0&client_type=web&callback=" + sfrpCallback() +
           "&w=" + sfrpQuote(w2);
  var ajaxResp = sfrpJsonp(sfrpRespText(sfrpRawGet(u3, { "referer": ref })));
  var d = (ajaxResp && ajaxResp.data) ? ajaxResp.data : {};

  if (d.result === "success" && d.validate) {
    return { validate: d.validate };
  }
  if (d.result === "click") {
    return { needClick: true, raw: ajaxResp };
  }
  return { needClick: true, raw: ajaxResp,
           reason: JSON.stringify(ajaxResp).substring(0, 200) };
}

/* ══════════════════════════════════════════════════════════
   SakuraFrp 业务：登录 → 签到 → 校验
   ══════════════════════════════════════════════════════════ */

var SFRP_NATFRP = "https://www.natfrp.com";
var SFRP_OPENID = "https://openid.13a.com";

function sfrpUserInfo() {
  var r = sfrpGet(SFRP_NATFRP + "/cgi/v4/user/info", SFRP_NATFRP + "/user/");
  var txt = sfrpRespText(r);
  var info;
  try { info = JSON.parse(txt); } catch (e) {
    throw new Error("读取账号信息失败(HTTP " + sfrpRespStatus(r) + "): " + txt.substring(0, 120));
  }
  if (info && (info.code === 401 || info.msg === "访问密钥无效")) {
    throw new Error("登录态无效: " + (info.msg || ""));
  }
  return info;
}

/* 登录，成功后 Cookie 罐里就有 natfrp 会话 */
function sfrpLogin(user, pass) {
  sfrpJarReset();

  // 1) 预热：natfrp → oauth/authorize → openid 登录页
  sfrpGet(SFRP_NATFRP + "/cgi/user/login", SFRP_NATFRP + "/user/");

  // 2) 拿登录用的 GeeTest 配置
  var rr = sfrpRawGet(SFRP_OPENID + "/cgi/captcha?login", {
    "referer": SFRP_OPENID + "/login",
    "x-requested-with": "XMLHttpRequest",
  });
  var cfgText = sfrpRespText(rr);
  var cfg;
  try { cfg = JSON.parse(cfgText); } catch (e) {
    throw new Error("取登录验证码失败: " + cfgText.substring(0, 120));
  }
  if (!cfg.success || !cfg.message) {
    throw new Error("取登录验证码被拒: " + JSON.stringify(cfg).substring(0, 150));
  }
  var gt = cfg.message.gt, ch = cfg.message.challenge;
  sfrpLog("    gt=" + String(gt).substring(0, 12) + "... challenge=" + String(ch).substring(0, 12) + "...");

  // 3) 过验证码
  var g = sfrpGeeTest(gt, ch, SFRP_OPENID + "/");
  if (!g.validate) {
    throw new Error("登录验证码未通过" + (g.needClick ? "（服务端要求点选九宫格，需人工或接视觉模型）" : ""));
  }
  sfrpLog("    ✓ 验证码通过");

  // 4) 提交登录
  var body = sfrpForm({
    "username": user,
    "password": pass,
    "geetest_id": ch,
    "geetest_challenge": ch,
    "geetest_validate": g.validate,
    "geetest_seccode": g.validate + "|jordan",
  });
  var lr = sfrpRawPost(SFRP_OPENID + "/cgi/password/login", body, {
    "referer": SFRP_OPENID + "/login",
    "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
    "x-requested-with": "XMLHttpRequest",
  });
  var lrText = sfrpRespText(lr);
  var lrJson = null;
  try { lrJson = JSON.parse(lrText); } catch (e) { lrJson = null; }
  if (lrJson && lrJson.success === false) {
    throw new Error("账号或密码错误: " + (lrJson.message || ""));
  }

  // 5) OpenID → natfrp 桥接
  sfrpGet(SFRP_OPENID + "/redirect", SFRP_OPENID + "/login");

  // 6) 校验登录态
  var info = sfrpUserInfo();
  if (!info || (info.id === undefined && info.name === undefined)) {
    throw new Error("登录未生效: " + JSON.stringify(info).substring(0, 150));
  }
  return info;
}

/* 签到，返回 {already, signed, days, traffic, sign}
   traffic 语义因返回而异，这里只做展示用 */
function sfrpDoSign() {
  var info = sfrpUserInfo();
  var sign = info.sign || {};
  if (sign.signed === true) {
    return { already: true, signed: true, days: sign.days, info: info };
  }

  // 取签到的 GeeTest 配置
  var r = sfrpGet(SFRP_NATFRP + "/cgi/v4/user/sign?gt", SFRP_NATFRP + "/user/");
  var txt = sfrpRespText(r);
  var cfg = null;
  try { cfg = JSON.parse(txt); } catch (e) {
    var l = txt.indexOf("("), rt = txt.lastIndexOf(")");
    if (l >= 0 && rt > l) cfg = JSON.parse(txt.substring(l + 1, rt));
  }
  if (!cfg || !cfg.gt) {
    throw new Error("取签到验证码失败: " + txt.substring(0, 120));
  }

  var g = sfrpGeeTest(cfg.gt, cfg.challenge, SFRP_NATFRP + "/user/");
  if (!g.validate) {
    throw new Error("签到验证码未通过" + (g.needClick ? "（服务端要求点选九宫格）" : "") +
                    (g.reason ? " " + g.reason : ""));
  }

  var body = sfrpForm({
    "geetest_challenge": cfg.challenge,
    "geetest_validate": g.validate,
    "geetest_seccode": g.validate + "|jordan",
  });
  var sr = sfrpRawPost(SFRP_NATFRP + "/cgi/v4/user/sign", body, {
    "referer": SFRP_NATFRP + "/user/",
    "content-type": "application/x-www-form-urlencoded",
  });
  var signResp = sfrpRespText(sr);

  // 以服务端最终状态为准
  var after = sfrpUserInfo();
  var s2 = after.sign || {};
  return {
    already: false,
    signed: s2.signed === true,
    days: s2.days,
    signResp: signResp.substring(0, 200),
    info: after,
  };
}

/* 组装给人看的结果行 */
function sfrpFormatResult(res) {
  if (res.error) {
    return "❌ 签到失败 " + res.error;
  }
  if (res.already) {
    return "✅ 今日已签到 连续 " + (res.days === undefined ? "?" : res.days) + " 天";
  }
  if (res.signed) {
    var extra = "";
    var t = res.info && res.info.traffic;
    if (t !== undefined && t !== null) extra = " 流量 " + t;
    return "🎉 签到成功" + extra + " 连续 " + (res.days === undefined ? "?" : res.days) + " 天";
  }
  return "❌ 签到未生效 " + (res.signResp ? "[" + res.signResp + "]" : "");
}

/* ══════════════════════════════════════════════════════════
   框架对接：表格读取 / 消息汇总 / 结果回写
   列约定：A=账号  B=是否执行  C=账号名称(可选)  D=密码
   ══════════════════════════════════════════════════════════ */

var sheetNameSubConfig = "sakurafrp";
var pushHeader = "【樱花映射】";
var sheetNameConfig = "CONFIG";
var sheetNamePush = "PUSH";
var sheetNameEmail = "EMAIL";
var flagSubConfig = 0;
var flagConfig = 0;
var flagPush = 0;
var line = 21;
var message = "";
var messageArray = [];
var messageOnlyError = 0;
var messageNickname = 0;
var messageHeader = [];
var messagePushHeader = pushHeader;
var version = 1;

var SFRP_EXPECT_AES = "947c9db723469f18a8c0762b036ec6a42fe2573c2b0f5ff64c59b00d0d757b7d";

function sfrpHex(bytes) {
  var out = "";
  for (var i = 0; i < bytes.length; i++) {
    var h = (bytes[i] & 0xff).toString(16);
    out += h.length < 2 ? "0" + h : h;
  }
  return out;
}

function checkVesion() {
  try {
    var temp = Application.Range("A1").Text;
    Application.Range("A1").Value = temp;
    console.log("😶‍🌫️ airscript 1.0");
    version = 1;
  } catch (e) {
    console.log("😶‍🌫️ airscript 2.0");
    version = 2;
  }
}

function sfrpActivateSheet(name) {
  try {
    var sheet = Application.Sheets.Item(name);
    sheet.Activate();
    console.log("🥚 激活工作表：" + sheet.Name);
    return 1;
  } catch (e) {
    console.log("🍳 工作表不存在：" + name);
    return 0;
  }
}

function sfrpCell(col, row) {
  return Application.Range(col + row).Text;
}

function sfrpWriteCell(col, row, val) {
  if (version === 1) Application.Range(col + row).Value = val;
  else Application.Range(col + row).Value2 = val;
}

function sfrpToday() {
  var d = new Date();
  return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate();
}

/* 结果写入 CONFIG 表对应行（F=时间 G=消息），不影响其它脚本行 */
function sfrpWriteQueue(msg) {
  if (!sfrpActivateSheet(sheetNameConfig)) return;
  for (var i = 2; i <= 100; i++) {
    var name = version === 1 ? Application.Range("A" + i).Value
                             : Application.Range("A" + i).Value2;
    if (name === sheetNameSubConfig) {
      sfrpWriteCell("F", i, sfrpToday());
      sfrpWriteCell("G", i, msg);
      console.log("✨ 结果已写入 CONFIG 第 " + i + " 行");
      return;
    }
  }
}

function sfrpPush(msg) {
  if (!msg) { console.log("🍳 消息为空，不推送"); return; }
  console.log("✨✨✨✨✨✨✨✨✨✨✨✨✨✨");
  console.log(msg);
  console.log("✨✨✨✨✨✨✨✨✨✨✨✨✨✨");
  sfrpWriteQueue(msg);
}

function sfrpMergeMessage() {
  var out = "";
  for (var i = 0; i < messageArray.length; i++) {
    if (messageArray[i] !== "" && messageArray[i] !== null &&
        messageArray[i] !== undefined) {
      out += "\n" + (messageHeader[i] || "") + messageArray[i];
    }
  }
  return out;
}

/* 单个账号 */
function sfrpExecHandle(user, pass, pos) {
  var idx = pos - 2;
  messageHeader[idx] = "";
  if (messageNickname === 1) {
    var nick = sfrpCell("C", pos);
    messageHeader[idx] = "👨‍🚀 " + (nick === "" ? "单元格A" + pos : nick) + " ";
  }

  var success = "", fail = "";

  if (!user || !pass) {
    fail = "⚠️ 未填写账号或密码（A 列账号、D 列密码）";
    console.log(fail);
    messageArray[idx] = messageOnlyError === 1 ? fail : fail;
    return;
  }

  try {
    sfrpLog("  → 登录 " + user);
    var info = sfrpLogin(user, pass);
    sfrpLog("    ✓ 登录成功: " + (info.name || info.id || "?"));

    var res = sfrpDoSign();
    var lineText = sfrpFormatResult(res);
    if (res.signed) success = lineText;
    else fail = lineText;
  } catch (e) {
    fail = "❌ 签到失败 " + (e && e.message ? e.message : e);
    console.log("    异常: " + fail);
  }

  sfrpSleep(1500);
  messageArray[idx] = messageOnlyError === 1 ? fail : (fail + (fail && success ? " " : "") + success);
  if (!messageArray[idx]) messageArray[idx] = "";
  console.log(messageArray[idx]);
}

/* 无配置时跑自检：验证加密、网络、验证码链路 */
function sfrpSelfTest() {
  console.log("═══ 樱花签到 自检 ═══");

  var aes = sfrpHex(sfrpAesCbc('{"a":1,"b":"中文"}', "0123456789abcdef"));
  console.log("AES-128-CBC : " + aes);
  console.log("期望        : " + SFRP_EXPECT_AES);
  console.log(aes === SFRP_EXPECT_AES ? "✅ AES 实现正确" : "❌ AES 实现不一致");

  console.log("MD5(abc)    : " + sfrpMd5("abc") + " (期望 900150983cd24fb0d6963f7d28e17f72)");
  console.log("编码测试    : " + sfrpEncode([0, 1, 2, 250, 251, 252, 253, 254, 255, 65, 66]) + " (期望 AAEC6()89)7)hAo.)");

  try {
    console.log("── 探测网络 ──");
    var r = sfrpRawGet("https://openid.13a.com/cgi/captcha?login", {
      "referer": "https://openid.13a.com/login",
      "x-requested-with": "XMLHttpRequest",
    });
    console.log("HTTP " + sfrpRespStatus(r) + "  Cookie数=" + (sfrpCookieHeader() ? sfrpCookieHeader().split(";").length : 0));
    var cfg = JSON.parse(sfrpRespText(r));
    console.log("gt=" + String(cfg.message.gt).substring(0, 12) + "...");

    console.log("── 跑 GeeTest ──");
    var g = sfrpGeeTest(cfg.message.gt, cfg.message.challenge, "https://openid.13a.com/");
    if (g.validate) {
      console.log("✅ 验证码免识别通过, validate=" + g.validate);
      console.log("结论：AirScript 环境可用，填上账号密码即可签到");
    } else {
      console.log("⚠️ 服务端要求点选九宫格，需要视觉模型才能过：" + (g.reason || ""));
    }
  } catch (e) {
    console.log("❌ 自检失败: " + (e && e.message ? e.message : e));
  }
}

/* ── 入口 ── */
function sfrpMain() {
  checkVesion();

  // CONFIG：只读本脚本那行的两个开关
  if (sfrpActivateSheet(sheetNameConfig)) {
    for (var i = 2; i <= 100; i++) {
      var name = sfrpCell("A", i);
      if (name === "") break;
      if (name === sheetNameSubConfig) {
        if (sfrpCell("C", i) === "是") { messageOnlyError = 1; console.log("🍳 只推送失败消息"); }
        if (sfrpCell("D", i) === "是") { messageNickname = 1; console.log("🍳 推送昵称"); }
        break;
      }
    }
  }

  flagSubConfig = sfrpActivateSheet(sheetNameSubConfig);
  if (!flagSubConfig) {
    console.log("⚠️ 没有 " + sheetNameSubConfig + " 工作表，进入自检模式");
    sfrpSelfTest();
    return;
  }

  var rows = 0;
  for (var r = 2; r <= line; r++) {
    var user = sfrpCell("A", r);
    var exec = sfrpCell("B", r);
    if (user === "") break;
    if (exec !== "是") continue;
    rows += 1;
    console.log("🧑 执行第 " + r + " 行: " + user);
    sfrpExecHandle(user, sfrpCell("D", r), r);
  }

  if (rows === 0) {
    console.log("⚠️ 没有勾选任何账号（B 列填「是」），进入自检模式");
    sfrpSelfTest();
    return;
  }

  sfrpPush(sfrpMergeMessage());
}

sfrpMain();
