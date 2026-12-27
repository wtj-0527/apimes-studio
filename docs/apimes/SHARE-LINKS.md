# 分享链接直接打开 APIMes

点 `https://share.apimes.com/bots/share/<id>`，装了 App 就直接进这个 bot 的审核页，没装就留在网页。
App 端已在本仓库实现；网站端（apimes 仓库、nginx、DNS）和苹果后台还要按下文配置，缺任何一项都不会生效。

## 为什么以前要手点（2026-12-27 查证）

1. App 没有声明域名：iOS 没有 Associated Domains，安卓没有 https 的 App Links，系统不知道这个网址归 APIMes。
2. 网站没有放验证文件：`share.apimes.com` 的 `/.well-known/apple-app-site-association` 和 `/.well-known/assetlinks.json` 都是 404，苹果 CDN 也返回 `SWCERR00101 Bad HTTP Response: 404`。
3. 手机 App 不认识分享链接：网页按钮打开的 `apimes-studio://bots/share/<id>` 没有对应页面，点了也到不了内容。

## App 端

- `mobile/app.json`：`share.apimes.com` 和 `open.apimes.com`，只认 `/bots/share/`。
- `bot-link-target.ts` 识别链接，`BotShareLinkSheet` 打开「从链接创建」并直接读取审核内容。没配对电脑、电脑离线或版本太旧时会说明原因。
- 技能只能在电脑上安装，成果页本来就是网页，所以 `/skills/share/` 和 `/a/` 不进 App。手机收到 `apimes-studio://skills/share/<id>` 时提示去电脑上打开。

## 上线顺序

顺序不能反：iOS 和安卓（14 及更早）只在安装或更新 App 时读取验证文件。

1. **苹果后台**：给 App ID `com.apimes.studio` 开启 Associated Domains，重新生成 App Store 描述文件。没做这步，`verify_share_profiles` 会在构建前报错停下。
2. **DNS**：新增 `open.apimes.com`，指向与 `share.apimes.com` 相同的服务，带有效证书。
3. **两个域名都放下面两个文件**：HTTPS 直接返回 200 和 `application/json`，不跳转、不要登录、不走人机验证。
4. 用下文命令检查，苹果 CDN 能取到新文件后再发布新版 App。
5. 更新分享网页。

`/.well-known/apple-app-site-association`（没有扩展名）：

```json
{
  "applinks": {
    "details": [
      {
        "appIDs": ["JKJJ2392HQ.com.apimes.studio"],
        "components": [{ "/": "/bots/share/*" }]
      }
    ]
  }
}
```

`JKJJ2392HQ` 取自正式版 Mac 应用的签名。iOS 用同名的 `APPLE_TEAM_ID` 密钥，配置前请在苹果后台核对 App ID 前缀。

`/.well-known/assetlinks.json`：

```json
[
  {
    "relation": ["delegate_permission/common.handle_all_urls"],
    "target": {
      "namespace": "android_app",
      "package_name": "com.apimes.studio",
      "sha256_cert_fingerprints": [
        "62:D1:0E:D2:F7:C3:24:D8:D3:04:3F:6F:3C:B4:1B:B5:C6:25:67:AD:20:84:53:ED:E2:75:D7:9A:40:C9:7A:58"
      ]
    }
  }
]
```

指纹取自公开的 `download.apimes.com/android/latest.json`。从 Google Play 安装的版本如果由 Play 重新签名，要把 Play Console「应用签名」里的指纹也加进来。安卓 11 及更早要求两个域名都通过验证，否则一个都不生效。

nginx（两个域名的 server 块都加）：

```nginx
location = /.well-known/apple-app-site-association {
    default_type application/json;
    alias /etc/nginx/apimes-app-links/apple-app-site-association;
}
location = /.well-known/assetlinks.json {
    default_type application/json;
    alias /etc/nginx/apimes-app-links/assetlinks.json;
}
```

检查：

```sh
for h in share open; do
  curl -si https://$h.apimes.com/.well-known/apple-app-site-association
  curl -si https://$h.apimes.com/.well-known/assetlinks.json
  curl -si https://app-site-association.cdn-apple.com/a/v1/$h.apimes.com
done
adb shell pm get-app-links com.apimes.studio   # 两个域名都应是 verified
```

## 分享网页（apimes 仓库 `studioshare/bots.go`、`http.go`）

- **手机上的 bot 页**：按钮「在 APIMes 中打开」指向 `https://open.apimes.com/bots/share/<id>`，不再用 `apimes-studio://`。装了 App 就直接进入；没装会打开同一地址的网页，写「还没有安装 APIMes？」并给出下载入口。这样不弹错误框，也不来回跳。
- **微信里**（User-Agent 含 `MicroMessenger`）：按钮换成「点右上角 ···，选择在浏览器打开」。
- **手机上的技能页**：不放打开按钮，写「请在电脑上打开此链接安装技能」。
- **电脑上**：继续用 `apimes-studio://`。
- 名称统一写 APIMes，按 `Accept-Language` 显示简体、繁体或英文，不再中英混排。
- 不要自动跳转，也不要用定时器猜有没有装 App。

## 各个入口的表现（配置全部上线后）

| 从哪里点开                         | iPhone                                             | 安卓                          |
| ---------------------------------- | -------------------------------------------------- | ----------------------------- |
| 信息、备忘录、邮件等系统 App       | 直接进 App                                         | 直接进 App（12 起须通过验证） |
| Safari / Chrome 里别的网站上的链接 | 直接进 App；其他浏览器由它自己决定                 | 多数直接进 App，由浏览器决定  |
| 在地址栏输入或粘贴                 | 苹果规定不进 App，Safari 顶部会显示打开横幅        | 留在网页                      |
| 分享网页自己的按钮                 | 通过 `open.apimes.com` 进 App                      | 同左                          |
| 微信聊天里点链接                   | 留在微信自带的网页里，要选「在浏览器打开」再点按钮 | 同左                          |
| 其他 App 自带的网页窗口            | 由那个 App 决定，多数留在网页                      | 同左                          |

用户在 iPhone 上选过「在 Safari 中打开」后，系统会记住；长按链接选「在 APIMes 中打开」可以改回来。

微信内一键打开只有官方的 `wx-open-launch-app` 标签：需要已认证的服务号、在微信开放平台关联 App、域名加入 JS 接口安全域名，安卓 App 还要接入微信 OpenSDK。本次没有做。

依据：苹果 [TN3155](https://developer.apple.com/documentation/technotes/tn3155-debugging-universal-links)、安卓 [App Links 验证](https://developer.android.com/training/app-links/verify-applinks)、微信 [开放标签](https://developers.weixin.qq.com/doc/service/guide/h5/opentag.html)。微信和其他 App 的表现来自平台规则和通行做法，上线后要用真机逐项确认。
