# 账单分析开发指南

入口为[首页](../server/resources/index.html)的「生活工具 → [账单分析](../server/resources/html/bill.html)」。页面免登录，在浏览器内存中处理文件。首次打开、清除账单或刷新页面后只显示导入区。当前没有账单上传、入库或 AI 分析接口，AI 按钮仅为预留入口。

## 1. 调用顺序与代码入口

**每次从勾选文件的原始解析结果重新合并，先去重，再关联退款，最后按视图筛选。** 提前按日期或分类截断数据会漏掉跨月退款。把上一次的合并结果当成新输入，会丢失取消勾选后恢复原始记录的能力。

| 阶段 | 实现 | 接口与职责 |
| --- | --- | --- |
| 导入 | [bill_files.js](../server/resources/scripts/browser/apps/bill/bill_files.js) | `bindBillFiles(onChange)` 管理独立文件入口、拖放、追加、勾选和清除 |
| 支付宝 | [alipay_csv.js](../server/resources/scripts/common/apps/bill/alipay_csv.js) | `parseAlipayCsv(input)` 同步返回原始行数组 |
| 微信 XLSX | [wechat_xlsx.js](../server/resources/scripts/browser/apps/bill/wechat_xlsx.js) | `parseWeChatXlsx(input)` 读取工作簿首表，返回原始行数组 |
| 微信表格 | [wechat_statement.js](../server/resources/scripts/common/apps/bill/wechat_statement.js) | `parseWeChatStatement(rows, { date1904 = false } = {})` 从二维数组提取交易，不依赖 SheetJS |
| 招行 PDF | [cmb_pdf.js](../server/resources/scripts/browser/apps/bill/cmb_pdf.js) | `await parseCmbPdf(arrayBuffer)` 提取文字层，返回原始行数组 |
| 招行表格 | [cmb_statement.js](../server/resources/scripts/common/apps/bill/cmb_statement.js) | `parseCmbStatement(pages)` 按文字坐标还原交易，不依赖 PDF.js |
| 合并 | [bill_merge.js](../server/resources/scripts/common/apps/bill/bill_merge.js) | `mergeBills(sources)` 返回 `{ rows, duplicateCount }`，导出 `BILL_SOURCE` |
| 计入金额与查询 | [bill_summary.js](../server/resources/scripts/common/apps/bill/bill_summary.js) | `prepareBill(rows)` 生成明细副本，其他函数负责筛选、分组和排序，导出 `DIRECTION` |
| 页面 | [bill.js](../server/resources/scripts/browser/apps/bill/bill.js)、[bill_filters.js](../server/resources/scripts/browser/apps/bill/bill_filters.js)、[charts.js](../server/resources/scripts/browser/apps/bill/charts.js)、[bill.css](../server/resources/css/bill.css) | 独立筛选、图表、分页、来源弹框和移动端布局 |

共用逻辑位于 `server/resources/scripts/common/apps/bill/`，使用纯 JavaScript ES 模块。文件读取、SheetJS、PDF.js 和 DOM 操作留在浏览器层。添加新来源时，先把原始数据转成同样的交易行，再检查来源常量、分类键、匹配规则、文件选择器与测试。

### 可运行示例

在仓库根目录用项目 Node 运行下面的 CommonJS 代码。示例用虚构的 PDF 文本项模拟表格，验证支付宝“不计收支”与银行支出的合并。浏览器接入真实 PDF 时直接使用 `await parseCmbPdf(await file.arrayBuffer())`，无需手工构造文字项。

```js
const assert = require('node:assert/strict');
const base = './server/resources/scripts/common/apps/bill/';
const { parseAlipayCsv } = require(base + 'alipay_csv.js');
const { parseCmbStatement } = require(base + 'cmb_statement.js');
const { BILL_SOURCE, mergeBills } = require(base + 'bill_merge.js');
const { prepareBill, summarizeBill } = require(base + 'bill_summary.js');

const csv = [
  '交易时间,交易分类,交易对方,收/支,金额,收/付款方式,交易状态,交易订单号',
  '2026-03-05 10:20:30,信用借还,示例商户,不计收支,12.34,招商银行储蓄卡(0031),还款成功,A01',
].join('\n');

/** 构造 PDF.js 文字项，仅用于演示。 */
function item(str, x, y) {
  return { str, transform: [1, 0, 0, 1, x, y] };
}
const xs = [36, 99, 156, 235, 308, 418];
const page = [
  item('招商银行交易流水', 258, 780), item('账号：0000000000000031', 261, 705),
  ...['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息']
    .map((s, i) => item(s, xs[i], 587)),
  ...['2026-03-05', 'CNY', '-12.34', '100.00', '快捷支付', '示例商户 12345678']
    .map((s, i) => item(s, xs[i], 540)),
];
const sources = [
  { name: '示例.csv', kind: BILL_SOURCE.ALIPAY, rows: parseAlipayCsv(csv) },
  { name: '示例.pdf', kind: BILL_SOURCE.CMB, rows: parseCmbStatement([page]) },
];
const { rows, duplicateCount } = mergeBills(sources);
const entries = prepareBill(rows);
const report = summarizeBill(entries, {
  startDate: '2026-03-01', endDate: '2026-03-31',
  categories: ['信用借还 · 支付宝'], direction: '支出', granularity: 'day',
});
assert.equal(duplicateCount, 1);
assert.equal(report.totals.expenseCents, 1234);
assert.equal(report.rows[0].origins.length, 2);
assert.equal(summarizeBill(prepareBill(mergeBills([sources[0]]).rows)).totals.neutralCents, 1234);
```

