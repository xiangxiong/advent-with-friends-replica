# Advent With Friends Replica

独立的 Advent With Friends 复刻项目，保留公开页面的视觉、礼物 SVG、主题、日历交互和四款小游戏；日历、便签、评论、工单和排行榜使用自己的 Cloudflare D1 数据库。

## 本地开发

```sh
npm ci
npm run dev -- --port 5178 --hostname 127.0.0.1
```

数据库首次运行前需要应用 `drizzle/` 中的迁移。先 `npm run build`，再执行：

```sh
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_sudden_master_chief.sql
```

`npm run start -- --port 5179` 可预览构建后的 Worker。Sites 发布会自动应用正式数据库迁移，本地预览和正式数据相互独立。

## 已实现

- 27 个公开页面、24 格日历、6 种主题、8 种贴纸、10 种包装。
- 匿名创建与持久化、朋友填写、最多 3 门、200 字符便签、日历代码与分享链接。
- 按访客时区逐日解锁、主人密码与私有链接恢复、隐藏或删除便签、删除日历。
- 1080×1920 故事图片、日历提醒 ICS、收藏日历列表。
- Gift Catch、Ornament Pop、Stocking Match、Merry Words，游戏进度和排行榜。
- 独立评论、回复、点赞及当前浏览器的私有帮助工单。

## 服务边界

真实支付、Google 登录、AI 歌曲生成、邮件和 Web Push 未配置，相关入口会明确提示，测试不会扣款或发送邮件。购买余额为零，免费游戏赚取的雪花按原前端逻辑工作。原站的广告、追踪和商户 SDK 不会加载，所有日历与便签 API 均指向本部署。

公开日历名称不作为主人凭据；恢复需要创建时的密码、私有 owner link 或已设置的安全答案。主人未到日期和其他访客收到的便签响应均不含正文。

## 验证与证据

- `analysis/rea-evidence.json`：REA 原站页面、脚本与截图证据。
- `analysis/visual-comparison.json`：1440×913 首屏像素比较，通道阈值 24 下差异约 0.8%，包含动画和部署域名差异；不代表全部页面的相似度。
- `analysis/http-route-check.json`：公开页面及本地资源检查。
- `analysis/browser-core-validation.json`、`analysis/extras-validation.json`、小游戏测试报告：浏览器及独立数据接口验收。

后端测试：`node --experimental-transform-types --test tests/replica-api.test.mjs`。
本地 HTTP 接口测试：`node tests/extras.integration.mjs`。
浏览器测试需要提供 `PLAYWRIGHT_CORE_PATH`，以及可选的 `CHROME_PATH`，然后运行 `node tests/browser-core.cjs`。

公开前端和素材来源记录于 `analysis/public-source-manifest.json` 与 `analysis/mirror-assets.json`。此项目是独立复刻，与原站运营者没有隶属关系，未导入真实访客的日历、便签或评论。
