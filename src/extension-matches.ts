// Match the forum before document_start: even the standalone font and KaTeX
// sheets would otherwise be injected into independent CC98 and WebVPN apps.
const forumMount =
  "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d22433310830079bab";
export const CC98_MATCHES = [
  "*://www.cc98.org/*",
  "*://cc98.org/*",
  "https://www-cc98-org-s.webvpn.zju.edu.cn/*",
  forumMount,
  forumMount + "?*",
  forumMount + "/*"
];

export const CC98_EXCLUDE_MATCHES = [
  "*://account.cc98.org/*",
  "https://openid.cc98.org/*",
  "*://*.webvpn.zju.edu.cn/*/connect/authorize*",
  "*://*.webvpn.zju.edu.cn/*/Account/LogOn*",
  "*://*.webvpn.zju.edu.cn/*/PassKey/LogOn*"
];

export const WEBVPN_MATCHES = ["*://*.webvpn.zju.edu.cn/*"];
