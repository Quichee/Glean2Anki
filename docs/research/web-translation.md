# 网页阅读翻译调研

调研日期 2026-11-20。WuPage 源码固定在提交 `5fbfe75`。 [提交](https://github.com/mr-wuliu/wupage/commit/5fbfe755544706798c144a116e6817cd97436ad5)

## 已确认的方向

- 从网页右键菜单触发全文翻译。段落翻译沿用 WuPage 的 Ctrl + 左键，切换指定段落的译文。两者共用页内双语显示，译文紧跟原段落。兼容场景覆盖 WuPage 显示译文时的英文查词、收录和高亮恢复。 [页内双语显示决定](../adr/0004-inline-bilingual-translation.md)
- 首版提供 Edge 和 Google 的免密钥网页翻译服务，在设置中选择，默认 Edge。选中的服务会收到待翻译的正文。 [WuPage Edge 网页服务](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/background/providers/services.ts#L57-L100) · [WuPage Google 网页服务](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/background/google-web-transport.ts)
- 学习模式默认关闭。开启后，中文译文模糊显示，鼠标悬停在译文上时变清晰。

## 初次调研建议

值得先做桌面 Chrome 的按需选区翻译。遇到读不通的句子或段落，划选后点「译」，在选区旁看中译，继续在原文上查词和收录。划词卡已经能取得完整原句，可以为常见的「查完词还是没读懂」提供直接入口。偶尔翻译整篇文章或一段文字，可以先用 Chrome 自带的整页和右键选区翻译。项目内的整页功能只有在经常需要边看双语正文边收录时，才值得承担站点适配。 [Chrome 翻译菜单](https://support.google.com/chrome/answer/173424) · [选区与原句](../../src/content.ts#L166)

## WuPage 的取舍

- 同时提供选区、点段落和整页翻译。段落翻译支持再次操作恢复原文，桌面和触屏有各自入口。代码为同一段合并重复请求，返回时检查段落是否还在页面、内容是否过期，再显示译文。阅读器可以借鉴这种按需、可撤回的交互。 [WuPage 功能](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/README.md#功能一览) · [段落实现](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/content/paragraph-translation.ts#L13-L50)
- 整页模式会观察 DOM 更新、跟随视口安排翻译、恢复已处理的内容，并允许按网站用 CSS 选择器补译或排除。站点兼容的主要工时在正文识别、动态更新、交互组件和原文恢复。 [整页实现](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/content/page-translation.ts#L200-L285) · [内容边界](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/content/translation-boundaries.ts#L1-L20) · [站点规则](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/README.md#L120-L147)
- 默认服务 `microsoft-web-translate` 把原文发送到 `edge.microsoft.com/translate/translatetext`，与 Windows 上 Edge 的本地 `Translator` 以及 Azure 官方 API 是不同路径。Google 免费模式还依赖从网页脚本提取的密钥、网页翻译接口和词典接口。WuPage 提醒免费服务可能受限流、地区及接口变化影响，失败后由用户重试或手动切换。把这类端点设为 Glean2Anki 的默认路径，会增加维护依赖。 [默认设置](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/shared/defaults.ts#L17-L46) · [Microsoft 免费服务](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/background/providers/services.ts#L57-L100) · [Google 网页服务](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/src/background/google-web-transport.ts#L8-L64) · [免费模式说明](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/README.md#L98-L118)
- WuPage 另一条本地路径是在扩展内运行 Bergamot。它也可运行在 Chrome / Edge，需下载或离线导入语言模型。采用这条路线需要一并维护扩展运行时、模型分发和缓存。可以参考交互和架构。若复制源码后分发，WuPage 自有代码采用 GPL-3.0-only，需按许可提供对应源码并保留声明。 [本地服务](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/README.md#翻译服务) · [模型和缓存](https://github.com/mr-wuliu/wupage/blob/5fbfe755544706798c144a116e6817cd97436ad5/PRIVACY.md#L19) · [许可证](https://raw.githubusercontent.com/mr-wuliu/wupage/5fbfe755544706798c144a116e6817cd97436ad5/LICENSE) · [第三方声明](https://raw.githubusercontent.com/mr-wuliu/wupage/5fbfe755544706798c144a116e6817cd97436ad5/NOTICE)

## 首选浏览器本地 Translator

- Chrome 桌面版 138、Edge 桌面版 148 开始支持 `Translator`。初次使用按语言对下载，准备好后可离线翻译，正文留在设备上。Chrome 文档列出英语 `en`、简体中文 `zh`、繁体中文 `zh-Hant`，运行时仍用 `availability()` 检测指定语言对。Chrome 手机端没有这项 API，iPad Orion 需要独立判断。 [Chrome 文档](https://developer.chrome.com/docs/ai/translator-api#check_language_pair_support) · [Chrome 扩展文档](https://developer.chrome.com/docs/extensions/ai#translator_api) · [Edge 148 发布说明](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/release-notes/148#detect-language-and-translate-text) · [Edge 文档](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/translator-api)
- API 暴露在安全上下文的 `Window`，Chrome 的扩展 service worker 无法直接调用。浏览器文档默认只允许顶层和同源 iframe，跨源 iframe 需要页面授予 `translator` 权限。首版可在顶层普通 HTTPS 页用内容脚本检测能力，用户点击时发起 `create()`，显示下载进度并处理失败。Chrome 会串行处理翻译，长段宜按句界拆分并限制长度。首次模型下载能否成功，需在实际使用网络验证。 [W3C 草案](https://webmachinelearning.github.io/translation-api/#translator-api) · [Chrome 创建、调度与权限说明](https://developer.chrome.com/docs/ai/translator-api#create_and_run_the_translator)

### 本机验证

在 Windows Chrome `157.0.8103.80` 的临时配置中加载最小 MV3 扩展。顶层 HTTPS 页的内容脚本可以直接调用 `Translator`，`en` → `zh` 初始状态为 `downloadable`。模拟真实点击后成功取得中文译文。普通 HTTP 测试页没有暴露该 API。此验证覆盖当前设备和网络，Edge、iPad Orion、独立断网和云服务尚未实测。

另外用同一浏览器版本试译了四条自拟样本。招聘段落中的 `on the fence` 译为「持观望态度」，论文句子保留了相关性与因果关系的区别。软件段落中的 `We rolled back the release, but the workers still couldn't drain the queue.` 被译成「我们收回了释放，但工人仍然无法排队。」`table the proposal until Friday` 也没有正确表达推迟讨论。这些样本表明本地模型可以辅助理解日常文本，技术术语和歧义短语需要对照原文。若主要阅读技术文章，应用自己的材料先比较译文质量，再决定是否增加云端选项。

### 在 Glean2Anki 中接入

- 复用已有选区和浮层定位。用户可划选任意一段正文，内容脚本在点击时翻译选区的文本快照，译文显示在扩展自己的浮层里。如从划词卡触发，则使用已有的 `extractSentence()` 结果。选区切换、关闭或页面内容变化时，丢弃已经过期的返回结果。 [选区与划词卡](../../src/content.ts#L166) · [原句提取](../../src/sentence.ts#L69)
- 收录、高亮和去重依赖网页原文。改写页面正文会让原句改变，也可能使原来的高亮找不到位置。全页插入双语段落时，译文节点也可能被原文扫描读进去。将首版译文放在现有 `glean2anki-selection` 的 Shadow DOM 中，可以复用原文扫描对该容器的排除规则。 [原文扫描](../../src/sentence.ts#L8) · [高亮定位](../../src/highlights.ts#L141) · [去重决定](../adr/0003-deduplicate-by-word-and-sentence.md)
- Chrome 构建当前最低版本为 114。按实际 API 能力提供翻译入口即可。首次下载显示进度。功能若扩展到 Orion，再单独验证 iPad 上的能力。假如以后加入云端翻译，当前 README 对原句留在本机的说明需要补充用户主动发送选区的条件。 [Chrome 构建](../../scripts/build.mjs#L49) · [当前数据流](../../README.md#L24)

## 需要云端补位时

- **Azure Translator** 适合已有 Azure 账号的用户。官方文本接口支持资源密钥、令牌等认证，按原文字符计费。微软说明文本翻译不保留提交文本。中国区由世纪互联运营，账号和端点独立，微软文档列出中国实体、ICP 许可证及本地业务存在的申请条件，个人项目应先核对开户资格。 [Azure 文本翻译](https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/overview) · [数据说明](https://learn.microsoft.com/en-us/azure/ai-foundry/responsible-ai/translator/data-privacy-security) · [中国区说明](https://learn.microsoft.com/en-us/azure/ai-services/translator/reference/sovereign-clouds)
- **腾讯云 TokenHub `hy-mt2-lite`** 可作为中国大陆用户的可选服务。官方给出广州端点和 OpenAI 兼容协议。腾讯云旧的机器翻译文本接口已宣布退市并停止面向新用户，不能按旧 API 的免费额度做设计。TokenHub 的模型用量、价格和数据条款按当前模型核对。 [TokenHub API](https://cloud.tencent.com/document/product/1823/130078) · [旧 API 快速入门](https://cloud.tencent.com/document/product/551/104415) · [退市公告](https://cloud.tencent.com/announce/detail/2482) · [TokenHub 数据 FAQ](https://cloud.tencent.com/document/product/1823/130104)
- **DeepL API** 有可为短选区提供额外语境的 `context` 字段，该字段不计费，但内容仍会发送给 DeepL。需要自己的密钥，官方要求密钥留在服务端。官方付费服务地区列表没有中国大陆。API Pro 的隐私政策说明翻译文本为完成服务暂存，完成后删除，也不用于改进服务。 [翻译 API](https://developers.deepl.com/api-reference/translate) · [密钥](https://developers.deepl.com/docs/getting-started/auth) · [支持地区](https://support.deepl.com/hc/en-us/articles/360020016339-Countries-and-regions-where-DeepL-paid-plans-are-available) · [隐私政策](https://www.deepl.com/en/privacy)
- **Google Cloud Translation** 需要启用账单和 API。Google 说明请求正文短暂留在内存用于处理，不用于训练，只有 Advanced 的区域端点可按服务条款配置数据位置。本文未从目标网络验证可达性。 [服务配置](https://docs.cloud.google.com/translate/docs/setup) · [数据 FAQ](https://docs.cloud.google.com/translate/data-usage)

如需增加云服务，建议先挑一个并设为显式选项。只发送这次选中的纯文本，使用独立的网络权限与超时处理。正式共享的密钥放在服务端或用户自有代理，扩展包中不携带共享密钥。Chrome 扩展的跨域请求由拥有对应主机权限的扩展页面或后台发出，内容脚本直接请求仍受网页跨域规则约束。保留离线失败的反馈，等用户选择云服务后再发送原文。 [Chrome 扩展跨域请求](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests) · [Chrome Web Store Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use)