## 2. 文件与原始交易行

页面按选择顺序处理多份文件，拖放按扩展名识别。某个文件失败时显示文件名和原因，其他成功文件和之前的账单继续保留。首次成功导入后显示分析结果，之后为追加。全部取消勾选时隐藏结果。

文件对象包含 `name`、`kind`、`rows`、`fileIndex` 和页面使用的 `checked`。`fileIndex` 是从 1 开始的导入序号，可区分同名文件。**调用方负责先筛出勾选文件**，`mergeBills` 不读取 `checked`。传入 `BILL_SOURCE.ALIPAY`（支付宝）、`BILL_SOURCE.WECHAT`（微信）或 `BILL_SOURCE.CMB`（招商银行）。省略 `kind` 是兼容旧调用的单一来源模式，无平台后缀、来源列表和跨平台匹配。

| 原始行字段 | 支付宝 CSV | 微信 XLSX | 招商银行 PDF |
| --- | --- | --- | --- |
| `time` | 交易时间，精确到秒 | 交易时间，精确到秒 | 记账日期，通常为 `YYYY-MM-DD`，有时分秒时保留 |
| `category` | 交易分类 | 交易类型 | 交易摘要原文 |
| `counterparty` | 交易对方，忽略对方账号列 | 交易对方 | 清理对手账号后的名称 |
| `description` | 商品说明 | 商品 | 交易摘要 |
| `direction` | 收/支 | 收/支，`/` 记作“不计收支” | 正数收入、负数支出、零不计收支 |
| `amountCents` | 原始非负金额 | 金额(元)换算为分 | 交易金额绝对值 |
| `paymentMethod`、`status` | 收/付款方式、交易状态 | 支付方式、当前状态 | 招商银行及可用的本人尾号、已记账 |
| `orderId`、`merchantOrderId`、`note` | 交易订单号、商家订单号、备注 | 交易单号、商户单号、备注 | 均为空字符串 |
| `currency`、`balanceCents`、`pageNumber` | 不提供，默认人民币 | 不提供，默认人民币 | CNY、有符号联机余额、从 1 开始的页码 |
| `accountLast4`、`counterpartyLast4` | 从收付款方式提取本方尾号 | 从支付方式提取本方尾号 | 本人账号尾四位、对手账号尾四位，缺失为空字符串 |

钱包的时间格式为 `YYYY-MM-DD HH:mm:ss`，空分类替换为“未分类”。钱包原始行不增加尾号字段，合并时再读取。所有 `*Cents` 金额均为整数分，按十进制文本拆分元和分，超出安全整数范围时报错。日期按账单本地日历比较，不进行时区转换。银行日期缺少时分秒时保留日期精度，补成零点会改变匹配结果。

### 2.1 支付宝 CSV

- 接受 `string`、`Uint8Array`（包括 Node Buffer）或 `ArrayBuffer`。字节先严格解码 UTF-8，失败再试 GB18030。支持 BOM。浏览器建议传原始字节，避免提前按错误编码解码。
- 跳过前置说明，按列名找表头。必需列为“交易时间”“交易分类”“收/支”和金额列。金额列支持 `金额`、`金额(元)`、`金额（元）`。其他列可缺省，缺省值为空字符串。
- 支持双引号包裹、连续双引号转义、字段内逗号和换行、尾空列及空行。字段去首尾空白，订单号作为字符串保留前导零。日期允许 `-` 或 `/`，日期与时间间允许空格或 `T`，必须有秒。
- 金额非负，最多两位小数，可有规范千分位。收支类型仅允许“收入”“支出”“不计收支”。表头缺失、无交易、非法日期或金额、非空超宽列、引号损坏等会使该文件解析失败。行级异常含源行号。文件开头的汇总数字不参与计算。

