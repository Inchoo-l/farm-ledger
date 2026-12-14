"use strict";
// 操作の記録の送り先（AIを登録していない端末用）。
// GitHub には空のまま置く。公開するとき（Cloudflare の Workers Builds）に、ビルド変数 OPLOG_URL の値で
// tools/build-site.mjs がこのファイルを書き換える（PCの宛先を GitHub に載せないため）
const OPLOG_PUBLIC_URL="";
