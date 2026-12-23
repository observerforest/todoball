# TodoBall 发布说明与隐私文案

隐私、权利、第三方服务和使用说明以官网为准。这里保留安装包中的中英文版本和供官网联调的八份静态 JSON。生成文件不会部署官网。版本与更新、Apache 许可原文和第三方许可始终随安装包分发。

生效日期：2026-12-08

| 文档 | 中文 | English | 官网静态数据 |
| --- | --- | --- | --- |
| 隐私说明 | [中文](privacy.zh.md) | [English](privacy.en.md) | [中文](privacy.zh.json) · [English](privacy.en.json) |
| 数据与用户权利 | [中文](rights.zh.md) | [English](rights.en.md) | [中文](rights.zh.json) · [English](rights.en.json) |
| 第三方服务 | [中文](services.zh.md) | [English](services.en.md) | [中文](services.zh.json) · [English](services.en.json) |
| 使用与开源 | [中文](terms.zh.md) | [English](terms.en.md) | [中文](terms.zh.json) · [English](terms.en.json) |
| 版本与更新 | [中文](updates.zh.md) | [English](updates.en.md) | 随包 |

项目代码采用 [Apache License 2.0](../../LICENSE)。第三方依赖保留各自许可；不要把“第三方数据服务”与“第三方开源代码声明”混为一份清单。

## 官网联调

官网页面和 JSON 应使用同一份内容。客户端只在用户打开相应说明时发起一次 HTTPS GET，请求 `https://todoball.com/legal/<文档>.<语言>.json`。文档只允许 `privacy`、`rights`、`services`、`terms`，语言只允许 `zh` 和 `en`。请求没有查询参数和正文。官网和托管服务能看到请求地址和常规网络信息。客户端不发送待办、个人约定或本地路径。

响应须为 HTTP 200 和 `application/json`，UTF-8 编码，含空白在内不超过 64 KiB。不跟随重定向，不自动重试。连接限时 3 秒，整个请求限时 6 秒。

| 字段 | 约定 |
| --- | --- |
| `version` | 有效日历日期，格式为 `YYYY-MM-DD`。新的重要变更必须使用更晚的版本。版本日期与政策生效日期各自维护。 |
| `important` | 布尔值。影响数据种类、用途、接收方、存放地区、保存时间或用户选择时标为 `true`。 |
| `title`、`summary` | 标题最多 80 个字符，摘要最多 4096 个字符。 |
| `sections` | 1 至 32 节。每节包含最长 160 个字符的 `title` 和 `paragraphs` 或 `items` 其中之一。两种列表均为 1 至 32 条，每条最多 4096 个字符。 |

每个字段都必须提供，不接受额外字段。文字不能为空、全为空白或包含空字符，按 Unicode 码点计数。客户端以纯文本显示，不执行 HTML 或打开链接。

联调时可用表中 JSON 模拟正常响应，再换成较新的普通版本与重要版本。普通变更直接显示，重要变更首次展示时在面板内提醒。按文档和语言分别记住已读版本，查看不代表同意。需要取得同意的处理应单独取得确认。浏览器预览不请求官网。

模拟断网、非 JSON、超限、错误日期或旧版本时，面板应保留有效缓存，首次使用或缓存损坏时显示内置版。面板标明来源和版本，复制全文使用当前正文。客户端把 `document` 和 `seenVersion` 保存在本机 `todoball.legal.v1:<文档>:<语言>`。旧版没有这类缓存。无法写入本机存储时，只在本次会话保留副本和已读记录。

## 待核验事项

- 个人开发者的公开署名为 observerforest，联系邮箱为 lyra.opensource@tideprobe.com。需结合发布地区核对法定主体告知要求，不能把公开署名自动视为已完成全部身份告知。
- 官网使用 Cloudflare Pages，反馈入口为邮件链接。网站响应头已观察到网络错误报告（NEL）配置。网站访问日志、处理地区、邮件服务商留存及所需告知／同意仍需核验。
- 建立能执行的反馈查询、回复与删除流程，落实已明确的反馈保存期限。
- 核对本地计时、提醒缓存和云端副本的保留及完整清理方式，避免政策承诺超过产品能力。
- 确认适用地区的处理依据、跨境安排、未成年人规则和权利响应流程。中英文内容需一起更新。

## 维护方式

更新安装包副本时，核对官网内容与 `src/about/documents/` 中的文案、`src/about/legal-notice.js` 中的内置版本及 `src/about/profile.js` 中的生效日期，再运行 `npm run prepare:legal`。`npm run check:legal` 验证应用版本、许可原文、Markdown 和 JSON 导出。不要只改生成文件。

政策版本与应用版本分别维护。历史版本可在 [GitHub 的 docs/legal 提交历史](https://github.com/observerforest/todoball/commits/main/docs/legal)中查看；新增数据用途、种类或接收方时，先核对是否需要提前告知或重新取得同意。

## 规则参考

- [个人信息保护法](https://www.cac.gov.cn/2021-08/20/c_1631050028355286.htm)，尤其是第十四、十七及第四十四至五十条。
- [EDPB 用户权利指南](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en)。
- [欧盟委员会 GDPR 适用范围说明](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/application-gdpr_en)。
- [Apache License 2.0 原文](https://www.apache.org/licenses/LICENSE-2.0)。

这些参考用于核对文案与实际处理，不代表已取得针对全球发布的法律审查结论。