### 2.2 招商银行 PDF

- 浏览器按需加载本地 [PDF.js](../server/resources/scripts/vendor/pdfjs/)（`pdfjs-dist 5.4.624`）。主模块和 worker 要保持同版本。逐页调用 `getTextContent()`，按页序将 `items` 数组组成 `pages`，最后销毁读取任务。共用层输入是二维文字项数组，每项使用 `str` 和 `transform[4]`、`transform[5]`，不接受 PDF 字节。
- 支持带文字层的招行人民币六列表格。首页表头上方需有“招商银行交易流水”，仅从该区域的“账号”读取本人尾号。每页中文表头按上表中的记账日期、货币、交易金额、联机余额、交易摘要、对手信息定位。标准横坐标为 `36、99、156、235、308、418`，容差 8 点，表头纵坐标差不超过 4 点。
- 日期列定位交易行，币种数量交叉检查。相邻日期行间距为 18–34 点，文字按最近行归并，纵向容差 9 点。列边界取相邻表头横坐标中点，单元格内按从上至下、从左至右拼接。解析校验日期、金额、余额、币种和摘要。余额可用于复核，当前未强制校验每两行余额连续。
- 对手名称去掉末尾分隔的 8 位及以上账号或紧连的 10 位及以上账号，支持数字和星号，清理汉字间因换行产生的空白。仅保留对手尾四位辅助区分流水。**同名不同账号归入同一交易对象，交易笔数仍分别保留。** 对手尾号不能用来匹配本人银行卡。
- 扫描件没有 OCR 路径。密码保护文件应先解除打开密码。其他银行、外币和版式变化不在当前支持范围内。遇到新版式应先核对文字项坐标与列标题，再调整定位和测试。

### 2.3 微信支付 XLSX

- 选择微信支付导出包解压后的 `.xlsx`，不直接导入 ZIP、旧版 XLS 或带打开密码的工作簿。页面首次导入时加载本地 [SheetJS](../server/resources/scripts/vendor/sheetjs/)（`@e965/xlsx@0.20.3` 的 `xlsx.mjs` 以 `xlsx.js` 提供，附 Apache-2.0 许可）。不请求远程脚本。
- `parseWeChatXlsx(await file.arrayBuffer())` 将首表按 `sheet_to_json(sheet, { header: 1, raw: true, defval: '' })` 读取，连同工作簿的 1904 日期标志传给纯逻辑层。也可直接传入含表头的二维数组调用 `parseWeChatStatement`。
- 按上表微信列对应的 11 个标题定位表头，跳过前置说明、统计和空行。不要写死表头行号。Excel 日期序号按工作簿的 1900 或 1904 日期系统转换到最接近的整秒，文本时间沿用支付宝校验。支持数值金额及带 `¥`、`￥` 的文本金额，文本单号去首尾空白并保留前导零，普通字段中的 `/` 视为空。
- 收支只接受“收入”“支出”和 `/`。按导出方向分别统计原消费和退款，例如支出行显示“已全额退款”且另有退款收入时，各计一次，避免再抵扣支出。缺表头、无流水、非法金额、日期或收支会报错。核对原文件汇总时只选择该文件，在跨平台归并前比较三组笔数及金额。

## 3. 去重、跨平台匹配与分类

### 3.1 同平台文件重叠

1. 保持导入顺序，匹配键包含来源平台。有效交易订单号使用 `orderId + direction`，不使用商家订单号单独去重。字符串去首尾空白并规范化为 Unicode NFC。空值、`/`、一至三个短横线、“无”“暂无”“无订单号”、`null`、`undefined`、`n/a`、`na` 视为无号，英文占位符忽略大小写。
2. 无有效订单号时，按字段名排序，比对除 `orderId` 和 `pageNumber` 外的全部规范化字段。不同导出区间的页码变化不影响匹配。新增原始字段时要评估它是否会改变去重结果。
3. 只消除跨文件重复。同一键在各文件中按出现序号逐条对应，保留单份文件中的最大出现次数。若 A 含三笔、B 含两笔，则保留三笔，前两笔取后导入的 B 版本，第三笔仍取 A。保留首次出现的位置和所有来源。

### 3.2 跨平台匹配

