# TodoBall 发布说明与隐私文案

这些中英文文案与应用内「设置 → 关于 TodoBall」使用同一份内容，可供官网复用。

生效日期：2026-12-08

| 文档 | 中文 | English |
| --- | --- | --- |
| 隐私说明 | [中文](privacy.zh.md) | [English](privacy.en.md) |
| 数据与用户权利 | [中文](rights.zh.md) | [English](rights.en.md) |
| 第三方服务 | [中文](services.zh.md) | [English](services.en.md) |
| 使用与开源 | [中文](terms.zh.md) | [English](terms.en.md) |
| 版本与更新 | [中文](updates.zh.md) | [English](updates.en.md) |

项目代码采用 [Apache License 2.0](../../LICENSE)。第三方依赖保留各自许可；不要把“第三方数据服务”与“第三方开源代码声明”混为一份清单。

## 待核验事项

- 个人开发者的公开署名为 observerforest，联系邮箱为 lyra.opensource@tideprobe.com。需结合发布地区核对法定主体告知要求，不能把公开署名自动视为已完成全部身份告知。
- 官网已使用 Cloudflare Pages 上线，目前反馈入口为邮件链接；应用内反馈接收端已部署但入口关闭。网站响应头已观察到网络错误报告（NEL）配置，不能将关闭反馈 Worker 日志理解成关闭所有 Cloudflare 网络报告。网站访问日志、处理地区、邮件服务商留存及所需告知／同意仍需核验。本仓库尚未接入网站表单。
- 建立能执行的反馈查询、回复与删除流程，落实已明确的反馈保存期限。
- 核对本地计时、提醒缓存和云端副本的保留及完整清理方式，避免政策承诺超过产品能力。
- 确认适用地区的处理依据、跨境安排、未成年人规则和权利响应流程。中英文内容需一起更新。

## 维护方式

修改 `src/about/documents/` 内对应文案和 `src/about/profile.js`，再运行 `npm run prepare:legal`。`npm run check:legal` 验证应用版本、许可原文和 Markdown 导出没有漂移。不要只改生成的 Markdown 文件。

政策版本与应用版本分别维护。历史版本可在 [GitHub 的 docs/legal 提交历史](https://github.com/observerforest/todoball/commits/main/docs/legal)中查看；新增数据用途、种类或接收方时，先核对是否需要提前告知或重新取得同意。

## 规则参考

- [个人信息保护法](https://www.cac.gov.cn/2021-08/20/c_1631050028355286.htm)，尤其是第十四、十七及第四十四至五十条。
- [EDPB 用户权利指南](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en)。
- [欧盟委员会 GDPR 适用范围说明](https://commission.europa.eu/law/law-topic/data-protection/information-business-and-organisations/application-gdpr_en)。
- [Apache License 2.0 原文](https://www.apache.org/licenses/LICENSE-2.0)。

这些参考用于核对文案与实际处理，不代表已取得针对全球发布的法律审查结论。