1. 在同平台去重后，按**本地日期、人民币金额分值、银行名和本人卡号尾四位**分组。钱包从 `paymentMethod` 识别唯一银行卡，“招行”归一为“招商银行”。银行从 `accountLast4` 取本方尾号。缺号、多卡、异币、不同银行或状态含失败、关闭、撤销、取消、处理中时不跨平台匹配。不能使用对手账号，也不能仅凭银行名称判断。
2. 先匹配支付宝与微信，再将保留下来的钱包行一起与银行匹配。两边都有时分秒时必须精确到秒，优先处理这批记录。再对至少一方缺少时间的剩余记录按日匹配。每轮要求**双方互为唯一候选**。若同日同卡同额有两笔不同时间的钱包消费和一笔只有日期的银行支出，三笔都保留。
3. 普通交易中，收入与支出相反时不匹配。任意一方为“不计收支”时取另一方的方向，双方都为“不计收支”时保持原值。明确的本人钱包存取按下节处理。
4. **分类优先级为支付宝 > 微信 > 招商银行**，与文件导入先后无关。保留优先平台的时间、交易对象、分类、金额与状态。切换勾选后按剩余来源重新计算。

### 3.3 内部转账

- 需钱包有明确的本人存取标识，且与本人银行流水唯一匹配。微信零钱提现、零钱通转出、支付宝余额提现和余额宝转出到银行卡对应银行收入。微信零钱充值、零钱通转入、支付宝账户充值和余额宝转入对应银行支出。以银行卡的预期资金方向核对，允许钱包原始方向与银行相反。普通转账、红包、消费充值和信用还款不因使用同一张卡而算作内部转账。
- 通常按原金额匹配。微信“零钱提现”备注明确列出服务费时，以钱包金额减服务费匹配银行到账额，不接受任意金额误差。例如微信提现 100 元，备注“服务费¥0.10”，银行收入 99.90 元，合并为一笔 100 元的内部转账，合并行 `transferFeeCents` 为 10。服务费不另列为支出，两侧原额均可从来源查看。
- 匹配后仅将收支方向设为 `DIRECTION.INTERNAL`（内部转账），仍保留优先平台分类。单独勾选一个平台、无卡号尾四位或存在歧义时，保留各自原始方向。尾号仅用于交易核对，不能独立证明账户归属。

### 3.4 分类与来源追溯

- 平台分类键为 `原分类 · 平台名`，中点两侧各一个空格。例如 `转账 · 支付宝` 和 `转账 · 招商银行` 独立参与多选、排行与对象内分类统计。招行使用原交易摘要，当前没有关键词映射或 AI 分类。跨平台合并后只计入优先平台分类。
- `duplicateCount` 等于勾选文件原始行总数减最终行数，包含同平台重复和跨平台合并。页面另行统计含多个平台来源的合并行数。来源条数大于一也可能只是同平台重复。
- 带来源的合并行有 `origins[]`，每项为 `{ kind, name, fileIndex, row }`。`row` 保留原始分类和原始方向。明细“交易来源”弹框显示文件、平台、可用的招行页码及原始交易字段。分组统计使用合并行，不能再次累加 `origins`。

## 4. 退款和实际计入金额

`prepareBill(rows)` 接收完整合并结果，返回副本。`amountCents` 保持原值，`netCents` 为实际计入所属方向的金额，`refundCents` 记录原支出关联的退款总额，`unmatchedRefund` 标记无法可靠关联的退款。

1. 收入和支出中状态含“关闭”“失败”“已取消”“已撤销”的记录计入金额为零，笔数保留。不计收支流水按原始金额计入中性合计。
2. 仅**合并后仍为不计收支且状态为退款成功**的行参与退款匹配。若已按银行方向转为收入，则按收入统计，避免再次抵扣原支出。
3. 按主来源平台（`origins[0].kind`）、非空交易对方和有效 `merchantOrderId` 找唯一原支出。空号、全短横线、全斜杠或“无”不能匹配。同一原单可有多笔退款，必须全部不早于原单且合计不超过原始金额。候选重复或校验失败时整组不抵扣，保留提示。
4. 原支出的 `netCents` 减去退款总额，最低为零。退款流水仍留在不计收支中。抵扣归入原支出的日期和分类，跨月筛选仍生效。只勾选退款所在文件时可能失去原单，界面会提示未匹配数。

## 5. 查询、排序和页面状态

下列查询均使用 `prepareBill` 的结果。页面的图表、交易对象汇总、交易明细共享文件范围，分别保存筛选条件。`summarizeBill` 适合需要一套条件的调用方，页面通过拆分接口避免互相重置。

| 接口 | 结果 |
| --- | --- |
| `filterBill(entries, filters = {})` | 筛选后明细数组，保持输入顺序 |
| `summarizeOverview(entries, filters = {})` | `{ rows, totals, byCategory, trend }`，分类和趋势项为 `{ key, ...totals }` |
| `summarizeCounterparties(rows)` | 对已筛选的行按名称分组，页面先用对象区条件调用 `filterBill` |
| `summarizeBill(entries, filters = {})` | 概览结果外加 `byCounterparty`，使用同一套条件 |
| `sortBillRows(rows, field, order)` | `time`（默认）、`amountCents` 或 `netCents` |
| `sortCounterparties(groups, field, order)` | `totalCents`（默认）、`incomeCents`、`expenseCents` 或 `lastTime` |

- `startDate` 和 `endDate` 使用 `YYYY-MM-DD`，包含首尾，可单边限定，起始晚于结束会报错。`granularity` 默认为 `month`，也可用 `day`。趋势按时间升序，只返回有明细的时段，空档由图表处理。
- `categories` 和 `counterparties` 都是字符串数组，同维度取并集、跨维度取交集。空数组表示不限。旧参数 `category` 并入分类集合。传合并后的完整分类键。对象空名用 `['']` 匹配，页面显示“未填写交易对象”。`direction` 为 `DIRECTION.INCOME`、`EXPENSE`、`NEUTRAL`、`INTERNAL` 对应的“收入”“支出”“不计收支”“内部转账”，留空不限。
- `totals` 包含 `count`、`incomeCount`、`expenseCount`、`neutralCount`、`internalCount`，以及 `incomeCents`、`expenseCents`、`neutralCents`、`internalCents`、`refundCents`、`balanceCents`。结余为收入减支出，内部转账单独汇总，与不计收支均不影响结余。**汇总的 `balanceCents` 是筛选范围内的收支结余，招行原始行的同名字段是银行联机余额。**
- 对象项包含 `key`、所有合计字段、`lastTime`、`totalCents` 和 `byCategory`。最后时间取所有筛选行的最大时间，包含中性流水和内部转账。交易额为收入加抵扣后支出。对象内分类为 `{ key, totalCents }`，按交易额降序，同额按中文分类名排序。中性和内部转账分类保留为零，默认简列前三项，展开可查看全部。存在内部转账时，对象名称下另列内部转账笔数和金额。
- 排序返回稳定的新数组，`order` 支持 `asc` 和 `desc`（默认）。先全量排序再分页，对象每页 8 项，明细每页 15 笔。点击分类柱只改变图表条件。点击对象的“查看明细”才将该区域的日期、分类、方向和指定对象带到明细。
- 候选分类和对象取自全部勾选文件合并后的明细。切换文件时移除不再存在的候选，默认时间范围随数据更新，自选范围保留。账户名、文件名和交易文本使用文本节点呈现。

## 6. 回归验证

在仓库根目录的 PowerShell 中运行以下命令。测试使用虚构数据，不依赖用户原件。

```powershell
& .\tools\node-v26.13.1-win-x64\node.exe --test server/scripts/test/alipay_csv.test.js server/scripts/test/wechat_statement.test.js server/scripts/test/cmb_statement.test.js server/scripts/test/bill_merge.test.js server/scripts/test/bill_summary.test.js
```

| 修改位置 | 优先检查 |
| --- | --- |
| CSV 解码与表头 | [alipay_csv.test.js](../server/scripts/test/alipay_csv.test.js) 中的编码、引号、跨行、千分位、错误行号 |
| 微信工作簿 | [wechat_statement.test.js](../server/scripts/test/wechat_statement.test.js) 中的 XLSX 文件读取、表头、日期系统、金额、长单号和占位符 |
| PDF 文字定位 | [cmb_statement.test.js](../server/scripts/test/cmb_statement.test.js) 中的跨页、跨行、金额符号、同名不同账号。另在浏览器验证真实 PDF 和 worker 加载 |
| 文件合并 | [bill_merge.test.js](../server/scripts/test/bill_merge.test.js) 中的重叠文件、缺号、日期精度、双向唯一、中性方向继承、三方优先级、内部转账、提现服务费及来源保留 |
| 汇总和筛选 | [bill_summary.test.js](../server/scripts/test/bill_summary.test.js) 中的退款、关闭交易、多选、分类排行、稳定排序 |

浏览器复测时，使用未登录会话分别导入三种文件，再追加重复文件。检查去重数、三组独立筛选、来源弹框原始标记、取消勾选后恢复原貌和清除后的空白状态。PDF.js 和 SheetJS 会按需加载同源静态脚本，账单内容应留在本地。不要把真实账单、对手名称、卡号或个人文件路径写入仓库测试和文档。
