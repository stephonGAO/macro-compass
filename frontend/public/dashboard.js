"use strict";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const {data,liquidity:liquidityData,history:historyRows,extras,calendar,fiscal,links,status}=window.compassSnapshot;
const restored=window.compassView || {};
const releaseDates=window.compassSnapshot.release_dates ?? {};
const snapshotDate=(status.updated_at || "2026-12-10").slice(0,10);
const todayInChina=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const currentQuarter=todayInChina.slice(0,4)+" Q"+Math.ceil(Number(todayInChina.slice(5,7))/3);
const fiscalRows=Object.entries(fiscal).sort(([a],[b])=>a.localeCompare(b));
const selectedFinance=fiscal[currentQuarter]?.estimate ?? fiscalRows.filter(([key])=>key<=currentQuarter && fiscal[key].estimate).at(-1)?.[1].estimate;
const latestRefund=fiscalRows.map(([,row])=>row.refunding).filter(Boolean).sort((a,b)=>a.date.localeCompare(b)).at(-1);
const source = {
  fred: id => ["FRED · " + id, "https://fred.stlouisfed.org/series/" + id],
  fomc: ["美联储 · FOMC 决议与会议日历", "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"],
  implementation: ["美联储 · 货币政策执行", "https://www.federalreserve.gov/monetarypolicy/openmarket.htm"],
  meeting: ["美联储 · FOMC 会议", "https://www.federalreserve.gov/monetarypolicy/fomc.htm"],
  balance: ["美联储 · H.4.1 资产负债表", "https://www.federalreserve.gov/releases/h41/"],
  h41: ["美联储 · H.4.1 发布日", "https://www.federalreserve.gov/releases/h41/"],
  qra: ["美国财政部 · 季度融资文件", "https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/most-recent-quarterly-refunding-documents"],
  refund: ["美国财政部 · 再融资文件", "https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/most-recent-quarterly-refunding-documents"],
  yields: ["美国财政部 · 国债收益率", "https://home.treasury.gov/resource-center/data-chart-center/interest-rates"],
  cpi: ["美国劳工统计局 · CPI", "https://www.bls.gov/news.release/cpi.htm"],
  jobs: ["美国劳工统计局 · 美国就业报告", "https://www.bls.gov/news.release/empsit.htm"],
  pce: ["美国经济分析局 · PCE", "https://www.bea.gov/data/personal-consumption-expenditures-price-index"],
  gdp: ["美国经济分析局 · GDP", "https://www.bea.gov/data/gdp/gross-domestic-product"],
  cn: ["中国国家统计局 · 11 月 CPI", "https://www.stats.gov.cn/sj/zxfb/202612/t20261209_1966050.html"],
  eu: ["Eurostat · 11 月 HICP 初值", "https://ec.europa.eu/eurostat/web/products-euro-indicators/w/2-01122026-ap"],
  ecb: ["欧洲央行 · 10 月货币政策决议", "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261029~9a493adf17.en.html"],
  boj: ["日本银行 · 10 月决议发布会", "https://www.boj.or.jp/about/press/kaiken_2026/kk261102a.pdf"],
  pboc: ["证券时报 · 12 月 9 日央行公开市场公告", "https://www.stcn.com/article/detail/4372701.html"],
  gold: ["科威特金融银行 · 12 月 9 日市场报告", "https://www.kfh.com/dam/jcr%3A61aedb5d-0d06-4826-a709-084763b60d32/KFH%20Daily_2026.12.09.pdf"],
  schedule: ["美国劳工统计局 · 发布日历", "https://www.bls.gov/schedule/"],
  alfred: ["ALFRED · 数据版本档案", "https://alfred.stlouisfed.org/"]
};

Object.assign(source,links);

const palette = ["#6dadff", "#5edbd2", "#f2c777", "#b796ff", "#fa91a0", "#a8bddb"];
const locale = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const num = (value, digits = 2) => Number.isFinite(value)
  ? new Intl.NumberFormat("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
  : "—";
const signed = (value, digits = 1) => Number.isFinite(value)
  ? (value > 0 ? "+" : "") + num(value, digits)
  : "—";
const tone = value => value > 0.00001 ? "up" : value < -0.00001 ? "down" : "flat";
const day = date => date ? date.slice(5).replace("-", "/") : "—";
const month = date => date ? date.slice(0, 7) : "—";
const escape = value => String(value).replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]
);
const byDate = rows => new Map(rows);
const gap = (a, b) => {
  const bByDate = byDate(b);
  return a.filter(([d]) => bByDate.has(d)).map(([d, v]) => [d, +((v - bByDate.get(d)) * 100).toFixed(2)]);
};
const transform = (key, fn) => data[key].map(([d, v], i, rows) => [d, fn(v, i, rows)]).filter(([, v]) => Number.isFinite(v));
function yoy(key) {
  const rows = byDate(data[key]);
  return transform(key, (v, i, list) => {
    const d = list[i][0];
    const base = rows.get(String(+d.slice(0, 4) - 1) + d.slice(4));
    return base ? +((v / base - 1) * 100).toFixed(1) : null;
  });
}
function monthly(key, type) {
  return transform(key, (v, i, rows) => {
    const previous = rows[i - 1];
    const d = new Date(rows[i][0] + "T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() - 1);
    if (previous?.[0] !== d.toISOString().slice(0, 10)) return null;
    return type === "level" ? (v - previous[1]) / 10 : +((v / previous[1] - 1) * 100).toFixed(1);
  });
}
const asT = key => transform(key, v => v / 1e6);
const weeklyRrp = byDate(data.RRPONTSYD);
const weeklyTga = byDate(data.WDTGAL);
const netLiq = data.WALCL.filter(([d]) => weeklyRrp.has(d) && weeklyTga.has(d)).map(([d, v]) =>
  [d, (v - weeklyTga.get(d) - 1000 * weeklyRrp.get(d)) / 1e6]
);
const cmt10 = byDate(data.DGS10);
const cmt2 = byDate(data.DGS2);
const cmtReal = byDate(data.DFII10);
const breakeven = data.DGS10.filter(([d]) => cmtReal.has(d)).map(([d, v]) => [d, +(v - cmtReal.get(d)).toFixed(2)]);
const policyLower=byDate(data.DFEDTARL);
const policy=data.DFEDTARU.filter(([date])=>policyLower.has(date));
const policyDay=policy.at(-1)?.[0];
const policyValue=policy.length ? num(policyLower.get(policyDay))+"–"+num(policy.at(-1)[1]) : "—";
const lastPolicyMove=policy.findLastIndex(([stamp,upper],i)=>i>0 &&
  (upper!==policy[i-1][1] || policyLower.get(stamp)!==policyLower.get(policy[i-1][0])));
const policyEffective=policy[lastPolicyMove]?.[0];
const policyBasisPoints=lastPolicyMove<0 ? null : Math.round((policy[lastPolicyMove][1]-policy[lastPolicyMove-1][1])*100);
const stats = {};
function metric(id, name, rows, unit, options = {}) {
  stats[id] = { id, name, rows, unit, digits: 2, mode: "level", ...options };
}
const Fred = (id, name, unit, options = {}) =>
  metric(id, name, data[id], unit, { sources: [source.fred(id)], ...options });

metric("policy", "联邦基金目标区间", policy, "%", {
  valueText:policyValue, shortDate:policyEffective ? day(policyEffective)+" 生效" : "", mode:"bp", sources:[source.fomc,source.fred("DFEDTARL"),source.fred("DFEDTARU")],
  note:"FOMC 设定的目标区间。按同一观测日选取 FRED 的上下限。",
  deltaLabel:policyBasisPoints==null ? "目标区间" : "最近变动 "+signed(policyBasisPoints,0)+" bp", deltaClass:"gold",
});
for (const [n, label] of [["2","2 年"],["5","5 年"],["10","10 年"],["30","30 年"]]) {
  Fred("DGS" + n, "美债 " + label + "收益率", "%", { mode: "bp", note: "美国国债常数期限平价收益率。最近观测用美国财政部原始发布补齐，历史数据同时可查 FRED。", sources:[source.yields,source.fred("DGS"+n)] });
}
Fred("DFII10", "10 年期实际收益率", "%", { mode: "bp", note: "10 年期通胀保值国债（TIPS）实际收益率，含实际期限溢价和流动性影响。最近观测用财政部原始发布补齐。", sources:[source.yields,source.fred("DFII10")] });
Fred("EFFR", "有效联邦基金利率", "%", {
  mode: "bp", note: "实际成交的无担保隔夜联邦基金利率。纽约联储自 2016 年 3 月起采用成交量加权中位数，此前使用成交量加权平均值。",
  sources: [source.fred("EFFR"), ["纽约联储 · EFFR 计算口径调整", "https://www.newyorkfed.org/markets/opolicy/operating_policy_160106"]]
});
Fred("SOFR", "隔夜回购利率", "%", { mode: "bp", note: "以美国国债为抵押的隔夜美元融资成本。" });
Fred("IORB", "准备金利率", "%", { mode: "bp", note: "按美联储公布的生效日观察准备金利率，以同日数据和 SOFR 比较。", sources: [source.fred("IORB"), source.implementation] });
metric("slope", "10 年减 2 年利差", gap(data.DGS10, data.DGS2), "bp", { digits: 0, sources: [source.fred("DGS10"), source.fred("DGS2")], note: "同日 10 年期减 2 年期国债收益率。观察两端各自变化，区分牛陡和熊陡。" });
metric("repoGap", "SOFR 减 IORB", gap(data.SOFR, data.IORB), "bp", { digits: 0, sources: [source.fred("SOFR"), source.fred("IORB")], note: "同日对齐后计算。季末、税期、交割等会影响利差。先看是否持续，再看 EFFR 和工具用量。" });
metric("break", "10 年期盈亏平衡通胀", breakeven, "%", { mode: "bp", note: "同日名义 10 年收益率减实际 10 年收益率，含通胀预期、风险补偿与相对流动性。", sources: [source.fred("DGS10"), source.fred("DFII10")] });
metric("assets", "美联储总资产", asT("WALCL"), "万亿美元", { dateType:"week", mode: "amount", sources: [source.fred("WALCL"), source.balance], note: "H.4.1 周三点值。万亿美元 = 原序列百万美元 ÷ 1,000,000。" });
metric("tga", "财政部 TGA", asT("WDTGAL"), "万亿美元", { dateType:"week", mode: "amount", sources: [source.fred("WDTGAL"), source.balance], note: "H.4.1 周三点值。财政部现金变动可能影响商业银行准备金。" });
metric("reserves", "银行准备金", asT("WRBWFRBL"), "万亿美元", { dateType:"week", mode: "amount", sources: [source.fred("WRBWFRBL"), source.balance], note: "使用 H.4.1 周三点值 WRBWFRBL；WRESBAL 为周均口径。充裕程度结合资金市场压力判断。" });
metric("rrp", "隔夜逆回购 ON RRP", data.RRPONTSYD, "十亿美元", { mode: "billions", digits: 3, sources: [source.fred("RRPONTSYD")], note: "纽约联储日度隔夜操作。该序列和 H.4.1 的全部逆回购负债有不同覆盖范围。" });
metric("netLiq", "净流动性代理", netLiq, "万亿美元", { dateType:"week", mode: "amount", sources: [source.balance, source.fred("RRPONTSYD")], note: "同日 WALCL − TGA − ON RRP，统一美元单位。结果包括准备金及其他未扣项目。" });
metric("cpi", "美国 CPI 同比", yoy("CPIAUCNS"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.cpi, source.fred("CPIAUCNS")], note: "总体 CPI-U 非季调同比，按同月基期计算。缺少本月或基期时，同比留空。" });
metric("cpiMoM", "美国 CPI 环比", monthly("CPIAUCSL"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.cpi, source.fred("CPIAUCSL")], note: "总体 CPI-U 季调环比。发布时间与参考月分别记录。" });
metric("coreCpi", "核心 CPI 同比", yoy("CPILFENS"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.cpi, source.fred("CPILFENS")], note: "剔除食品与能源的 CPI-U 非季调同比。只有上年同月有观测值时才计算。" });
metric("coreCpiMoM", "核心 CPI 环比", monthly("CPILFESL"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.cpi, source.fred("CPILFESL")], note: "剔除食品与能源的 CPI-U 季调环比。按相邻参考月计算，缺月时留空。" });
metric("pce", "美国 PCE 同比", yoy("PCEPI"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.pce, source.fred("PCEPI")], note: "总体 PCE 价格指数同比。美联储 2% 长期通胀目标采用这一指标。" });
metric("corePce", "核心 PCE 同比", yoy("PCEPILFE"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.pce, source.fred("PCEPILFE")], note: "个人消费支出价格指数剔除食品与能源，按同月基期计算同比。" });
metric("pceMoM", "总体 PCE 环比", monthly("PCEPI"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.pce, source.fred("PCEPI")], note: "总体个人消费支出价格指数的季调环比，按相邻参考月计算。" });
metric("corePceMoM", "核心 PCE 环比", monthly("PCEPILFE"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.pce, source.fred("PCEPILFE")], note: "剔除食品与能源的个人消费支出价格指数的季调环比，按相邻参考月计算。" });
Fred("T10YIE", "10 年期盈亏平衡通胀", "%", { mode: "bp", note: "未来 10 年平均通胀的市场定价，取 10 年期名义美债与同期限 TIPS 的收益率之差，含风险补偿与相对流动性影响。" });
Fred("T5YIFR", "5Y5Y 远期通胀预期", "%", { mode: "bp", note: "由 5 年和 10 年盈亏平衡通胀推算，反映从 5 年后开始、为期 5 年的平均通胀市场定价。" });
metric("jobs", "美国新增非农", monthly("PAYEMS", "level"), "万人", { digits: 1, dateType: "month", mode: "people", sources: [source.jobs, source.fred("PAYEMS")], note: "以季调非农就业总人数的环比变化计算。留意前值修订。" });
Fred("UNRATE", "美国失业率", "%", { digits: 1, dateType: "month", mode: "pp", note: "BLS 家庭调查。就业增长与失业率可以同时下行，需结合劳动参与率。" });
metric("avgHourlyYoY", "美国平均时薪同比", yoy("CES0500000003"), "%", {
  digits: 1, dateType: "month", mode: "pp", sources: [source.jobs,source.fred("CES0500000003")],
  note: "BLS 全体私营部门雇员名义平均时薪，以季调数据和上年同月计算同比。"
});
metric("ADP_NER_PULSE", "ADP 私营就业周净增（四周均值）", transform("ADP_NER_PULSE",v=>v/10000), "万人", {
  digits: 3, dateType: "week", sources: [
    (links.adp ?? ["ADP · NER Pulse 存档","https://mediacenter.adp.com/ADP-National-Employment-Report-Preliminary-Estimate-for-November-21%2C-2026"]),
    ["ADP · 就业数据公告档案","https://mediacenter.adp.com/workforce-data-releases"], source.jobs
  ],
  note: "季调私营就业周净增的四周移动平均初值，可能修订。BLS 官方新增非农按月发布，包含政府就业。此图从 ADP 历期公告整理 2025-10-11 起的周度数据，重叠周使用所选公告中较新的一期。"
});
metric("ICSA", "每周初请失业金人数", transform("ICSA",v=>v/10000), "万人", {
  digits: 1, dateType: "week", sources: [source.fred("ICSA")],
  note: "季调后首次申请失业保险的人数，观测日为截至周六。"
});
metric("CCSA", "续请失业金人数", transform("CCSA",v=>v/10000), "万人", {
  digits: 1, dateType: "week", sources: [source.fred("CCSA")],
  note: "季调后继续申领失业保险的人数，观测日为截至周六。最新参考周通常比初请晚一周公布。"
});
metric("gdp", "美国实际 GDP 增速", data.GDPC1.map(([d, v], i, rows) => [d, i ? +(((v / rows[i - 1][1]) ** 4 - 1) * 100).toFixed(1) : null]).filter(([, v]) => v !== null), "%", {
  digits: 1, mode: "pp", dateType: "quarter", sources: [source.gdp, source.fred("GDPC1")], note: "按相邻季度计算季环比折年率。留意 BEA 的修订。"
});
metric("m2", "美国 M2 同比", yoy("M2SL"), "%", { digits: 1, dateType: "month", mode: "pp", sources: [source.fred("M2SL")], note: "季调广义货币存量同比，代表货币性资产与存款结构变化。" });
Fred("NFCI", "芝加哥联储金融状况", "指数", { digits: 3, note: "以历史平均零为参照。负值指总体条件相对宽松；包含市场变量，注意与资产价格的同时性。" });
metric("cnCpi", "中国 CPI 同比", extras.cnCpi, "%", {digits:1,dateType:"month",sources:[source.cn],note:"国家统计局全国居民消费价格同比。"});
metric("euCpi", "欧元区 HICP 同比", extras.euCpi, "%", {digits:1,dateType:"month",sources:[source.eu],note:"Eurostat 调和消费价格指数同比，最新速报可能修订。"});
metric("ecbRate", "欧洲央行存款便利利率", extras.ecbRate, "%", {sources:[source.fred("ECBDFR")]});
metric("bojRate", "日本银行政策利率", extras.bojRate, "%", {sources:[["BIS · 央行政策利率","https://data.bis.org/topics/CBPOL"]],note:"BIS 央行政策利率，日本。"});
const chinaLive=extras.chinaPolicyRate.length>0;
metric("pbocRate",chinaLive ? "中国央行政策利率" : "中国 · 隔夜逆回购（存档）",chinaLive ? extras.chinaPolicyRate : extras.pbocRate,"%",{
  sources:chinaLive ? [["BIS · 央行政策利率","https://data.bis.org/topics/CBPOL"]] : [source.pboc],
  note:chinaLive ? "按 BIS 公布的中国央行政策利率序列。" : "原看板存档，保留原观测日期。"
});
metric("financing", "美财政部净融资", selectedFinance ? [[selectedFinance.date,selectedFinance.amount]] : [], "亿美元", {
  digits:0,deltaLabel:"官方估算",deltaClass:"gold",sources:[source.qra,source.refund],note:"季度私人持有净市场化借款估算。"
});
for (const [id, name, unit, group, digits] of [
  ["SP500","标普 500","点","权益",2], ["NASDAQCOM","纳斯达克综指","点","权益",2],
  ["DTWEXBGS","美元广义指数","点","外汇",2], ["DEXCHUS","美元兑人民币","CNY","外汇",4],
  ["DCOILWTICO","WTI 原油","美元/桶","商品",2], ["CBBTCUSD","比特币","美元","加密",0],
  ["VIXCLS","VIX 波动率","点","风险",2], ["BAMLH0A0HYM2","美国高收益债利差","%","风险",2]
]) {
  Fred(id, name, unit, { group, digits, mode: group === "风险" ? (id === "VIXCLS" ? "points" : "bp") : "return",
    ...(id === "VIXCLS" ? {sources:[["Cboe · VIX 指数","https://www.cboe.com/tradable-products/vix/"],source.fred(id)]} : {}),
    ...(id === "SP500" ? {sources:[source.fred(id),["Yahoo Finance · 标普 500 历史收盘","https://finance.yahoo.com/quote/%5EGSPC/history/?period1=1420070400&period2=1485907200"]]} : {}),
    note: id === "DTWEXBGS" ? "美联储广义贸易加权美元指数。覆盖与 DXY 不同。" :
      id === "SP500" ? "标普 500 价格指数日收盘。2015-01-02 至 2016-12-09 由 Yahoo Finance 补齐，已与 FRED 的重叠交易日核对；其后使用 FRED。" :
      id === "CBBTCUSD" ? "Coinbase BTC/USD 日度观测，通过 FRED 发布。" :
      id === "BAMLH0A0HYM2" ? "ICE BofA 美元高收益债的期权调整利差（OAS），当中含信用、流动性和风险偏好。" :
      "来源日期采用数据提供方的原始记录。价格的区间变化未计分红、交易成本与汇率影响。"
  });
}
const hasGold=extras.goldSpot.length>0;
metric("gold",hasGold ? "黄金现货" : "黄金现货（存档）",hasGold ? extras.goldSpot : extras.gold,"美元/盎司",{
  group:"商品",mode:"return",sources:hasGold ? [["Gold API · XAU/USD","https://gold-api.com/assets/gold"]] : [source.gold],
  note:hasGold ? "XAU/USD 现货报价（美元/金衡盎司），按采集日保留最后一条。" : "原看板归档报价，暂无可用的后端现货观测。"
});

const last = item => item.rows.at(-1) ?? [null, null];
function delta(item, period = 1) {
  if (period === 1 && Number.isFinite(item.fixedChange)) return item.fixedChange;
  const value = last(item)[1];
  const base = item.rows.at(-1 - period)?.[1];
  if (!Number.isFinite(value) || !Number.isFinite(base)) return null;
  const diff = value - base;
  const change = { bp: diff * 100, amount: diff * 10000, billions: diff * 10, return: base ? (value / base - 1) * 100 : null };
  const result = Object.hasOwn(change, item.mode) ? change[item.mode] : diff;
  return Number.isFinite(result) ? +result.toFixed(6) : null;
}
function deltaText(item, change = delta(item)) {
  if (item.deltaLabel) return item.deltaLabel;
  if (!Number.isFinite(change)) return "—";
  const units = { bp: " bp", amount: " 亿", billions: " 亿", return: "%", pp: " 个百分点", people: " 万人", points: " 点" };
  if (item.unit === "bp") return signed(change, 0) + " bp";
  const digits = item.mode === "return" || item.mode === "points" ? 2 : item.mode === "bp" || item.mode === "amount" ? 0 : item.mode === "billions" ? 2 : 1;
  return signed(change, digits) + (units[item.mode] ?? "");
}
function observation(item, short = true) {
  const [date] = last(item);
  if (item.shortDate) return item.shortDate;
  if (item.dateType === "month") return month(date);
  if (item.dateType === "quarter") return date ? date.slice(0, 4) + " Q" + Math.ceil(Number(date.slice(5, 7)) / 3) : "—";
  return short ? day(date) : (date ?? "—");
}
const shown = item => item.valueText ?? num(last(item)[1], item.digits);
const valueCell = item => shown(item) + (item.unit === "%" ? "%" : " " + item.unit);
const mini = item => item.rows.length > 1 ? '<canvas class="mini" data-mini="' + item.id + '" aria-hidden="true"></canvas>' : "";
const chip = (text, style = "blue") => '<span class="badge ' + style + '-badge">' + text + '</span>';
const rowLink = (name, id) => '<button type="button" class="row-link" data-info="' + id + '">' + name + '</button>';

function table(headers, rows) {
  return '<div class="table-scroll"><table class="data-table"><thead><tr>' +
    headers.map((name, index) => '<th scope="col"' + (index ? ' class="num"' : '') + '>' + name + '</th>').join("") +
    '</tr></thead><tbody>' + rows.map(cells => '<tr>' +
      cells.map((value, index) => '<td' + (index ? ' class="num"' : '') + '>' + value + '</td>').join("") + '</tr>').join("") +
    '</tbody></table></div>';
}
const displayDelta = (item, period = 1) => '<span class="' + tone(delta(item, period)) + '">' + deltaText(item, delta(item, period)) + '</span>';
function renderTicker() {
  $("#ticker").innerHTML = ["SP500","NASDAQCOM","gold","DCOILWTICO","CBBTCUSD","VIXCLS","DEXCHUS"].map(id => {
    const item = stats[id];
    return '<button type="button" class="quote" data-info="' + id + '"><span>' + item.name + '</span><strong>' + shown(item) + '</strong><b class="' + tone(delta(item)) + '">' + deltaText(item) + '</b></button>';
  }).join("");
}
function renderMetrics() {
  const cards = [["policy","联邦基金区间","FOMC"], ["DGS10","10 年期美债","US10Y"], ["reserves","银行准备金","H.4.1"], ["corePce","美国核心 PCE","同比"], ["jobs","美国新增非农","季调"], ["financing","美财政部净融资","QRA"]];
  $("#metrics").innerHTML = cards.map(([id, title, code]) => {
    const item = stats[id];
    const foot = id === "jobs" ? "上月 " + signed(item.rows.at(-2)?.[1],1) + " 万人" :
      id === "reserves" ? "较上周 " + deltaText(item) : id === "DGS10" ? "上期 " + deltaText(item) : deltaText(item);
    return '<button type="button" class="metric" data-info="' + id + '">' +
      '<span class="metric-title">' + title + '<span class="metric-code">' + code + '</span></span>' +
      '<strong class="metric-value">' + shown(item) + '<small>' + item.unit + '</small></strong>' +
      '<div class="metric-foot"><span class="metric-note"><b class="' + (item.deltaClass || (id === "jobs" ? tone(last(item)[1]) : tone(delta(item)))) + '">' + foot + '</b><span>' +
      observation(item) + (id === "reserves" ? " 周三观测" : "") + '</span></span>' + mini(item) + '</div></button>';
  }).join("");
}
function renderRates() {
  const ids = ["DGS2","DGS30","DFII10","break","slope","EFFR","SOFR","repoGap"];
  $("#rate-table").innerHTML = table(["指标", "最新值", "较上期", "观测"], ids.map(id => {
    const item = stats[id];
    return [rowLink(item.name, id), "<strong>" + valueCell(item) + "</strong>", displayDelta(item), observation(item)];
  }));
}
function renderBalance() {
  const rows = [["assets",palette[0]],["reserves",palette[1]],["tga",palette[2]],["rrp",palette[3]],["netLiq",palette[4]]];
  $("#balance-date").textContent = observation(stats.assets, false) + " 周三点值 · ON RRP 单列";
  $("#balance-table").innerHTML = table(["项目", "最新值", "较上期", "约 4 周", "观测"], rows.map(([id, color]) => {
    const item = stats[id];
    const cutoff = dateStamp(last(item)[0])-28*TS;
    const previous = item.rows.findLastIndex(([date])=>dateStamp(date)<=cutoff);
    const interval = previous < 0 ? "—" : displayDelta(item,item.rows.length-1-previous);
    return ['<i class="table-dot" style="--series-color:' + color + '"></i>' + rowLink(item.name,id), "<strong>" + valueCell(item) + "</strong>", displayDelta(item), interval, observation(item)];
  }));
  const d = last(stats.assets)[0];
  const reserves = last(stats.reserves)[1];
  const tga = last(stats.tga)[1];
  const rrp = (weeklyRrp.get(d) ?? 0) / 1000;
  const rest = last(stats.assets)[1] - reserves - tga - rrp;
  $("#balance-bar").innerHTML = [[reserves,palette[1]], [tga,palette[2]], [rrp,palette[3]], [rest,"#4b607c"]].map(([v,c]) =>
    '<span style="flex:' + v + ';--series-color:' + c + '"></span>').join("");
}
function renderQra() {
  const latestDisclosure=fiscalRows.flatMap(([,r])=>[r.actual?.date,r.estimate?.date]).filter(Boolean).sort().at(-1);
  const rows=fiscalRows.filter(([,r])=>r.actual?.date===latestDisclosure || r.estimate?.date===latestDisclosure);
  $("#qra-disclosure").textContent=(latestDisclosure ?? "—")+" 财政部披露 · 亿美元";
  $("#qra-table").innerHTML=table(["日历季度","本次披露","前次估算","期末现金","状态"],rows.map(([period,r])=>{
    const value=r.actual ?? r.estimate;
    const prior=r.prior ?? (r.actual ? r.estimate?.amount : null);
    return [period,"<strong>"+locale.format(value.amount)+"</strong>",prior==null ? "—" : locale.format(prior),
      locale.format(value.cash),r.actual ? chip("实绩","mint") : chip("估算","gold")];
  }));
  if (latestRefund) $("#qra-package").innerHTML='<span>'+escape(latestRefund.date)+' 再融资组合</span><strong>'+
    locale.format(latestRefund.amount)+' <small>亿美元</small></strong><span>到期置换 '+locale.format(latestRefund.matures)+
    ' 亿 · 新现金 '+locale.format(latestRefund.cash)+' 亿</span>';
}
function renderEconomy() {
  const ids = ["cpi","cpiMoM","coreCpiMoM","pce","corePce","jobs","UNRATE","gdp","m2"];
  const rows = ids.map(id => {
    const item = stats[id];
    return [rowLink(item.name,id), valueCell(item), observation(item)];
  });
  $("#economy-table").innerHTML = table(["指标", "公布值", "参考期"], rows);
  $("#world-list").innerHTML = [
    ["US","美国 · PCE 同比","pce"], ["CN","中国 · CPI 同比","cnCpi"], ["EU","欧元区 · HICP 同比","euCpi"]
  ].map(([code,name,id]) => '<button class="world-row" type="button" data-info="' + id + '"><span class="country-code">' + code + '</span><span>' + name + '<small>' + observation(stats[id]) + '</small></span><b>' + valueCell(stats[id]) + '</b></button>').join("");
  $("#world-rates-table").innerHTML = table(["政策工具","公布值","日期"],[
    ["policy","美国 · 联邦基金目标区间"], ["ecbRate","欧元区 · 存款便利"],
    ["pbocRate",stats.pbocRate.name], ["bojRate","日本 · 政策利率"]
  ].map(([id,name])=>[rowLink(name,id),valueCell(stats[id]),observation(stats[id])]));
}

const chartGroups = {
  rates: { label: "收益率", title: "美债收益率与联邦基金利率", sub: "比较名义收益率、10 年期实际收益率（TIPS）与隔夜政策利率", unit: "%", ids: ["DGS2","DGS10","DGS30","EFFR","DFII10"], labels: ["2 年期","10 年期","30 年期","有效联邦基金利率","10 年期实际利率 (TIPS)"] },
  inflation: { label: "通胀", title: "美国物价与通胀预期", sub: "虚线为物价同比（CPI 非季调、PCE 季调） · 实线为日度市场通胀预期", unit: "%", ids: ["cpi","coreCpi","pce","corePce","T10YIE","T5YIFR"], labels: ["总体 CPI","核心 CPI","总体 PCE","核心 PCE","10 年期盈亏平衡通胀","5Y5Y 远期通胀预期"], mixed: true },
  inflationMoM: { label: "通胀环比", title: "通胀环比", sub: "总体与核心物价指数的季调环比，按参考月展示", unit: "%", ids: ["cpiMoM","coreCpiMoM","pceMoM","corePceMoM"], labels: ["总体 CPI 环比","核心 CPI 环比","总体 PCE 环比","核心 PCE 环比"], monthly: true },
  employment: { label: "就业", title: "美国就业指标",
    sub: "ADP 为私营就业周净增（四周均值、初值），历史始于 2025 年 10 月。官方新增非农按月发布。",
    ids: ["avgHourlyYoY","ADP_NER_PULSE","UNRATE","ICSA","CCSA"],
    labels: ["平均时薪同比","ADP 私营就业周净增","美国失业率","每周初请失业金人数","续请失业金人数"],
    mixed: true, frequency: "月度与周度原值",
    panes: [
      {label:"工资与失业率（%）", ids:["avgHourlyYoY","UNRATE"]},
      {label:"ADP 私营就业周净增（万人）", ids:["ADP_NER_PULSE"]},
      {label:"每周初请失业金人数（万人）", ids:["ICSA"]},
      {label:"续请失业金人数（万人）", ids:["CCSA"]}
    ]
  },
  cross: { label: "跨资产", title: "跨资产相对表现", sub: "同一窗口首个共同观测日设为 100", unit: "基点指数", ids: ["SP500","CBBTCUSD","DCOILWTICO","DTWEXBGS"], labels: ["标普 500","比特币","WTI 原油","美元广义"], index: true }
};
const chartRanges = {
  30: { label: "1 月", months: 1 },
  90: { label: "3 月", months: 3 },
  180: { label: "6 月", months: 6 },
  365: { label: "1 年", months: 12 },
  730: { label: "2 年", months: 24, sample: "week" },
  1095: { label: "3 年", months: 36, sample: "week" },
  1825: { label: "5 年", months: 60, sample: "month" },
  3650: { label: "10 年", months: 120, sample: "month" },
  all: { label: "全部", sample: "month" }
};
const chartState = {group:chartGroups[restored.chart] ? restored.chart : "rates",range:chartRanges[restored.range] ? restored.range : "90",hidden:new Set(),focus:null};
const group = () => chartGroups[chartState.group];
const TS = 86400000;
const dateStamp = d => Date.parse(d + "T00:00:00Z");
const trendDate = (stamp, monthly=false) => new Date(stamp).toISOString().slice(0,monthly ? 7 : 10);
const chartStart = dateStamp("2015-01-01");
const hasReferencePeriods = item => ["week","month","quarter"].includes(item.dateType);
function latestAtOrBefore(rows,date) {
  let start=0, end=rows.length;
  while (start<end) {
    const middle=Math.floor((start+end)/2);
    if (rows[middle][0]<=date) start=middle+1;
    else end=middle;
  }
  return rows[start-1];
}
function priorTooltipObservation(item, date, exactValue) {
  if (!Number.isFinite(exactValue) && hasReferencePeriods(item)) return latestAtOrBefore(item.rows,date);
}
const releaseGroups={
  cpi:"cpi",coreCpi:"cpi",cpiMoM:"cpi",coreCpiMoM:"cpi",
  pce:"pce",corePce:"pce",pceMoM:"pce",corePceMoM:"pce",
  jobs:"jobs",UNRATE:"jobs",avgHourlyYoY:"jobs",
  assets:"h41",reserves:"h41",tga:"h41",netLiq:"h41",liqDiscount:"h41"
};
function tooltipObservationDates(item,date,isPrior) {
  const group=releaseGroups[item.id];
  const release=releaseDates[group]?.[date]?.date;
  if (!date || (!isPrior && !release)) return "";
  const reference=item.dateType==="month" && release ? "所属月份 "+month(date) :
    (item.dateType==="week" ? "观测于 " : "参考期 ")+date;
  const publicationLabel=group==="h41" ? "公告日期（美东）" : "首次公布";
  const publication=release ? '<time datetime="'+release+'">'+publicationLabel+' '+release+'</time>' : "";
  return '<time datetime="'+date+'">'+reference+'</time>'+publication;
}
function plotDateAt({dates,x,start,end,calendarHover}, offset) {
  if (!calendarHover) return dates.reduce((best,d)=>Math.abs(x(d)-offset)<Math.abs(x(best)-offset) ? d : best);
  const fraction=(offset-x(start))/Math.max(1,x(end)-x(start));
  const date=start+Math.round(fraction*(end-start)/TS)*TS;
  return Math.max(start,Math.min(end,date));
}
function stepPlotDate(dates, focus, key) {
  const date=focus ?? dates.at(-1);
  return key==="ArrowLeft" ? dates.findLast(d=>d<date) ?? dates[0] : dates.find(d=>d>date) ?? dates.at(-1);
}
function shiftMonths(value, months) {
  const date = new Date(value);
  const dayOfMonth = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(dayOfMonth, lastDay));
  return date.getTime();
}
function resample(points, frequency) {
  if (!frequency || points.length < 3) return points;
  const sampled = new Map();
  for (const point of points) {
    const date = new Date(point[0]);
    const key = frequency === "month"
      ? date.toISOString().slice(0,7)
      : point[0] - (date.getUTCDay() + 6) % 7 * TS;
    sampled.set(key, point);
  }
  const lastEachPeriod = [...sampled.values()];
  if (lastEachPeriod[0] !== points[0]) lastEachPeriod.unshift(points[0]);
  return lastEachPeriod;
}
let chartCache;
function chartData() {
  if (chartCache?.group === chartState.group && chartCache?.range === chartState.range) return chartCache;
  const current = group();
  const range = chartRanges[chartState.range];
  const records = current.ids.map(id => stats[id].rows.map(([d, v]) => [dateStamp(d),v]));
  const end = Math.max(chartStart,...records.map(rows => rows.at(-1)?.[0] ?? chartStart));
  const cutoff = range.months ? shiftMonths(end,-range.months) : chartStart;
  const start = Math.max(chartStart,current.mixed ? dateStamp(trendDate(cutoff,true)+"-01") : cutoff);
  const visible = records.map(rows => rows.filter(([date]) => date >= start));
  const maps = visible.map(byDate);
  const sharedStart = current.index ? visible[0].find(([d]) => maps.every(m => m.has(d) && m.get(d) !== 0))?.[0] : null;
  const raw = current.ids.map((id,i) => {
    const values = current.index
      ? visible[i].filter(([d]) => d >= sharedStart).map(([d,v]) => [d,v / maps[i].get(sharedStart) * 100])
      : visible[i];
    const {dateType,digits,unit}=stats[id];
    const monthly=dateType==="month";
    return { id, label: current.labels[i], color: palette[i], values, observations:byDate(values), monthly,
      digits:current.panes ? digits : monthly ? 1 : 2,
      unit:current.index ? "窗口首个共同观测日=100" : current.unit ?? unit };
  });
  const sampled = current.monthly || current.frequency ? null : range.sample;
  const series = raw.map(item => ({ ...item, values: item.monthly ? item.values : resample(item.values,sampled) }));
  chartCache = { group: chartState.group, range: chartState.range, start, end, sharedStart, raw, series, sampled };
  return chartCache;
}
function trendTickLabel(date) {
  const stamp = new Date(date).toISOString().slice(0,10);
  const months = chartRanges[chartState.range].months;
  if (!months || months >= 36) return stamp.slice(0,4);
  if (months >= 12 || group().monthly) return stamp.slice(0,7).replace("-","/");
  return day(stamp);
}
function drawTrendTicks(ctx, width, height, x, start, end, labelFor=trendTickLabel) {
  const count = width < 470 ? 4 : 6;
  const used = new Set();
  const endLabel = labelFor(end);
  for (let i=0; i<count; i++) {
    const date = start + (end-start)*i/(count-1);
    const label = labelFor(date);
    if (used.has(label) || (label === endLabel && i>0 && i<count-1)) continue;
    used.add(label);
    ctx.textAlign = i === 0 ? "left" : i === count-1 ? "right" : "center";
    ctx.fillStyle = "#94a7c3";
    ctx.fillText(label,x(date),height-8);
  }
  ctx.textAlign = "left";
}
function canvasContext(canvas) {
  const rect = canvas.getBoundingClientRect();
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  if (!width || !height) return null;
  const scale = Math.max(1,Math.min(devicePixelRatio, 2));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale,0,0,scale,0,0);
  return { ctx, width, height };
}
function pathPoints(ctx, points, x, y, dateGap = Infinity) {
  ctx.beginPath();
  points.forEach(([date,val],i) => {
    const previous = points[i - 1]?.[0];
    ctx[!i || date - previous > dateGap ? "moveTo" : "lineTo"](x(date), y(val));
  });
}
function drawMini(canvas, item, forceColor) {
  const surface = canvasContext(canvas);
  if (!surface || item.rows.length < 2) return;
  const { ctx, width, height } = surface;
  const detail = canvas.id === "detail-spark";
  const values = item.rows.slice(-(detail ? 90 : 19)).map(row => row[1]);
  const high = Math.max(...values);
  const low = Math.min(...values);
  const base = height - 3;
  const position = val => high === low ? height * .55 : base - (val-low)/(high-low)*(height-8);
  const size = (width-4)/(values.length-1);
  const color = forceColor || (delta(item) < 0 ? "#f697a2" : "#78b3ff");
  ctx.beginPath();
  values.forEach((v,i) => ctx[i ? "lineTo" : "moveTo"](2+i*size,position(v)));
  ctx.strokeStyle = color;
  ctx.lineWidth = detail ? 2.1 : 1.6;
  ctx.lineJoin = "round";
  ctx.stroke();
  ctx.lineTo(width-2,height);
  ctx.lineTo(2,height);
  ctx.closePath();
  const gradient = ctx.createLinearGradient(0,1,0,height);
  gradient.addColorStop(0,color+"58");
  gradient.addColorStop(1,color+"00");
  ctx.fillStyle = gradient;
  ctx.fill();
}
function drawMinis() {
  $$("[data-mini]").forEach(canvas => drawMini(canvas,stats[canvas.dataset.mini]));
}
function sensibleStep(span) {
  const rough = span / 4;
  const scale = 10 ** Math.floor(Math.log10(rough));
  return scale * ([1,2,2.5,5,10].find(step => step >= rough/scale) || 10);
}
function trendValue(series,value) {
  if (!Number.isFinite(value)) return "—";
  const suffix = series.unit==="%" ? "%" : series.unit==="万人" ? " 万人" : "";
  return num(value,series.digits)+suffix;
}
function trendScale(series,nonnegative) {
  const values = series.flatMap(s => s.values.map(([,value])=>value));
  const low = Math.min(...values);
  const high = Math.max(...values);
  const step = sensibleStep(Math.max(high-low,.25));
  const paddedMin = Math.floor((low-step*.10)/step)*step;
  const min = nonnegative && low>=0 ? Math.max(0,paddedMin) : paddedMin;
  const max = Math.ceil((high+step*.10)/step)*step;
  const digits = step < .1 || step < 1 && Math.round(step*10) !== step*10 ? 2 : step < 1 ? 1 : 0;
  return {min,max,step,digits};
}
function drawTrendPane(ctx,pane,area,options) {
  const {top,bottom,left,right,x}=area;
  const {min,max,step,digits}=pane.scale;
  const {mixed,gap,fill,focus,points}=options;
  const y = value => bottom-(value-min)/(max-min)*(bottom-top);
  ctx.fillStyle = "#a3b4ce";
  ctx.fillText(pane.label,2,top-11);
  for (let level=min; level<=max+step*.001; level+=step) {
    const ordinate=y(level);
    const isZero=Math.abs(level)<1e-9 && min<0;
    ctx.strokeStyle=isZero ? "#617892" : "#243550";
    ctx.lineWidth=1;
    ctx.setLineDash(isZero ? [4,4] : []);
    ctx.beginPath();
    ctx.moveTo(left,ordinate);
    ctx.lineTo(right,ordinate);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle="#94a7c3";
    ctx.fillText(num(+level.toFixed(6),digits),2,ordinate+3);
  }
  pane.series.forEach((s,i) => {
    if (fill && !i && !s.monthly) {
      pathPoints(ctx,s.values,x,y);
      ctx.lineTo(x(s.values.at(-1)[0]),bottom);
      ctx.lineTo(x(s.values[0][0]),bottom);
      ctx.closePath();
      const gradient=ctx.createLinearGradient(0,top,0,bottom);
      gradient.addColorStop(0,s.color+"32");
      gradient.addColorStop(1,s.color+"00");
      ctx.fillStyle=gradient;
      ctx.fill();
    }
    pathPoints(ctx,s.values,x,y,(s.monthly ? 45 : gap)*TS);
    ctx.strokeStyle=s.color;
    ctx.lineWidth=i===0 ? 2.15 : 1.8;
    ctx.lineJoin="round";
    ctx.setLineDash(s.id==="EFFR" || (mixed && s.monthly) ? [5,3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
    const markers=mixed && s.monthly && s.values.length<=12 ? s.values : s.values.slice(-1);
    ctx.fillStyle=s.color;
    for (const [date,value] of markers) {
      ctx.beginPath();
      ctx.arc(x(date),y(value),3,0,Math.PI*2);
      ctx.fill();
    }
  });
  if (focus==null) return;
  ctx.strokeStyle="#829ec8";
  ctx.lineWidth=1;
  ctx.setLineDash([4,4]);
  ctx.beginPath();
  ctx.moveTo(x(focus),top);
  ctx.lineTo(x(focus),bottom);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const s of pane.series) {
    const point=points.get(s.id);
    if (!point) continue;
    ctx.beginPath();
    ctx.fillStyle=s.color;
    ctx.arc(x(point[0]),y(point[1]),3.5,0,Math.PI*2);
    ctx.fill();
  }
}
let plot = null;
function drawTrend() {
  const canvas=$("#trend");
  const tooltip=$("#trend-tip");
  const view=chartData();
  const {index,unit,mixed,panes:configs}=group();
  const enabled=view.series.filter(s=>!chartState.hidden.has(s.id));
  const series=enabled.filter(s=>s.values.length);
  const panes=configs ? configs.map(config=>({
    label:config.label, series:series.filter(s=>config.ids.includes(s.id))
  })).filter(pane=>pane.series.length) : [{label:index ? "期初 = 100" : unit,series}];
  canvas.toggleAttribute("data-stacked",Boolean(configs));
  if (configs) canvas.style.setProperty("--trend-panes",panes.length);
  const surface=canvasContext(canvas);
  if (!surface) return;
  if (!series.length) {
    plot=null;
    tooltip.hidden=true;
    return;
  }
  const {ctx,width,height}=surface;
  ctx.font='11px "Segoe UI", "Microsoft YaHei", sans-serif';
  for (const pane of panes) pane.scale=trendScale(pane.series,chartState.group==="rates");
  const labelWidth=Math.max(...panes.map(({scale:{min,max,digits}})=>
    Math.max(ctx.measureText(num(min,digits)).width,ctx.measureText(num(max,digits)).width)));
  const left=Math.max(width<470 ? 39 : 47,Math.ceil(labelWidth)+12);
  const right=width-16;
  const x=date=>left+(date-view.start)/Math.max(view.end-view.start,TS)*(right-left);
  const dates=[...new Set(series.flatMap(s=>s.values.map(([date])=>date)))].sort((a,b)=>a-b);
  const calendarHover=enabled.some(s=>hasReferencePeriods(stats[s.id]) && stats[s.id].rows.length);
  plot={dates,x,start:view.start,end:view.end,calendarHover};
  const focus=chartState.focus;
  const points=new Map();
  if (focus!=null) {
    for (const s of series) points.set(s.id,s.values.find(([date])=>date===focus));
  }
  const gap=view.sampled==="month" ? 45 : view.sampled==="week" ? 15 : 14;
  const paneHeight=(height-29)/panes.length;
  panes.forEach((pane,i)=>{
    const top=i*paneHeight+22;
    const bottom=(i+1)*paneHeight-(i<panes.length-1 ? 12 : 0);
    drawTrendPane(ctx,pane,{top,bottom,left,right,x},{mixed,gap,fill:!configs && !view.sampled,focus,points});
  });
  drawTrendTicks(ctx,width,height,x,view.start,view.end);
  if (focus==null) {
    tooltip.hidden=true;
    return;
  }
  const focusDate=trendDate(focus);
  const tooltipLines=enabled.filter(s=>s.values.length || hasReferencePeriods(stats[s.id])).map(s=>{
    const item=stats[s.id];
    const value=s.observations.get(focus);
    const prior=priorTooltipObservation(item,focusDate,value);
    const dates=tooltipObservationDates(item,prior?.[0] ?? (Number.isFinite(value) ? focusDate : null),Boolean(prior));
    return '<div><span style="color:'+s.color+'">'+s.label+'</span><b>'+
      trendValue(s,prior?.[1] ?? value)+dates+'</b></div>';
  });
  tooltip.innerHTML="<strong>"+trendDate(focus,group().monthly)+"</strong>"+tooltipLines.join("");
  tooltip.hidden=false;
  const tooltipWidth=tooltip.offsetWidth;
  tooltip.style.left=Math.max(4,Math.min(width-tooltipWidth-3,x(focus)+(x(focus)>width*.64 ? -tooltipWidth-12 : 12)))+"px";
}
function drawCurve() {
  const surface = canvasContext($("#curve"));
  if (!surface) return;
  const {ctx,width,height} = surface;
  const ids = ["DGS3MO","DGS1","DGS2","DGS5","DGS10","DGS30"];
  const labels = ["3 月","1 年","2 年","5 年","10 年","30 年"];
  const series = ids.map(id => byDate(data[id]));
  const dates = data.DGS10.map(([d]) => d).filter(d => series.every(s => s.has(d)));
  const latest = dates.at(-1);
  const compare = dates.filter(d => dateStamp(latest)-dateStamp(d) >= 30*TS).at(-1);
  const values = [latest,compare].map(date => series.map(s => s.get(date)));
  const min=Math.floor(Math.min(...values.flat())*2)/2-.1;
  const max=Math.ceil(Math.max(...values.flat())*2)/2;
  const x = i=> 40 + i*(width-58)/(ids.length-1);
  const y = val=> height-32-(val-min)/(max-min)*(height-53);
  ctx.font='11px "Segoe UI", "Microsoft YaHei", sans-serif';
  const steps=[min+.1,min+.6,min+1.1,min+1.6,min+2.1].filter(value => value <= max+.02);
  for (const step of steps) {
    ctx.strokeStyle="#283950";
    ctx.lineWidth=1;
    ctx.beginPath();
    ctx.moveTo(40,y(step));
    ctx.lineTo(width-18,y(step));
    ctx.stroke();
    ctx.fillStyle="#94a7c3";
    ctx.fillText(num(step,1)+"%",2,y(step)+3);
  }
  values.forEach((line,index) => {
    pathPoints(ctx,line.map((val,i)=>[i,val]),x,y);
    ctx.strokeStyle=index ? "#a38ab8" : palette[0];
    ctx.lineWidth=index ? 1.6 : 2.4;
    ctx.setLineDash(index ? [5,4] : []);
    ctx.stroke();
    ctx.setLineDash([]);
    if (!index) line.forEach((val,i)=>{
      ctx.beginPath();
      ctx.fillStyle=palette[0];
      ctx.arc(x(i),y(val),3.4,0,Math.PI*2);
      ctx.fill();
    });
  });
  ctx.textAlign="center";
  ctx.fillStyle="#a3b5d0";
  labels.forEach((label,i)=>ctx.fillText(label,x(i),height-10));
  ctx.textAlign="left";
  $("#curve-date").textContent = latest + " 与约一月前对比";
  $("#curve-points").innerHTML = '<span><i style="color:#6dadff">●</i>' + day(latest) + ' · ' + num(values[0][0]) + '% 至 ' + num(values[0].at(-1)) + '%</span><span><i style="color:#b796ff">┅</i>' + day(compare) + '</span>';
  $("#curve-change").innerHTML = labels.map((label,i)=>{
    const bp=Math.round((values[0][i]-values[1][i])*100);
    return '<span>'+label+'<b class="'+tone(bp)+'">'+signed(bp,0)+' bp</b></span>';
  }).join("");
}
function controls(selector, list, selected, attr) {
  $(selector).innerHTML=list.map(([id, label])=>'<button type="button" data-'+attr+'="'+id+'" aria-pressed="'+(id===selected)+'">'+label+'</button>').join("");
}
function renderChart() {
  const view = chartData();
  $("#chart-title").textContent=group().title;
  $("#chart-subtitle").textContent=group().sub;
  controls("#chart-tabs",Object.entries(chartGroups).map(([id,v])=>[id,v.label]),chartState.group,"chart");
  const ranges=Object.entries(chartRanges).map(([id,v])=>[id,v.label]);
  controls("#ranges",ranges,chartState.range,"range");
  $("#range-select").innerHTML=ranges.map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join("");
  $("#range-select").value=chartState.range;
  const marketFrequency = view.sampled === "month" ? "每月最后观测" : view.sampled === "week" ? "每周最后观测" : "日度观测";
  const frequency = group().frequency ?? (group().monthly ? "月度原值" : marketFrequency + (group().mixed ? " · 同比月度原值" : ""));
  $("#chart-range-info").textContent=(chartState.range==="all" ? "2015 年起 · " : "")+frequency;
  $("#legend").innerHTML=view.raw.map(series=>{
    const point=series.values.at(-1);
    const value=trendValue(series,point?.[1]);
    const date=point ? trendDate(point[0],series.monthly) : "";
    const period=date ? '<time datetime="'+date+'">'+date+'</time>' : "";
    return '<button type="button" data-legend="'+series.id+'" aria-pressed="'+!chartState.hidden.has(series.id)+'"><i style="--series-color:'+series.color+'"></i>'+series.label+' <b>'+value+'</b>'+period+'</button>';
  }).join("");
  drawTrend();
}
function selectChartRange(range) {
  chartState.range=range;
  chartState.focus=null;
  renderChart();
}
$("#range-select").addEventListener("change",event=>selectChartRange(event.currentTarget.value));
const trend=$("#trend");
function focusTrendAt(event) {
  if (!plot) return;
  const date=plotDateAt(plot,event.clientX-trend.getBoundingClientRect().left);
  if (date===chartState.focus) return;
  chartState.focus=date;
  drawTrend();
}
trend.addEventListener("pointermove",event=>{if(event.pointerType!=="touch")focusTrendAt(event);});
trend.addEventListener("pointerleave",event=>{
  if (event.pointerType==="touch") return;
  chartState.focus=null;
  drawTrend();
});
trend.addEventListener("pointerdown",event=>{if(event.pointerType==="touch")focusTrendAt(event);});
trend.addEventListener("keydown",event=>{
  if (!plot || !["ArrowLeft","ArrowRight","Escape"].includes(event.key)) return;
  event.preventDefault();
  chartState.focus=event.key==="Escape" ? null : stepPlotDate(plot.dates,chartState.focus,event.key);
  drawTrend();
});
trend.addEventListener("blur",()=>{chartState.focus=null;drawTrend();});

const markets = ["SP500","NASDAQCOM","DTWEXBGS","DEXCHUS","gold","DCOILWTICO","CBBTCUSD","VIXCLS","BAMLH0A0HYM2"];
let marketFilter="全部";
function renderMarkets() {
  const options = ["全部","权益","外汇","商品","加密","风险"].map(label=>[label,label]);
  controls("#market-filter",options,marketFilter,"market");
  $("#market-table").innerHTML=table(["资产", "类型", "最新值", "较上期", "近 5 期", "观测", "近期走势"],markets
    .map(id=>stats[id]).filter(item=>marketFilter==="全部" || item.group===marketFilter)
    .map(item=>[rowLink(item.name,item.id),'<span class="dim">'+item.group+'</span>',"<strong>"+valueCell(item)+"</strong>",displayDelta(item),displayDelta(item,5),observation(item),mini(item)||"—"]));
  drawMinis();
}
const events = Object.values(calendar).flat().sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))
  .map(item=>({...item,done:new Date(item.date+"T"+item.time+":00+08:00")<=new Date()}));
let calendarFilter="全部";
function renderCalendar() {
  controls("#calendar-filter",["全部","时间已过","待发布"].map(l=>[l,l]),calendarFilter,"calendar");
  const relevant=events.filter(e=>calendarFilter==="全部" || e.done===(calendarFilter==="时间已过"));
  const shown=relevant.filter(e=>e.done).slice(-6).concat(relevant.filter(e=>!e.done).slice(0,12));
  $("#calendar-list").innerHTML=shown.map(e=>
    '<button type="button" class="calendar-item" data-info="'+e.id+'"><time datetime="'+e.date+'T'+e.time+':00+08:00"><span>'+day(e.date)+'</span> '+e.time+'</time><span>'+e.name+'<small>'+e.result+'</small></span>'+chip(e.done?"时间已过":"待发布",e.done?"mint":"blue")+'</button>').join("") || "<p>暂无可展示的官方排程</p>";
}
function briefing() {
  const [curveDate,spread]=last(stats.slope);
  const [repoDate,funding]=last(stats.repoGap);
  const reserveChange=delta(stats.reserves);
  const pcePeriod=observation(stats.corePce);
  return [
    {theme:"政策",style:"gold",title:"政策目标与核心物价",
      text:"联邦基金目标区间 "+valueCell(stats.policy)+"。"+pcePeriod+" 核心 PCE 同比 "+valueCell(stats.corePce)+"。",
      evidence:"最近调整生效日 "+(policyEffective ?? "—")+"，核心 PCE 季调环比 "+valueCell(stats.corePceMoM)+"（"+observation(stats.corePceMoM)+"）。",
      revision:"观察核心环比、就业与收入变化，并结合会前定价判断政策意外。",
      links:[source.fomc,source.pce]},
    {theme:"曲线",style:"blue",title:spread>0?"长端高于短端":spread<0?"收益率曲线倒挂":"期限利差接近零",
      text:(curveDate ?? "—")+" · 10 年期 "+num(cmt10.get(curveDate))+"%，2 年期 "+num(cmt2.get(curveDate))+"%，利差 "+signed(spread,0)+" bp。",
      evidence:"采用两端最后一个共同观测日。10 年实际收益率和盈亏平衡通胀可用于拆解名义收益率。",
      revision:"结合 TIPS、政策预期和期限溢价区分近期利差的来源。",
      links:[source.fred("DGS2"),source.fred("DGS10"),source.fred("DFII10")]},
    {theme:"流动性",style:"mint",title:reserveChange>0?"银行准备金增加":reserveChange<0?"银行准备金下降":"银行准备金观察",
      text:observation(stats.reserves)+" · 准备金变化 "+deltaText(stats.reserves,reserveChange)+"。"+(repoDate ?? "—")+" SOFR−IORB "+signed(funding,0)+" bp。",
      evidence:"准备金 "+valueCell(stats.reserves)+"，TGA 较前期 "+deltaText(stats.tga,delta(stats.tga))+"。资金利差为同日比较。",
      revision:"结合隔夜利差的持续性、EFFR 以及工具用量检验融资压力。",
      links:[source.balance,source.fred("SOFR"),source.fred("IORB")]}
  ];
}
function renderBrief() {
  $("#hero-policy").textContent="联邦基金目标区间 "+policyValue+"%";
  $("#brief-list").innerHTML=briefing().map(x=>'<article class="brief-item"><h4>'+chip(x.theme,x.style)+x.title+'</h4><p>'+x.text+'</p></article>').join("");
}
const sources = links => links?.length ? '<div class="sources">'+links.map(([name,url])=>
  '<a target="_blank" rel="noopener noreferrer" href="'+escape(url)+'">'+escape(name)+'</a>').join("")+'</div>' : "";
const heading = title => '<h2 id="detail-title">'+title+'</h2>';
const modalNotes = {
  method: {
    title:"数据来源与说明",
    paragraphs:["后端定时采集并支持手动刷新。各指标标示来源原始观测日，月度数据用参考月份。刷新状态中可查看各来源的本次结果与上次成功时间。",
      "趋势图的全部范围始于 2015 年。中长期图形按周或月保留期内最后一条观测，通胀保持月度原值。导出保存当前范围和图例选择下的原频率数据。市场表的“较上期”和“近 5 期”分别比较前 1、5 个有效观测。",
      "宏观解读采用可查看证据与反证的本地规则。历史序列可能含编制时已修订的数据，事件回测应另行取用发布时版本。"],
    links:[["FRED · 经济数据","https://fred.stlouisfed.org/"],source.alfred,source.h41,source.schedule,source.qra]
  },
  fomc: {
    title:"联邦基金目标区间",
    paragraphs:["当前目标区间 "+policyValue+"%，最近调整生效日 "+(policyEffective ?? "—")+"。以美联储公告和 FRED 的上下限为准。"],
    links:[source.fomc,source.implementation,source.meeting]
  },
  "sync-status": {
    title:"数据刷新状态",
    paragraphs:["后端按 "+(status.timezone ?? "Asia/Shanghai")+" "+(status.daily_at ?? "07:30")+" 每日同步。来源失败时沿用已保存的观测。"],
    links:[["查看来源明细（JSON）","/api/status"]]
  },
  curves: {
    title:"收益率曲线口径",
    paragraphs:["期限曲线比较同一观测日的 3 个月、1 年、2 年、5 年、10 年和 30 年常数期限收益率。约一月前使用至少相隔 30 个日历日的最近可比观测。",
      "10 年减 2 年利差使用同一观测日。国债曲线体现未来短端利率路径与期限溢价。实际收益率与盈亏平衡通胀用同日数据拆解。"],
    links:[source.yields,source.fred("DGS10"),source.fred("DFII10")]
  },
  balance: {
    title:"美元流动性的三水池",
    paragraphs:["准备金与财政部现金 TGA 采用联储周三点值。ON RRP 单列日度值，其金额以十亿美元计。总资产结构条依次显示准备金、TGA、同日 ON RRP 与其他未列项目。",
      "净流动性代理按同一周三的 WALCL − TGA − ON RRP 计算，结果还含纸币、其他逆回购、其他负债及资本。关注准备金是否与资金压力一起变化。"],
    links:[source.balance,source.fred("WRBWFRBL"),source.fred("WDTGAL"),source.fred("RRPONTSYD")]
  },
  qra: {
    title:"季度净融资与再融资组合",
    paragraphs:["净融资表取美国财政部最近一次市场化借款披露，区分当前及下一季度的估算与上一季度实绩。",
      "再融资组合是单独声明中的一批证券，记录到期置换和新现金。季度净借款和再融资组合采用各自的公告日期。"],
    links:[source.qra,source.refund]
  }
};
const details = $("#details");
const search = $("#search");
let previousFocus = null;
function formatRefreshResult(source) {
  if (source.state==="failed") return escape("沿用旧值 · "+(source.error ?? "获取失败"));
  const {added=0,revised=0,metadata_changed=false}=source.changes ?? {};
  const changes=[added ? "新增 "+added : "", revised ? "修订 "+revised : "", metadata_changed ? "公告或排程变化" : ""].filter(Boolean);
  if (source.state==="partial") {
    return escape("部分成功 · "+(source.missing ?? []).join("、")+(changes.length ? " · "+changes.join(" · ") : ""));
  }
  return escape(changes.join(" · ") || (source.changes ? "已检查 · 无新观测" : "已检查"));
}
function formatSourceDates(latest) {
  const entries=Object.entries(latest ?? {});
  if (!entries.length) return "—";
  const dates=[...new Set(entries.map(([,date])=>date))].sort();
  const heading=dates.length===1 ? dates[0] : dates[0]+" 至 "+dates.at(-1);
  if (entries.length===1) return escape(heading);
  return '<details class="source-observations"><summary>'+escape(heading)+'</summary>'+
    entries.map(([key,date])=>'<div>'+escape(key)+' · '+escape(date)+'</div>').join("")+'</details>';
}
function openDetails(id, origin) {
  if (search.open) search.close();
  if (!details.open) previousFocus = origin;
  const item=stats[id];
  if (item) {
    const hasRows=item.rows.length>0;
    const guide=typeof liquidityGuides!=="undefined" ? liquidityGuides[id] : null;
    const guideHtml=guide ? '<div class="detail-guide">'+
      '<p class="detail-guide-row"><strong>定义</strong>'+escape(guide.what)+'</p>'+
      '<p class="detail-guide-row"><strong>怎么看</strong>'+escape(guide.how)+'</p>'+
      (guide.range ? '<p class="detail-guide-row is-range"><strong>观察参考</strong>'+escape(guide.range)+'</p>' : '')+
      '</div>' : '';
    $("#detail-body").innerHTML=heading(item.name)+'<div class="detail-metric"><strong>'+(hasRows ? valueCell(item) : "待接入")+'</strong><span>'+(hasRows ? observation(item,false) : "等待 API 数据")+'</span></div>'+
      guideHtml+
      (item.note ? "<p>"+(guide ? "<strong>计算与口径：</strong>" : "")+item.note+"</p>" : "")+
      (item.rows.length>1 ? '<canvas id="detail-spark" aria-label="近期趋势"></canvas>' : "")+
      sources(item.sources);
  } else if (id==="liq-glossary") {
    const totalCount=new Set(Object.values(liquidityViews).flatMap(v=>v.ids)).size;
    const groupHtml=Object.entries(liquidityGroups).map(([groupId,groupName])=>{
      const views=Object.values(liquidityViews).filter(view=>view.group===groupId);
      const sections=views.map(view=>{
        const itemsHtml=view.ids.map(metricId=>{
          const m=liqMeasures[metricId];
          const g=liquidityGuides[metricId];
          if (!m || !g) return "";
          const [,val]=last(m);
          return '<div class="glossary-item"><div class="glossary-item-head"><strong>'+escape(m.name)+'</strong><b>'+escape(liquidityValue(m,val))+'</b></div>'+
            '<p class="liq-guide-row"><strong>定义</strong>'+escape(g.what)+'</p>'+
            '<p class="liq-guide-row"><strong>怎么看</strong>'+escape(g.how)+'</p>'+
            (g.range ? '<p class="liq-guide-row is-range"><strong>观察参考</strong>'+escape(g.range)+'</p>' : '')+
            '</div>';
        }).join("");
        return '<section class="glossary-view"><h4>'+escape(view.name)+'</h4><div class="glossary-list">'+itemsHtml+'</div></section>';
      }).join("");
      return '<section class="glossary-group"><h3>'+escape(groupName)+'</h3>'+sections+'</section>';
    }).join("");
    $("#detail-body").innerHTML=heading("流动性监测 · 全部指标指南")+"<p>汇总宏观流动性、融资流动性与市场流动性三大模块共 "+totalCount+" 项指标的定义、读图方法与观察区间。</p>"+groupHtml;
  } else if (id==="liq-api") {
    $("#detail-body").innerHTML=heading("流动性数据接口")+
      '<p>公开 API 由 Python 后端采集。通过数据刷新状态查看来源和原始观测。各序列保留原始日期和单位。</p>'+
      sources([["仪表板数据（JSON）","/api/dashboard"],["来源状态（JSON）","/api/status"]]);
  } else if (id==="sync-status") {
    const current=window.latestCompassStatus ?? status;
    const records=Object.entries(current.sources ?? {});
    $("#detail-body").innerHTML=heading("数据刷新状态")+
      '<p data-freshness-summary>检查成功表示来源返回了可用数据。「最新观测」显示各指标的交易日、参考期或公告日期。周度、月度及季度数据按各自的发布时间更新。</p>'+
      "<p>自动检查时间 "+escape(current.timezone ?? "Asia/Shanghai")+" "+escape(current.daily_at ?? "07:30")+"。</p>"+
      table(["来源","本次结果","最新观测","检查时间"],records.map(([name,item])=>[
        escape(name),formatRefreshResult(item),formatSourceDates(item.latest),
        escape(item.checked_at?.replace("T"," ").slice(0,19) ?? "—")
      ]));
  } else if (id==="brief") {
    $("#detail-body").innerHTML=heading("宏观解读的证据与反证")+
      briefing().map(x=>"<article><h3>"+x.title+"</h3><p><strong>证据</strong> "+x.evidence+"</p><p><strong>何时改判</strong> "+x.revision+"</p>"+sources(x.links)+"</article>").join("");
  } else {
    const event=events.find(x=>x.id===id);
    const note=modalNotes[id] ?? (event ? {title:event.name, paragraphs:[event.date+" "+event.time+"（北京时间） · "+event.agency,event.result],links:event.links} : null);
    if (!note) return;
    $("#detail-body").innerHTML=heading(note.title)+note.paragraphs.map(p=>"<p>"+p+"</p>").join("")+sources(note.links);
  }
  if (!details.open) details.showModal();
  if (item && $("#detail-spark")) drawMini($("#detail-spark"),item,palette[0]);
}
details.addEventListener("close",()=>{
  if (previousFocus instanceof HTMLElement && document.contains(previousFocus)) previousFocus.focus({preventScroll:true});
});
function renderSearch() {
  const query=$("#search-input").value.trim().toLowerCase();
  const items=[...Object.values(stats),{id:"fomc",name:"美联储 12 月利率决议"},{id:"qra",name:"美国财政部季度融资"},{id:"balance",name:"美元流动性三水池"}];
  const picks=query ? items.filter(item=>[item.name,item.id,...(item.sources??[]).map(s=>s[0])].join(" ").toLowerCase().includes(query)) :
    ["policy","DGS10","reserves","corePce","qra","gold"].map(id=>items.find(item=>item.id===id));
  $("#search-results").innerHTML=picks.length ? picks.map(item=>'<button type="button" class="search-result" data-info="'+item.id+'"><span>'+item.name+
    '</span><small>'+(item.rows ? (item.rows.length ? valueCell(item) : "待接入") : "数据专题")+'</small></button>').join("") : "<p>没有匹配指标。试试 CPI、黄金、SOFR 或美债。</p>";
}
function openSearch() {
  if (details.open || search.open) return;
  $("#search-input").value="";
  renderSearch();
  search.showModal();
  $("#search-input").focus();
}
const toast=$("#toast");
let toastTimer;
function notify(message) {
  toast.textContent=message;
  toast.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{toast.hidden=true;},2450);
}
function downloadObservations(filename, rows) {
  const csvCell = value => /[",\r\n]/.test(String(value)) ? '"' + String(value).replace(/"/g,'""') + '"' : value;
  const csv="﻿"+[["观测日期","指标代码","名称","值","单位"],...rows].map(row=>row.map(csvCell).join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");
  a.href=url;
  a.download=filename;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
  notify("已导出当前图表的 "+rows.length+" 条观测");
}
function exportCsv() {
  const label=chartRanges[chartState.range].label.replace(" ","");
  const rows=chartData().raw.filter(series=>!chartState.hidden.has(series.id)).flatMap(series=>
    series.values.map(([date,value])=>[trendDate(date),series.id,series.label,+value.toFixed(6),series.unit])
  ).sort((a,b)=>a[0].localeCompare(b[0]));
  downloadObservations("宏观罗盘_"+group().label+"_"+label+"_"+snapshotDate+".csv",rows);
}
document.addEventListener("click",event=>{
  const button=event.target.closest("button");
  if (!button) return;
  const {info,close,chart,range,legend,market,calendar}=button.dataset;
  if (info) openDetails(info,search.open ? $("#search-open") : button);
  if (close) document.getElementById(close).close();
  if (chart) {
    chartState.group=chart;
    chartState.hidden.clear();
    chartState.focus=null;
    renderChart();
    $('button[data-chart="'+chart+'"]').focus({preventScroll:true});
  }
  if (range) {
    selectChartRange(range);
    $('button[data-range="'+range+'"]').focus({preventScroll:true});
  }
  if (legend) {
    if (chartState.hidden.has(legend)) chartState.hidden.delete(legend);
    else if (chartState.hidden.size===group().ids.length-1) return notify("请保留至少一个指标");
    else chartState.hidden.add(legend);
    chartState.focus=null;
    renderChart();
    $('button[data-legend="'+legend+'"]').focus({preventScroll:true});
  }
  if (market) {
    marketFilter=market;
    renderMarkets();
    $('button[data-market="'+market+'"]').focus({preventScroll:true});
  }
  if (calendar) {
    calendarFilter=calendar;
    renderCalendar();
    $('button[data-calendar="'+calendar+'"]').focus({preventScroll:true});
  }
});
for (const modal of [details,search]) {
  modal.addEventListener("click",event=>{if(event.target===modal)modal.close();});
}
$("#search-open").addEventListener("click",openSearch);
$("#search-input").addEventListener("input",renderSearch);
$("#search-input").addEventListener("keydown",event=>{
  if (event.key==="Enter") {
    event.preventDefault();
    $(".search-result",search)?.click();
  }
});
$("#export-chart").addEventListener("click",exportCsv);
document.addEventListener("keydown",event=>{
  if (event.key!=="/" || event.ctrlKey || event.metaKey || event.altKey || /INPUT|TEXTAREA/.test(event.target.tagName)) return;
  event.preventDefault();
  openSearch();
});
const nav=$$(".nav a");
function activeSection() {
  const anchorOffset=$(".site-header").offsetHeight+30;
  const active=nav.filter(link=>$(link.hash).getBoundingClientRect().top<=anchorOffset).at(-1)??nav[0];
  for (const link of nav) {
    if (link===active) link.setAttribute("aria-current","location");
    else link.removeAttribute("aria-current");
  }
}
let frame;
addEventListener("scroll",()=>{
  if (frame) return;
  frame=requestAnimationFrame(()=>{frame=0;activeSection();});
},{passive:true});

renderTicker();
renderMetrics();
renderRates();
renderBalance();
renderQra();
renderEconomy();
renderMarkets();
renderCalendar();
renderBrief();
renderChart();
drawCurve();
drawMinis();
activeSection();
let sizeTask;
addEventListener("resize",()=>{
  clearTimeout(sizeTask);
  sizeTask=setTimeout(()=>{drawTrend();drawCurve();drawMinis();activeSection();},80);
});

const historySection = $("#history");
const historyEntry = $("#history-open");
const historyFocus = $("#history-focus");
const historyA = $("#history-a");
const historyB = $("#history-b");
const historySlider = $("#history-slider");
const quarterKeys = historyRows.map(row => row.key);
const historyIndex = key => quarterKeys.indexOf(key);
const historyLookup = key => historyRows[historyIndex(key)];
const lastComplete=historyRows.filter(row=>!row.snapshot).at(-1)?.key ?? quarterKeys.at(-1);
const lastQuarter=quarterKeys.at(-1);
let pinnedQuarter=historyIndex(lastQuarter);
$("#history-coverage").textContent=quarterKeys[0]+" 至 "+lastQuarter+" · 选择季度，同步查看利率、通胀、融资与流动性";
const curveTerms = ["3 月","1 年","2 年","5 年","10 年","30 年"];
const quarterColors = ["#efc77d", "#60d6d9"];
const historyPresets = [
  ["2020 Q2","2022 Q2","疫情冲击 / 通胀高点"],
  ["2022 Q2","2024 Q3","加息阶段 / 首次降息"],
  [lastComplete,lastQuarter,"最近完整季度 / 最新季度"]
];
const historyTableTexts = {
  quarter: row => row.snapshot ? "季中快照" : "季末观测",
  key: row => row.key + (row.snapshot ? " · 季中" : ""),
  amount: value => Number.isFinite(value) ? num(value, 0) : "—",
  pct: (value, digits = 2) => Number.isFinite(value) ? num(value, digits) + "%" : "—",
  bp: value => Number.isFinite(value) ? signed(value, 0) + " bp" : "—"
};
const historyFigure = (value, meta = "", status = "") => '<strong class="history-data-number">' + value + '</strong>' + status + (meta ? '<small>' + meta + '</small>' : "");
const displayedDebt = row => row.finance.actual ?? row.finance.estimate;
const trackItems = [
  { id:"yield", label:"10 年期美债", color:"#76afff", value:row => row.curve.values[4],
    format:value => historyTableTexts.pct(value) },
  { id:"inflation", label:"美国 CPI 同比", color:"#efc77d", value:row => row.inflation.cpi.value,
    format:value => historyTableTexts.pct(value,1) },
  { id:"finance", label:"季度净融资", color:"#bfa4ff", value:row => displayedDebt(row)?.amount,
    format:value => historyTableTexts.amount(value) + " 亿", zero:true, uncertain:row => !row.finance.actual },
  { id:"liquidity", label:"准备金较前季末", color:"#60d6d9", value:row => row.liquidity.delta.reserves,
    format:value => signed(value,0) + " 亿", zero:true }
];

modalNotes["history-method"] = {
  title:"历史研究的数据口径",
  paragraphs:[
    "从 2018 Q1 起。完整季度采用季末前最后一个各期限都有数据的交易日。政策利率、通胀与流动性各自保留原观测日期，季中按最新可比观测更新。",
    "CPI 使用美国总体 CPI-U 非季调指数的同月同比。核心 PCE 用 BEA 指数计算同比。完整季度取季末月，未结束季度只使用本季已发布月份。没有上年同月基期时同比留空。历史序列使用当前官方归档版本，原始发布时间与后续修订应另行用于事件回测。",
    "财政净融资采用美国财政部的私人持有净市场化借款口径，保留季内公告估算与后续公告实绩和日期。季度再融资包来自单独的再融资声明，属于当次发行公告规模。季度按日历年标记。",
    "WALCL、银行准备金、TGA 取联储 H.4.1 周三点值，ON RRP 用同日操作值。周三无逆回购观测时，回退到前一个有同日数据的周三。净流动性代理 = 总资产 − TGA − ON RRP。准备金变动分解 = 总资产变化 − TGA 变化 − ON RRP 变化 − 其余项目变化。其余项目涵盖流通货币、其他逆回购及其他负债和资本。"
  ],
  links:[
    source.yields, source.fred("DFEDTARL"), source.fred("CPIAUCNS"), source.fred("PCEPILFE"), source.cpi, source.h41,
    source.fred("WALCL"), source.fred("WRBWFRBL"), source.fred("WDTGAL"), source.fred("RRPONTSYD"),
    ["美国财政部 · 季度融资估算档案", "https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/quarterly-refunding-archives/quarterly-refunding-financing-estimates-by-calendar-year"],
    ["美国财政部 · 再融资声明档案", "https://home.treasury.gov/policy-issues/financing-the-government/quarterly-refunding/quarterly-refunding-archives/official-remarks-on-quarterly-refunding-by-calendar-year"]
  ]
};

function showHistory(scroll = false) {
  historySection.hidden = false;
  historyEntry.setAttribute("aria-expanded","true");
  renderHistoryCompare();
  renderHistoryFocus();
  if (scroll) {
    historySection.scrollIntoView({block:"start"});
    $("#history-title").focus({preventScroll:true});
  }
}
function hideHistory() {
  historySection.hidden = true;
  historyEntry.setAttribute("aria-expanded","false");
  if (location.hash === "#history") history.replaceState(null,"","#rates");
  historyEntry.scrollIntoView({block:"center"});
  historyEntry.focus({preventScroll:true});
}
function selectQuarter(index) {
  if (index < 0 || index >= historyRows.length) return;
  pinnedQuarter = index;
  renderHistoryFocus();
}
const focusCell = (title,value,sub) => '<div class="focus-cell"><span>' + title + '</span><b>' + value + '</b><small>' + sub + '</small></div>';

function renderHistoryFocus() {
  const row = historyRows[pinnedQuarter];
  const debt = displayedDebt(row);
  historyFocus.value = row.key;
  historySlider.value = String(pinnedQuarter);
  historySlider.setAttribute("aria-valuetext",historyTableTexts.key(row));
  $("#history-focus-summary").innerHTML = [
    focusCell("锁定季度",row.key,historyTableTexts.quarter(row)),
    focusCell("10 年期美债",historyTableTexts.pct(row.curve.values[4]),row.curve.date),
    focusCell("美国 CPI 同比",historyTableTexts.pct(row.inflation.cpi.value,1),(row.inflation.cpi.month ?? "待公布") + (row.inflation.cpi.month && row.inflation.cpi.value==null ? " · 缺基期" : "")),
    focusCell("财政部净市场化借款",debt ? historyTableTexts.amount(debt.amount)+" 亿" : "—",debt ? debt.date+(row.finance.actual ? " · 实绩" : " · 估算") : "待财政部披露"),
    focusCell("准备金较前季末",signed(row.liquidity.delta.reserves,0)+" 亿",row.liquidity.date+(row.snapshot ? " · 季中" : ""))
  ].join("");
  renderTracks();
}

function trackGeometry(width) {
  const padding=15;
  const x=i=>padding+i*(width-2*padding)/(historyRows.length-1);
  return {padding,x};
}
function renderTracks() {
  trackItems.forEach(item => {
    const track = $('#history-tracks [data-track="'+item.id+'"]');
    const selected = historyRows[pinnedQuarter];
    const selectedValue = item.value(selected);
    $('strong',track).textContent = selectedValue == null ? "—" :
      item.format(selectedValue) + (item.uncertain?.(selected) ? " · 估算" : "");
    const surface = canvasContext($('canvas',track));
    if (!surface) return;
    const {ctx,width,height}=surface;
    const values=historyRows.map(item.value);
    const numeric=values.filter(Number.isFinite);
    const min = Math.min(...numeric,...(item.zero ? [0] : []));
    const max = Math.max(...numeric,...(item.zero ? [0] : []));
    const {padding,x}=trackGeometry(width);
    const y=value=>height-6-(value-min)/(max-min || 1)*(height-12);
    ctx.fillStyle="#4b98fd22";
    ctx.fillRect(x(pinnedQuarter)-4.5,0,9,height);
    ctx.lineWidth=1;
    ctx.strokeStyle="#22354e";
    for (let i=0;i<values.length;i+=4) {
      ctx.beginPath();
      ctx.moveTo(x(i),0);
      ctx.lineTo(x(i),height);
      ctx.stroke();
    }
    if (item.zero) {
      ctx.beginPath();
      ctx.moveTo(padding,y(0));
      ctx.lineTo(width-padding,y(0));
      ctx.stroke();
    }
    ctx.strokeStyle=item.color;
    ctx.lineWidth=1.8;
    for (let i=1;i<values.length;i++) {
      if (values[i-1] == null || values[i] == null) continue;
      ctx.setLineDash(historyRows[i].snapshot ? [3,3] : []);
      ctx.beginPath();
      ctx.moveTo(x(i-1),y(values[i-1]));
      ctx.lineTo(x(i),y(values[i]));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const focusX=x(pinnedQuarter);
    ctx.strokeStyle="#7bb7fd";
    ctx.lineWidth=1;
    ctx.beginPath();
    ctx.moveTo(focusX,0);
    ctx.lineTo(focusX,height);
    ctx.stroke();
    if (selectedValue != null) {
      ctx.beginPath();
      ctx.arc(focusX,y(selectedValue),3.4,0,Math.PI*2);
      ctx.fillStyle=selected.snapshot ? "#101b2d" : item.color;
      ctx.fill();
      ctx.strokeStyle=item.color;
      ctx.stroke();
    }
  });
}

function renderHistoryCurve(a,b) {
  const chart = $("#history-curve");
  const surface=canvasContext(chart);
  if (!surface) return;
  const {ctx,width,height}=surface;
  const all=[...a.curve.values,...b.curve.values];
  const step=sensibleStep(Math.max(Math.max(...all)-Math.min(...all),0.4));
  const min=Math.floor((Math.min(...all)-step*.2)/step)*step;
  const max=Math.ceil((Math.max(...all)+step*.2)/step)*step;
  const first=44, right=width-20, baseline=height-29, top=13;
  const x=i=>first+i*(right-first)/(curveTerms.length-1);
  const y=value=>baseline-(value-min)/(max-min)*(baseline-top);
  ctx.font='11px "Segoe UI", "Microsoft YaHei", sans-serif';
  for (let value=min;value<=max+step*.01;value+=step) {
    const py=y(value);
    ctx.strokeStyle="#263954";
    ctx.lineWidth=1;
    ctx.beginPath();
    ctx.moveTo(first,py);
    ctx.lineTo(right,py);
    ctx.stroke();
    ctx.fillStyle="#98accc";
    ctx.fillText(num(value,step<.1?2:1)+"%",3,py+3);
  }
  for (const [index,row] of [a,b].entries()) {
    pathPoints(ctx,row.curve.values.map((value,i)=>[i,value]),x,y);
    ctx.strokeStyle=quarterColors[index];
    ctx.lineWidth=2.15;
    ctx.setLineDash(index===1 ? [5,3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
    row.curve.values.forEach((value,i)=>{
      ctx.beginPath();
      ctx.arc(x(i),y(value),3,0,Math.PI*2);
      ctx.fillStyle=quarterColors[index];
      ctx.fill();
    });
  }
  ctx.fillStyle="#a6bddb";
  ctx.textAlign="center";
  curveTerms.forEach((label,i)=>ctx.fillText(label,x(i),height-9));
}

function renderHistoryCurveTable(a,b) {
  $("#history-curve-legend").innerHTML = [a,b].map((row,i)=>
    '<span class="history-curve-key '+(i ? "side-b" : "side-a")+'"><i></i>'+(i ? "B " : "A ")+row.curve.date+(row.snapshot ? " · 季中" : "")+"</span>"
  ).join("");
  const values=[a,b].map(row=>row.curve.values);
  const output=table(["期限",...curveTerms],[
    ["A",...values[0].map(v=>historyTableTexts.pct(v))],
    ["B",...values[1].map(v=>historyTableTexts.pct(v))],
    ['B−A<span class="curve-unit-mobile"> bp</span>',...values[1].map((v,i)=>{
      const diff=Math.round((v-values[0][i])*100);
      return '<span class="'+tone(diff)+'">'+signed(diff,0)+'<span class="curve-unit-desktop"> bp</span></span>';
    })]
  ]);
  $("#history-curve-values").innerHTML=output.replace('class="data-table"','class="data-table history-curve-table"');
}

function renderHistoryBalance(a,b) {
  const contributions = [
    ["联储总资产变化",row=>row.liquidity.delta.assets],
    ["TGA 变化的贡献",row=>-row.liquidity.delta.tga],
    ["ON RRP 变化的贡献",row=>-row.liquidity.delta.rrp],
    ["其他项目变化的贡献",row=>-row.liquidity.delta.other],
    ["准备金净变动",row=>row.liquidity.delta.reserves]
  ];
  const scale=Math.max(1,...contributions.flatMap(([,fn])=>[Math.abs(fn(a)),Math.abs(fn(b))]));
  const renderedRows=contributions.map(([label,fn],i)=>{
    const lines=[a,b].map((row,j)=>{
      const value=fn(row);
      const width=Math.abs(value)/scale*50;
      return '<div class="balance-change-line '+(j ? "side-b" : "side-a")+'"><div aria-hidden="true" class="balance-change-chart"><i style="width:'+width+'%;left:'+(value<0 ? 50-width : 50)+'%"></i></div><b aria-label="'+(j ? "B " : "A ")+signed(value,0)+' 亿美元">'+signed(value,0)+'</b></div>';
    }).join("");
    return '<div class="balance-change-row'+(i===contributions.length-1 ? " is-total" : "")+'"><div class="balance-change-label">'+label+'</div>'+lines+'</div>';
  }).join("");
  const periods=[a,b].map((row,i)=>'<span class="history-key '+(i ? "side-b" : "side-a")+'"><i></i>'+(i ? "B " : "A ")+row.liquidity.priorDate+" 至 "+row.liquidity.date+"</span>").join("");
  $("#history-balance-bars").innerHTML='<div class="history-chart-meta">'+periods+'</div><div class="balance-bars">'+renderedRows+'</div><p class="history-note">分项正值表示对准备金的增加贡献。'+(a.snapshot || b.snapshot ? "季中区间长度与完整季度不同。" : "")+'</p>';
}

function historyMeasureTable(a,b) {
  const percent=(field,digits=1)=>row=>historyFigure(historyTableTexts.pct(row.inflation[field].value,digits),
    row.inflation[field].month+(row.inflation[field].value==null ? " · 缺上年基期" : ""));
  const debt = key => row => {
    const item=row.finance[key];
    if (!item) return historyFigure("—","季度进行中");
    return historyFigure(historyTableTexts.amount(item.amount),item.date,key==="actual" ? chip("实绩","mint") : chip("估算","gold"));
  };
  const spread = row => (row.curve.values[4]-row.curve.values[2])*100;
  const lines = [
    ["联邦基金目标区间",row=>historyFigure(num(row.policy.lower)+"–"+num(row.policy.upper)+"%",row.policy.date)],
    ["10 年−2 年利差",row=>historyFigure(historyTableTexts.bp(spread(row)),row.curve.date)],
    ["总体 CPI 同比",percent("cpi")],
    ["核心 PCE 同比",percent("core")],
    ["净市场化借款 · 估算",debt("estimate")],
    ["净市场化借款 · 实绩",debt("actual")],
    ["季度再融资发行包",row=>row.finance.refunding ? historyFigure(historyTableTexts.amount(row.finance.refunding.amount),row.finance.refunding.date,chip("公告","blue")) : "—"],
    ["再融资包 · 新现金",row=>row.finance.refunding ? historyFigure(historyTableTexts.amount(row.finance.refunding.cash),"发行额减到期置换额") : "—"],
    ["财政部期末现金",row=>{
      const item=displayedDebt(row);
      if (!item) return "—";
      return historyFigure(historyTableTexts.amount(item.cash),item.date,row.finance.actual ? chip("实绩","mint") : chip("假设","gold"));
    }]
  ];
  $("#history-economy-table").innerHTML=table(["指标 · 财政为亿美元","A "+historyTableTexts.key(a),"B "+historyTableTexts.key(b)],lines.map(([label,fn])=>[label,fn(a),fn(b)]));
}
function historyLiquidityTable(a,b) {
  const items = [
    ["美联储总资产","assets"], ["银行准备金","reserves"], ["财政部 TGA","tga"],
    ["隔夜逆回购 ON RRP","rrp"], ["净流动性代理","proxy"]
  ];
  const rows=items.map(([label,id])=>{
    const av=a.liquidity[id];
    const bv=b.liquidity[id];
    const digits=id==="rrp" ? 2 : 0;
    return [label,num(av,digits),num(bv,digits),'<span class="'+tone(bv-av)+'">'+signed(bv-av,digits)+'</span>'];
  });
  $("#history-liquidity-table").innerHTML=table(["项目 · 亿美元","A "+a.liquidity.date,"B "+b.liquidity.date,"B−A"],rows)+
    '<p class="history-note">H.4.1 周三点值与同日隔夜操作对齐。净流动性代理含准备金及其他未扣除项目。</p>';
}
function historySources(a,b) {
  $("#history-compare-sources").innerHTML=[a,b].map((row,i)=>{
    const links=[["净借款估算",row.finance.estimate?.url],["再融资声明",row.finance.refunding?.url]].filter(([,url])=>url);
    if (row.finance.actual) links.splice(1,0,["净借款实绩",row.finance.actual.url]);
    links.push(["美债 CMT",source.fred("DGS10")[1]], ["美国 CPI",source.fred("CPIAUCNS")[1]],
      ["核心 PCE",source.fred("PCEPILFE")[1]], ["准备金",source.fred("WRBWFRBL")[1]]);
    return "<div><strong>"+(i ? "B " : "A ")+historyTableTexts.key(row)+" · 官方来源</strong>"+links.map(([label,url])=>
      '<a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+label+"</a>"
    ).join("")+"</div>";
  }).join("");
}
function renderHistoryCompare() {
  const a=historyLookup(historyA.value);
  const b=historyLookup(historyB.value);
  if (!a || !b) return;
  $$("#history-presets button").forEach(button=>{
    button.setAttribute("aria-pressed",String(button.dataset.a===a.key && button.dataset.b===b.key));
  });
  renderHistoryCurveTable(a,b);
  renderHistoryCurve(a,b);
  renderHistoryBalance(a,b);
  historyMeasureTable(a,b);
  historyLiquidityTable(a,b);
  historySources(a,b);
}

const historyOptions=historyRows.map(row=>'<option value="'+row.key+'">'+historyTableTexts.key(row)+'</option>').join("");
for (const select of [historyFocus,historyA,historyB]) select.innerHTML=historyOptions;
historySlider.max=String(historyRows.length-1);
historyA.value="2022 Q2";
historyB.value=lastQuarter;
$("#history-title").tabIndex=-1;
$("#quarter-years").innerHTML=quarterKeys.map((key,i)=>key.endsWith("Q1") ?
  '<span style="left:'+(100*i/(quarterKeys.length-1))+'%">'+key.slice(0,4)+"</span>" : "").join("");
$("#history-tracks").innerHTML=trackItems.map(track=>
  '<div class="history-track" data-track="'+track.id+'" style="--track-color:'+track.color+'"><div class="history-track-label"><span>'+track.label+'</span><strong>—</strong></div><canvas aria-label="'+track.label+'历史时间轴"></canvas></div>'
).join("");
$("#history-presets").innerHTML=historyPresets.map(([a,b,title])=>
  '<button type="button" class="badge interactive" aria-pressed="false" data-a="'+a+'" data-b="'+b+'">'+title+"</button>"
).join("");
historyEntry.addEventListener("click", event=>{
  event.preventDefault();
  history.replaceState(null,"","#history");
  showHistory(true);
});
$("#history-close").addEventListener("click",hideHistory);
historyFocus.addEventListener("change",()=>selectQuarter(historyIndex(historyFocus.value)));
historySlider.addEventListener("input",()=>selectQuarter(Number(historySlider.value)));
for (const chart of $$("#history-tracks canvas")) chart.addEventListener("pointerup",event=>{
  const rect=chart.getBoundingClientRect();
  const {padding}=trackGeometry(rect.width);
  const fraction=(event.clientX-rect.left-padding)/(rect.width-2*padding);
  selectQuarter(Math.max(0,Math.min(historyRows.length-1,Math.round(fraction*(historyRows.length-1)))));
});
for (const select of [historyA,historyB]) select.addEventListener("change",renderHistoryCompare);
$("#history-presets").addEventListener("click",event=>{
  const button=event.target.closest("button[data-a]");
  if (!button) return;
  historyA.value=button.dataset.a;
  historyB.value=button.dataset.b;
  toast.hidden=true;
  renderHistoryCompare();
});
$("#history-set-a").addEventListener("click",()=>{
  historyA.value=historyFocus.value;
  renderHistoryCompare();
  notify(historyFocus.value+" 已设为季度 A");
});
$("#history-set-b").addEventListener("click",()=>{
  historyB.value=historyFocus.value;
  renderHistoryCompare();
  notify(historyFocus.value+" 已设为季度 B");
});
let historyResize;
addEventListener("resize",()=>{
  if (historySection.hidden) return;
  clearTimeout(historyResize);
  historyResize=setTimeout(()=>{renderTracks();renderHistoryCurve(historyLookup(historyA.value),historyLookup(historyB.value));},100);
});
addEventListener("hashchange",()=>{if(location.hash==="#history")showHistory(true);});
if(location.hash==="#history") showHistory(true);

const liquidityPanel=$("#liquidity-monitor");
const liquidityCanvas=$("#liq-trend");
const liquidityTip=$("#liq-tip");
const liquiditySources = {
  sofr: ["纽约联储 · SOFR 与成交分位数","https://www.newyorkfed.org/markets/reference-rates/sofr"],
  stable: ["DefiLlama · 稳定币数据","https://defillama.com/stablecoins"],
  tvl: ["DefiLlama · DeFi 锁仓金额","https://defillama.com/"],
  spy: ["Yahoo Finance · SPY 历史行情","https://finance.yahoo.com/quote/SPY/history/"],
  tlt: ["Yahoo Finance · TLT 历史行情","https://finance.yahoo.com/quote/TLT/history/"],
  move: ["ICE MOVE · Yahoo Finance 历史行情","https://finance.yahoo.com/quote/%5EMOVE/history/"],
  btcSpot: ["Binance Data Vision · BTC/USDT 日线 API","https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000"],
  deribit: ["Deribit · BTC DVOL 波动率指数 API","https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&resolution=86400"],
  btcFunding: ["Deribit · BTC-PERPETUAL 历史资金费率 API","https://www.deribit.com/api/v2/public/get_funding_rate_history?instrument_name=BTC-PERPETUAL"],
  btcOi: ["OKX · BTC 合约总持仓量 API","https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1D"],
  mmf: ["FRED · 货币市场基金总资产 (MMMFFAQ027S)","https://fred.stlouisfed.org/series/MMMFFAQ027S"],
  discount: ["FRED · 贴现窗口一级信贷 (WLCFLPCL)","https://fred.stlouisfed.org/series/WLCFLPCL"],
  srf: ["FRED · 美联储隔夜回购操作 SRF (RPONTSYD)","https://fred.stlouisfed.org/series/RPONTSYD"]
};
const liqMeasures = {};
function liqMetric(id,name,rows,unit,details) {
  metric(id,name,rows,unit,details);
  liqMeasures[id]=stats[id];
}
["assets","reserves","netLiq","tga","CBBTCUSD"].forEach(id=>{liqMeasures[id]=stats[id];});
function liquidityMonthlyGrowth(rows) {
  const indexed=byDate(rows);
  return rows.flatMap(([date,value])=>{
    const previousYear=String(Number(date.slice(0,4))-1)+date.slice(4);
    const prior=indexed.get(previousYear);
    return Number.isFinite(value) && prior>0 ? [[date,Math.round((value/prior-1)*1000)/10]] : [];
  });
}
function fiftyTwoWeekGrowth(rows) {
  const indexed=byDate(rows);
  return rows.flatMap(([date,value])=>{
    const priorDate=new Date(dateStamp(date)-364*TS).toISOString().slice(0,10);
    const prior=indexed.get(priorDate);
    return prior ? [[date,Math.round((value/prior-1)*1000)/10]] : [];
  });
}
liqMetric("liqRrp","隔夜逆回购 ON RRP",stats.assets.rows
  .filter(([date])=>weeklyRrp.has(date)).map(([date])=>[date,weeklyRrp.get(date)/1000]),"万亿美元",
  {digits:3,dateType:"week",sources:[source.fred("RRPONTSYD")],note:"取与 H.4.1 周三点值同日的纽约联储隔夜逆回购操作用量。"});
liqMetric("liqM2","美国 M2 同比",liquidityMonthlyGrowth(liquidityData.M2SL),"%",{
  digits:1,dateType:"month",sources:[source.fred("M2SL")],note:"美国季调 M2 货币存量的同月同比增速。"
});
liqMetric("liqRealM2","美国实际 M2 同比",liquidityMonthlyGrowth(liquidityData.M2REAL),"%",{
  digits:1,dateType:"month",sources:[source.fred("M2REAL")],note:"圣路易斯联储以季调 CPI 平减名义 M2，再用实际 M2 与上年同月比较。"
});
liqMetric("liqBankCredit","商业银行总信贷同比",fiftyTwoWeekGrowth(liquidityData.TOTBKCR),"%",{
  digits:1,dateType:"week",sources:[source.fred("TOTBKCR")],note:"商业银行总信贷（含证券、贷款和租赁）较 52 周前增长率。"
});
liqMetric("liqBankLoans","银行贷款与租赁同比",fiftyTwoWeekGrowth(liquidityData.TOTLL),"%",{
  digits:1,dateType:"week",sources:[source.fred("TOTLL")],note:"商业银行贷款与租赁余额较 52 周前增长率。"
});
const longRepoSpread=gap(liquidityData.SOFR,liquidityData.IORB);
const repoMedian=longRepoSpread.slice(4).map(([date],i)=>{
  const fiveDays=longRepoSpread.slice(i,i+5).map(row=>row[1]).sort((a,b)=>a-b);
  return [date,fiveDays[2]];
});
const overnightSources=[liquiditySources.sofr,source.fred("IORB")];
liqMetric("liqSOFR","SOFR−IORB",longRepoSpread,"bp",{
  digits:0,sources:overnightSources,note:"同日 SOFR 与 IORB 之差，自 IORB 序列建立后可计算。"
});
liqMetric("liqSOFRMedian","SOFR−IORB 5 日中位数",repoMedian,"bp",{
  digits:0,sources:overnightSources,note:"以最近 5 个有效交易日的 SOFR−IORB 取中位数，帮助辨认持续变化。"
});
liqMetric("liqEFFR","EFFR−IORB",gap(data.EFFR,liquidityData.IORB),"bp",{
  digits:0,sources:[source.fred("EFFR"),source.fred("IORB")],note:"同日有效联邦基金利率与准备金利率之差。"
});
liqMetric("liqTail","SOFR 99 分位−中位数",liquidityData.sofrTail,"bp",{
  digits:0,sources:[liquiditySources.sofr],note:"纽约联储 SOFR 成交量加权第 99 分位与中位利率之差，表示高价成交一端与中位水平的距离。"
});
liqMetric("liqHY","高收益债 OAS",liquidityData.BAMLH0A0HYM2.map(([d,v])=>[d,Math.round(v*100)]),"bp",{
  digits:0,sources:[source.fred("BAMLH0A0HYM2")],note:"ICE BofA 美国高收益债期权调整利差，原值为百分比，转换为基点。"
});
liqMetric("liqIG","投资级债 OAS",liquidityData.BAMLC0A0CM.map(([d,v])=>[d,Math.round(v*100)]),"bp",{
  digits:0,sources:[source.fred("BAMLC0A0CM")],note:"ICE BofA 美国投资级企业债期权调整利差，原值为百分比，转换为基点。"
});
liqMetric("liqNFCI","芝加哥联储金融状况指数",liquidityData.NFCI,"指数",{
  digits:3,dateType:"week",sources:[source.fred("NFCI")],note:"周度综合指数，0 为历史平均，正值表示相对历史均值偏紧。"
});
liqMetric("liqSloos","SLOOS 大中型企业贷款标准净收紧比例",liquidityData.DRTSCILM,"%",{
  digits:1,dateType:"quarter",sources:[source.fred("DRTSCILM"),["美联储 · 高级贷款官意见调查","https://www.federalreserve.gov/data/sloos.htm"]],
  note:"国内银行对大中型企业工商贷款收紧标准的比例减去放松比例。正值表示净收紧。观测日期为 FRED 的季度参考时间。"
});
liqMetric("liqStable","美元稳定币市值",liquidityData.stableUsd,"十亿美元",{
  digits:2,sources:[liquiditySources.stable],note:"DefiLlama 的美元锚定稳定币流通市值，可用于观察加密市场的美元计价资金供给。"
});
liqMetric("liqTVL","DeFi 全链 TVL",liquidityData.defiTvl,"十亿美元",{
  digits:2,sources:[liquiditySources.tvl],note:"DefiLlama 统计的 DeFi 锁仓资产美元价值，受资产价格与存取资金共同影响。"
});
const impactNote="用复权收盘计算每日绝对回报，换算为基点，再除以当日成交额（十亿美元）。成交额采用未复权收盘价乘成交量。结果取 20 个交易日均值。";
liqMetric("liqSpyImpact","SPY 价格冲击（20 日）",liquidityData.spyImpact,"bp / 十亿美元",{
  digits:2,sources:[liquiditySources.spy],note:impactNote+"用 SPY 作为美股大盘交易冲击的代理。"
});
liqMetric("liqTltImpact","TLT 价格冲击（20 日）",liquidityData.tltImpact,"bp / 十亿美元",{
  digits:2,sources:[liquiditySources.tlt],note:impactNote+"用 TLT 作为美国长债 ETF 交易冲击的代理。"
});
liqMetric("liqVix","VIX 波动率",liquidityData.VIXCLS,"指数点",{
  digits:2,sources:[source.fred("VIXCLS")],note:"标普 500 指数期权定价反映的预期波动率，用作股市交易背景。"
});
liqMetric("liqMove","MOVE 波动率",liquidityData.moveIndex,"指数点",{
  digits:2,sources:[liquiditySources.move],note:"ICE MOVE 指数，观察美国国债利率期权的隐含波动率，用作美债交易背景。"
});
liqMetric("liqBtcImpact","BTC 价格冲击（20 日）",liquidityData.btcImpact??[],"bp / 十亿美元",{
  digits:2,sources:[liquiditySources.btcSpot],note:"基于 Binance Data Vision BTC/USDT 现货日线，按每日绝对回报（bp）除以成交额（十亿美元）取 20 日均值，作为加密货币交易冲击代理。"
});
liqMetric("liqBtcDvol","BTC DVOL 波动率",liquidityData.btcDvol??[],"指数点",{
  digits:2,sources:[liquiditySources.deribit],note:"Deribit BTC 30 天隐含波动率指数（俗称币圈 VIX），历史序列自 2021 年 3 月起。"
});
liqMetric("liqBtcOi","OKX BTC 合约未平仓量 OI",liquidityData.btcOi??[],"十亿美元",{
  digits:2,sources:[liquiditySources.btcOi],note:"OKX 统计的 BTC 合约名义未平仓总量（十亿美元）。免费公开接口提供近 180 天日线，长历史可替换为 CoinGlass 或自建存档。"
});
liqMetric("liqBtcFunding","永续资金费率（7 日年化）",liquidityData.btcFunding??[],"%",{
  digits:2,sources:[liquiditySources.btcFunding],note:"基于 Deribit BTC-PERPETUAL 多年期历史数据，按 UTC 日均 8 小时费率 × 3 × 365 折算为年化百分比，再取 7 日滚动均值。"
});
liqMetric("liqMmf","货币市场基金总规模",liquidityData.mmfAum??[],"万亿美元",{
  digits:2,dateType:"quarter",sources:[liquiditySources.mmf],note:"美联储资金流量表（Z.1）统计的全美货币市场基金总资产规模，代表停留在场外货币基金中的现金“干火药”。"
});
liqMetric("liqDiscount","贴现窗口借款",liquidityData.discountWindow??[],"十亿美元",{
  digits:2,dateType:"week",sources:[liquiditySources.discount],note:"美联储 H.4.1 周报中商业银行向贴现窗口借入的一级信贷余额（Primary Credit）。银行通常极少主动使用，骤升代表银行间拆借受阻。"
});
liqMetric("liqSrf","常备回购便利 SRF",liquidityData.srfRepo??[],"十亿美元",{
  digits:2,sources:[liquiditySources.srf],note:"纽约联储隔夜回购操作（SRF）日度投放余额。平时接近 0；当回购市场缺现金、利率冲破上限时会被一级交易商和银行激活。"
});

const liquidityAlertRules = {
  reserves:{label:"银行准备金",view:"balance",watch:3.2,alert:3,direction:-1,reference:"准备金 3.0 万亿美元"},
  liqSOFRMedian:{label:"回购利差 5 日中位数",view:"overnight",watch:0,alert:5,direction:1},
  liqHY:{label:"高收益债利差",view:"credit",watch:400,alert:500,direction:1,reference:"高收益债 500 bp"},
  liqStable:{label:"美元稳定币市值",view:"crypto",watch:0,alert:-2,direction:-1,changeDays:30}
};
const moveReference={id:"liqMove",value:120,label:"MOVE 120"};
const dvolReference={id:"liqBtcDvol",value:75,label:"DVOL 75"};
const fundingReference={id:"liqBtcFunding",value:30,label:"年化 30%"};
const liquidityReference = id => ({id,value:liquidityAlertRules[id].alert,label:liquidityAlertRules[id].reference});

const liquidityGroups = {macro:"宏观流动性",funding:"融资流动性",market:"市场流动性"};
const liquidityViews = {
  balance:{group:"macro",name:"联储水位",ids:["netLiq","assets","reserves","tga","liqRrp"],labels:["净流动性代理","美联储总资产","银行准备金","财政部 TGA","隔夜逆回购 ON RRP"],
    colors:["#59d7dc","#a0b4cf","#79b3ff","#efc77d","#b796ff"],dashed:["assets"],cadence:"周三同日观察",gap:24,reference:liquidityReference("reserves"),
    note:"总资产、准备金与 TGA 取 H.4.1 周三点值，ON RRP 采用同日操作用量，单位统一为万亿美元。净流动性代理 = WALCL − TGA − ON RRP。3.0 万亿美元为准备金观察线。",links:[source.h41,source.fred("WDTGAL"),source.fred("RRPONTSYD")]},
  conditions:{group:"macro",name:"金融状况",ids:["liqNFCI"],labels:["芝加哥联储金融状况指数（NFCI）"],
    colors:["#b796ff"],cadence:"周度指数",gap:18,zero:true,
    note:"0 为历史平均。NFCI 汇总货币、债务、股票及银行体系的金融条件。",links:[source.fred("NFCI")]},
  bankCredit:{group:"macro",name:"银行信贷",ids:["liqBankCredit","liqBankLoans","liqSloos"],labels:["银行总信贷同比","银行贷款与租赁同比","SLOOS 净收紧（右轴）"],
    colors:["#efc77d","#59d7dc","#73aaff"],dashed:["liqSloos"],right:["liqSloos"],markObservations:["liqSloos"],
    cadence:"周度信贷 · 季度放贷调查",gap:24,gaps:{liqSloos:125},zero:true,rightZero:true,
    note:"左轴对照总信贷与贷款租赁余额较 52 周前的增速。右轴是 SLOOS 大中型企业贷款标准净收紧比例，正值表示报告收紧的银行占比高于报告放松的占比。结合两条增速曲线观察放贷标准变化是否传导至信贷余额。",
    links:[source.fred("TOTBKCR"),source.fred("TOTLL"),...stats.liqSloos.sources]},
  growth:{group:"macro",name:"M2",ids:["liqM2","liqRealM2"],labels:["名义 M2 同比","实际 M2 同比"],
    colors:["#69adff","#b796ff"],dashed:["liqRealM2"],cadence:"月度 · 同比",gap:45,zero:true,
    note:"名义与实际 M2 均按上年同月比较，实际 M2 使用 CPI 平减后的 FRED M2REAL。同比缺少本月或上年同月数据时留空。",links:[source.fred("M2SL"),source.fred("M2REAL")]},
  mmf:{group:"macro",name:"货币基金",ids:["liqMmf"],labels:["货币市场基金总规模"],
    colors:["#59d7dc"],cadence:"季度 Z.1 · 场外现金池",gap:125,
    note:"监测停留在全美货币市场基金（MMF）中的现金总量（场外干火药），数据由后端从 FRED 同步。",links:[liquiditySources.mmf]},
  overnight:{group:"funding",name:"隔夜融资",ids:["liqSOFR","liqSOFRMedian","liqEFFR","liqTail"],labels:["SOFR−IORB","5 日中位数","EFFR−IORB","SOFR 99 分位−中位数"],
    colors:["#f48ba0","#efc77d","#73aaff","#b796ff"],dashed:["liqSOFRMedian","liqTail"],cadence:"日度 · 保留尖峰",gap:10,zero:true,
    note:"0 bp 是同日比价参照。看利差是否连续上行，并关注高价成交一端是否拉开。IORB 起于 2021 年 7 月，SOFR 分位数据从 2018 年 4 月开始。",links:[liquiditySources.sofr,source.fred("IORB")]},
  emergency:{group:"funding",name:"应急窗口",ids:["liqDiscount","liqSrf"],labels:["贴现窗口借款","常备回购便利 SRF"],
    colors:["#f48ba0","#efc77d"],dashed:["liqSrf"],cadence:"周三贴现 / 日度 SRF",gap:24,
    note:"美联储最后贷款人应急通道。平时应贴近 0；非季末出现明显放量，说明银行间或回购市场融资管道已卡壳。",links:[liquiditySources.discount,liquiditySources.srf]},
  credit:{group:"funding",name:"企业信用",ids:["liqHY","liqIG"],labels:["高收益债 OAS","投资级债 OAS"],
    colors:["#efc77d","#73aaff"],cadence:"日度 · ICE 可用历史",gap:12,reference:liquidityReference("liqHY"),
    note:"高收益债与投资级债统一用 bp 比较。500 bp 为高收益债观察线，两条 ICE 序列约覆盖 3 年。",links:[source.fred("BAMLH0A0HYM2"),source.fred("BAMLC0A0CM")]},
  crypto:{group:"market",name:"加密资金",ids:["liqStable","liqTVL","CBBTCUSD"],labels:["美元稳定币市值","DeFi 全链 TVL","BTC 价格（右轴）"],
    colors:["#59d7dc","#7caaef","#9aa8bc"],dashed:["CBBTCUSD"],right:["CBBTCUSD"],cadence:"日度 · 左轴资金 / 右轴 BTC",gap:10,
    note:"左轴观察资金规模与协议锁仓，右轴对照 BTC 价格。各线保留原始日期，便于比较资金与币价的分化。",links:[liquiditySources.stable,liquiditySources.tvl,source.fred("CBBTCUSD")]},
  cryptoImpact:{group:"market",name:"加密冲击",ids:["liqBtcImpact","liqBtcDvol"],labels:["BTC 交易冲击（左轴）","BTC DVOL（右轴）"],
    colors:["#59d7dc","#efc77d"],dashed:["liqBtcDvol"],right:["liqBtcDvol"],cadence:"日度 · 现货冲击 / 期权波动",gap:10,reference:dvolReference,
    note:"与美股、美债镜像对齐：左轴为 BTC 20 日 Amihud 交易冲击，右轴为 Deribit DVOL 波动率，75 为高波动观察线。",links:[liquiditySources.btcSpot,liquiditySources.deribit]},
  cryptoLeverage:{group:"market",name:"加密杠杆",ids:["liqBtcOi","liqBtcFunding"],labels:["OKX BTC 合约 OI（左轴）","资金费率 7日年化（右轴）"],
    colors:["#73aaff","#f48ba0"],dashed:["liqBtcFunding"],right:["liqBtcFunding"],rightZero:true,cadence:"日度 · 合约持仓 / 资金费率",gap:10,reference:fundingReference,
    note:"观察高杠杆拥挤度：OI 飙升叠加资金费率突破年化 30%，往往对应脆弱泡沫与连环强平风险；0% 虚线为多空费率分界。",links:[liquiditySources.btcOi,liquiditySources.btcFunding]},
  equity:{group:"market",name:"美股",ids:["liqSpyImpact","liqVix"],labels:["SPY 交易冲击（左轴）","VIX（右轴）"],
    colors:["#59d7dc","#efc77d"],dashed:["liqVix"],right:["liqVix"],cadence:"日度 · ETF 代理",gap:12,
    note:"SPY 的 20 日 Amihud 指标衡量单位成交额伴随的绝对价格变动。VIX 提供波动率背景。",links:[liquiditySources.spy,source.fred("VIXCLS")]},
  bond:{group:"market",name:"美债",ids:["liqTltImpact","liqMove"],labels:["TLT 交易冲击（左轴）","MOVE（右轴）"],
    colors:["#59d7dc","#efc77d"],dashed:["liqMove"],right:["liqMove"],cadence:"日度 · 长债 ETF 代理",gap:12,reference:moveReference,
    note:"TLT 的 20 日 Amihud 指标反映长债 ETF 的交易冲击。MOVE 提供美债波动率背景，120 为观察线。",links:[liquiditySources.tlt,liquiditySources.move]}
};
modalNotes["liq-method"]={
  title:"流动性监测口径",
  paragraphs:[
    "宏观组依次观察联储水位、金融状况、银行信贷、M2 与货币基金。TGA 使用 WDTGAL 周三点值，准备金使用 WRBWFRBL，ON RRP 对齐相同日期。",
    "金融状况使用芝加哥联储周度 NFCI。银行信贷左轴是周度总信贷和贷款租赁增速，右轴是季度 SLOOS 放贷调查。M2 对比名义和实际同比，货币基金总规模使用 FRED MMMFFAQ027S。",
    "融资组通过隔夜融资、应急窗口与企业信用交叉检查融资压力。各视图保留指标的原始频率，悬停时可查截至光标日期的最近一期读数。",
    "速览卡使用本站观察阈值。准备金低于 3.2 万亿美元为关注，低于 3.0 为警戒。高收益债 OAS 高于 400 bp 为关注，高于 500 bp 为警戒。回购利差 5 日中位数高于 0 bp 为关注，高于 5 bp 为警戒。稳定币采用距末次观测 30 天当日或更早最近一期计算变化率，下降为关注，跌幅超过 2% 为警戒。图中的准备金、OAS 与 MOVE 虚线是读图参照。",
    "市场组使用公开代理。加密货币拆分为「加密资金」（稳定币与 DeFi TVL 对照 BTC）、「加密冲击」（BTC 20 日 Amihud 对照 Deribit DVOL）、「加密杠杆」（OKX BTC 合约 OI 对照 7 日年化资金费率），其中后两者支持通过标准 JSON 快照或实时 API 适配器直接接入。美股与美债沿用 SPY / TLT 20 日 Amihud 搭配 VIX / MOVE。",
    "数据由本地后端同步。图例显示每条序列自己的末次观测日。CSV 导出当前可见系列的原频率数据，缺失值保留为空。"
  ],
  links:[source.h41,source.fred("NFCI"),source.fred("TOTBKCR"),source.fred("TOTLL"),source.fred("DRTSCILM"),source.fred("M2SL"),liquiditySources.mmf,liquiditySources.sofr,source.fred("CBBTCUSD"),liquiditySources.stable,liquiditySources.spy,liquiditySources.tlt]
};

const liquidityGuides = {
  netLiq:{
    what:"美联储总资产扣除财政部 TGA 账户和隔夜逆回购 ON RRP 后的净额，反映留给金融市场的美元净活水。",
    how:"曲线上行代表整体偏放水、托底风险资产；持续下行代表从金融体系抽水。",
    range:"结合银行准备金一起看，防止缓冲垫耗尽后直接挤压准备金。"
  },
  assets:{
    what:"美联储资产负债表总规模（主要为国债与 MBS 持仓），即基础货币“水库”的总容量。",
    how:"扩表（QE）推升总资产，缩表（QT）降低总资产；与净流动性同看可分辨是央行还是财政/货基在主导水位变化。"
  },
  reserves:{
    what:"商业银行存放在美联储的结算账户余额，是银行放贷、清算与回购市场运转的核心基础燃料。",
    how:"准备金充裕时银行拆借顺畅；跌破安全线易触发回购市场钱荒。",
    range:"3.2 万亿美元以上较宽裕；低于 3.2 万亿进入关注；跌破 3.0 万亿接近最低充裕红线（警戒）。"
  },
  tga:{
    what:"美国财政部开在美联储的“大号支票账户”，收税和发债资金先进入这里，政府拨款消费才流出。",
    how:"TGA 上升等同于暂时从市场抽水；TGA 下降代表财政花钱放水，资金流回商业银行准备金。"
  },
  liqRrp:{
    what:"货币市场基金（MMF）存放在美联储吃无风险隔夜利息的“闲置现金蓄水池”。",
    how:"ON RRP 下降说明货基把钱取出买短债或回流市场，能对冲 QT 缩表抽水；一旦接近归零，缓冲垫就消失了。"
  },
  liqM2:{
    what:"美国广义货币（现金 + 活期/储蓄存款 + 零售货币基金）相比去年同月的增长速度。",
    how:"反映全社会老百姓和企业手里的广义资金总量变化，是中期实体消费与通胀的蓄水指标。",
    range:"温和正增长（约 3%–7%）为常态；转负代表货币收缩；过快飙升（>15%）易埋下通胀隐患。"
  },
  liqRealM2:{
    what:"美国名义 M2 经季调 CPI 平减后的同比变化率，由 FRED 的实际 M2 序列 M2REAL 计算。",
    how:"正值表示广义货币存量的购买力比上年同月增加，负值表示减少。和名义 M2 同比对照，可观察物价变化对购买力的影响。"
  },
  liqBankCredit:{
    what:"全美商业银行全部信用资产（所购国债/MBS + 各类贷款与租赁）较 52 周前的同比增速。",
    how:"衡量商业银行整体是在主动扩表放水，还是在收缩信用规模；可与“银行贷款同比”对照区分银行是在放贷还是买债。"
  },
  liqBankLoans:{
    what:"剔除银行买债后，真正贷给企业和居民的工商业贷、房贷、消费贷与租赁余额同比增速。",
    how:"比总信贷更真实反映实体经济拿没拿到钱。若总信贷稳但贷款增速滑坡，说明银行躲进国债避险、不敢对实体放贷。",
    range:"3%–8% 偏健康扩张；滑向 0% 甚至转负说明银行明显惜贷，实体面临失血压力。"
  },
  liqSOFR:{
    what:"担保隔夜融资利率（华尔街拿美债做抵押借隔夜现金的成本）减去银行准备金利率 IORB。",
    how:"正常贴近或略低于 0 bp；单日向上跳升常见于月末、季末、税期或大量美债交割；连续走高代表回购市场紧绷。"
  },
  liqSOFRMedian:{
    what:"最近 5 个有效交易日 SOFR−IORB 的中位数，专门用来过滤单日结算拥堵带来的脉冲噪音。",
    how:"单日尖峰可能是技术性抖动，但 5 日中位数连续抬升意味着银行体系持续缺活水。",
    range:"0 bp 以下宽松；高于 0 bp 进入关注；突破 +5 bp 属于持续性钱荒警戒。"
  },
  liqEFFR:{
    what:"有效联邦基金利率（商业银行间无抵押隔夜拆借中位利率）减去准备金利率 IORB。",
    how:"因非银机构借出资金拿不到 IORB，常态下稳定为负值。一旦突然上移逼近 0 bp，说明连大型商业银行都开始抢准备金。",
    range:"常态约为 -7 bp 至 -8 bp；明显收窄或逼近 0 bp 属于银行体系偏紧信号。"
  },
  liqTail:{
    what:"纽约联储 SOFR 成交量加权第 99 分位利率（最贵 1% 成交）与中位利率之差，反映尾部融资溢价。",
    how:"极灵敏的“早期裂缝探测器”：中位数还未动时，边缘机构若抢不到便宜钱，该尾部利差会率先拉大。",
    range:"平时多在 5–15 bp 内波动；率先冲破 20–30 bp 以上提示融资管道边缘已出现局部挤兑。"
  },
  liqHY:{
    what:"美国低评级（垃圾债）企业发债利率高出同期限国债的幅度，直接反映高风险企业的融资难度。",
    how:"利差越窄，企业借钱越容易、违约预期越低；利差急速走阔说明资金避险撤离，实体融资通道开始收紧。",
    range:"300–400 bp 以下宽松；高于 400 bp 关注；突破 500 bp 警戒；飙破 800 bp 属危机级。"
  },
  liqIG:{
    what:"高评级（投资级）大企业发债相比国债的信用利差，代表优质核心企业的融资成本溢价。",
    how:"与高收益债 OAS 对照：若高收益债先飙升而投资级还稳，风险尚在局部；若连投资级利差也快速拉宽，说明系统性信用压力蔓延。",
    range:"常态多在 80–130 bp 区间，持续抬升反映大企业融资同步趋紧。"
  },
  liqNFCI:{
    what:"芝加哥联储汇总美国货币、债市、股市和银行体系共 105 项金融指标编制的周度综合金融状况指数。",
    how:"0 轴代表历史平均水平。数值越负说明整体金融条件越宽松；一旦从负区快速向上突破 0 轴，代表全市场融资环境显著收紧。",
    range:"< 0 宽松；> 0 偏紧；快速上穿 0 轴常伴随风险资产承压。"
  },
  liqSloos:{
    what:"美联储季度“高级贷款官意见调查”，统计收紧大中型企业贷款标准的银行占比减去放松比例。",
    how:"先看放贷标准收紧或放松的方向，再对照随后几期的银行贷款与租赁增速，观察标准变化是否传导至信贷余额。",
    range:"大于 0 为净收紧，小于 0 为净放松。正值回落表示收紧的程度减弱。"
  },
  liqStable:{
    what:"全网美元锚定稳定币（USDT、USDC 等）的总流通市值，相当于加密市场的“场内美元活水 / 币圈 M2”。",
    how:"市值持续增长代表外部增量资金净流入；持续缩水代表资金撤离加密生态。与 BTC 价格同看可捕捉资金与币价背离。",
    range:"30 日变化率转负进入关注；30 日跌幅超过 2% 为场内失血警戒。"
  },
  liqTVL:{
    what:"DeFi 全链总锁仓价值，统计链上去中心化交易所、借贷等协议中锁定的加密资产总美元规模。",
    how:"反映链上资金池深度。注意 TVL 同时受“资金存取”与“币价涨跌”影响，必须搭配稳定币市值看：两者同升才是真增量。"
  },
  CBBTCUSD:{
    what:"比特币美元现货价格（作为市场流动性视图的右轴行情对照）。",
    how:"不单独代表流动性，而是用来和稳定币市值、DeFi TVL 做交叉验证：若稳定币增长而 BTC 滞涨，常孕育补涨动能；反之无资金支撑的拉升更脆弱。"
  },
  liqSpyImpact:{
    what:"标普 500 ETF（SPY）的 20 日 Amihud 价格冲击指标，衡量每成交 10 亿美元平均推晃大盘多少个基点（bp）。",
    how:"代理美股大盘的盘口深度与承接力。数值越低说明池子越深、砸盘难撼动价格；突然飙升说明盘口变薄、极易发生“空气口袋”闪崩。"
  },
  liqVix:{
    what:"由标普 500 期权反推的市场未来 30 天预期年化波动率，俗称“美股恐慌指数”。",
    how:"做市商极度厌恶剧烈波动，VIX 飙升会迫使做市商撤单并拉宽价差，拖累股市交易流动性。",
    range:"12–20 平静充裕；20–30 紧张警戒；突破 30–40+ 属高度恐慌与流动性踩踏区。"
  },
  liqTltImpact:{
    what:"20 年以上美国长期国债 ETF（TLT）的 20 日 Amihud 指标，衡量每成交 10 亿美元把长债价格推晃多少 bp。",
    how:"代理美债长端二级市场的交易摩擦成本。数值越低承接越好；若与 MOVE 同步拉升，说明长债市场流动性明显变脆。"
  },
  liqMove:{
    what:"ICE MOVE 指数，衡量美国各期限国债期权的隐含利率波动率，俗称“美债版恐慌指数”。",
    how:"美债是华尔街借钱加杠杆的头号核心抵押品，MOVE 飙升会迫使机构提高抵押折扣、砍杠杆，把紧缩传导至全市场。",
    range:"60–90 平稳安全；90–120 偏高警戒；突破 120–140 为高危警报区（抵押品剧烈震荡）。"
  },
  liqBtcImpact:{
    what:"比特币现货（BTC/USDT）20 日 Amihud 价格冲击指标，衡量每成交 10 亿美元平均把币价推晃多少个基点（bp）。",
    how:"直接对标美股 SPY 和美债 TLT 交易冲击：数值越低代表盘口承接越厚、滑点越小；快速飙升说明深度变薄，极易出现“插针”闪崩。"
  },
  liqBtcDvol:{
    what:"Deribit 编制的比特币 30 天期权隐含波动率指数，是加密货币市场公认的“币圈 VIX 恐慌指数”。",
    how:"做市商极度敏感高波动，DVOL 飙升会促使做市商撤单并拉宽盘口价差，导致市场流动性瞬间变脆。",
    range:"35–50 平静蓄势；50–75 常态波动；突破 75–90+ 为高度恐慌或剧烈单边逼空警戒区。"
  },
  liqBtcOi:{
    what:"全市场或主流交易所比特币永续合约的未平仓合约名义总金额（Open Interest，单位：十亿美元）。",
    how:"衡量场内挂单背后堆积的杠杆赌注规模。OI 创新高而现货币价滞涨、或与资金费率同步飙升，说明筹码结构极脆；OI 断崖暴跌往往对应连环爆仓洗盘。"
  },
  liqBtcFunding:{
    what:"比特币永续合约多头支付给空头的资金费率（按 8 小时费率 × 3 × 365 折算为年化百分比，并取 7 日平滑均值）。",
    how:"反映杠杆情绪的直接温度计。极高正值表示多头极度拥挤、追高成本高企；跌破 0% 转负说明空头占优或市场恐慌去杠杆。",
    range:"约 8%–12% 为中性多头基准成本；持续高于 30%–50% 属高杠杆过热警戒；转负常伴随阶段性恐慌洗盘。"
  },
  liqMmf:{
    what:"全美货币市场基金（MMF，类似美国版“余额宝”）管理的现金与短期资产总规模（单位：万亿美元）。",
    how:"高利率时期大量银行存款会搬家涌入货基，形成庞大场外“干火药”；降息周期开启后，需紧盯这些资金是继续留守还是流出买股买债。",
    range:"持续创新高说明场外待命现金极厚；若伴随降息显著回落，往往对应增量买盘入市。"
  },
  liqDiscount:{
    what:"美联储贴现窗口的一级信贷（Primary Credit）周度借款余额（单位：十亿美元）。",
    how:"商业银行平时极忌讳使用贴现窗口（怕被市场误解资金链出问题），只有在同业拆借失灵时才会向央行直接抵押求救。",
    range:"常态接近 0–5 十亿美元；非正常时期突然飙升至数十或上百十亿美元（如 2023 年 3 月）属于银行流动性危机实锤。"
  },
  liqSrf:{
    what:"美联储常备回购便利（Standing Repo Facility）的日度隔夜资金融出余额（单位：十亿美元）。",
    how:"一级交易商与银行在回购市场融资利率飙破政策上限时，可直接拿美债向美联储换隔夜现金的“稳压安全阀”。",
    range:"常态几乎为 0；季末/税期可能出现几十亿短期脉冲；若平时持续放量，说明市场准备金已逼近紧缺红线。"
  }
};

const restoredLiquidity=restored.liquidity==="sloos" ? "bankCredit" : restored.liquidity;
const liquidityState = {view:liquidityViews[restoredLiquidity] ? restoredLiquidity : "balance",range:chartRanges[restored.liqRange] ? restored.liqRange : "90",hidden:new Set(),focus:null};
const liqView=()=>liquidityViews[liquidityState.view];
const stampIso=value=>new Date(value).toISOString().slice(0,10);
const liquidityEmpty=$("#liq-empty");
const liquiditySyncBtn=$("#liq-sync");
let liquidityCache, liquidityPlot;

function liquidityWindow() {
  const {view,range}=liquidityState;
  if (liquidityCache?.view===view && liquidityCache.range===range) return liquidityCache;
  const config=liqView();
  const measures=config.ids.map(id=>liqMeasures[id]);
  const validMeasures=measures.filter(item=>item.rows.length>0);
  if (!validMeasures.length) {
    const series=measures.map((item,i)=>({
      item, values:[], observations:new Map(), label:config.labels[i], color:config.colors[i],
      axis:config.right?.includes(item.id) ? "right" : "left", dashed:config.dashed?.includes(item.id)
    }));
    liquidityCache={view,range,series,start:null,end:null,empty:true};
    return liquidityCache;
  }
  const end=Math.max(...validMeasures.map(item=>dateStamp(last(item)[0])));
  const first=Math.max(chartStart, Math.min(...validMeasures.map(item=>dateStamp(item.rows[0][0]))));
  const months=chartRanges[range].months;
  const start=months ? Math.max(first,shiftMonths(end,-months)) : first;
  const series=measures.map((item,i)=>{
    const values=item.rows.filter(([date])=>dateStamp(date)>=start).map(([date,value])=>[dateStamp(date),value]);
    return {item, values, observations:byDate(values), label:config.labels[i], color:config.colors[i],
      axis:config.right?.includes(item.id) ? "right" : "left", dashed:config.dashed?.includes(item.id)};
  });
  liquidityCache={view,range,series,start,end,empty:false};
  return liquidityCache;
}

function liquidityValue(item,value) {
  if (!Number.isFinite(value)) return "待接入";
  return num(value,item.digits)+(item.unit==="%" ? "%" : " "+item.unit);
}
function liquidityAlert(rule,value) {
  if (!Number.isFinite(value)) return {id:"unavailable",text:"待补"};
  if (rule.direction*(value-rule.alert)>0) return {id:"alert",text:"警戒"};
  if (rule.direction*(value-rule.watch)>0) return {id:"watch",text:"关注"};
  return {id:"normal",text:"常态"};
}
function liquidityGlanceCard(id,rule) {
  const item=liqMeasures[id];
  const [date,value]=last(item);
  let change=null;
  if (rule.changeDays && date) {
    const base=latestAtOrBefore(item.rows,stampIso(dateStamp(date)-rule.changeDays*TS));
    if (base?.[1]>0) change=Math.round((value/base[1]-1)*10000)/100 || 0;
  }
  const status=liquidityAlert(rule,rule.changeDays ? change : value);
  const displayedChange=change==null ? "" : '<span class="liq-glance-change">'+rule.changeDays+' 日 '+signed(change,2)+'%</span>';
  return '<button type="button" data-liq-view="'+rule.view+'" data-status="'+status.id+'" aria-pressed="'+(rule.view===liquidityState.view)+
    '"><span class="liq-glance-name">'+rule.label+'</span><strong>'+liquidityValue(item,value)+
    '</strong><span class="liq-glance-meta"><time datetime="'+date+'">'+date+'</time>'+displayedChange+
    '</span><span class="liq-status">'+status.text+'</span></button>';
}
function liquidityChoice(view) {
  liquidityState.view=view;
  liquidityState.hidden.clear();
  liquidityState.focus=null;
  return view;
}
function renderLiquidityEmpty(plotted) {
  liquidityEmpty.hidden=!plotted.empty;
  if (plotted.empty) liquidityEmpty.textContent="该视图暂无可用观测。可刷新或查看数据来源状态。";
}
function renderLiquidity() {
  const view=liqView();
  const plotted=liquidityWindow();
  controls("#liq-tabs",Object.entries(liquidityGroups),view.group,"liq-tab");
  controls("#liq-views",Object.entries(liquidityViews).filter(([,item])=>item.group===view.group).map(([id,item])=>[id,item.name]),liquidityState.view,"liq-view");
  const ranges=Object.entries(chartRanges).map(([id,r])=>[id,r.label]);
  controls("#liq-ranges",ranges,liquidityState.range,"liq-range");
  $("#liq-range-select").innerHTML=ranges.map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join("");
  $("#liq-range-select").value=liquidityState.range;
  $("#liq-range-info").textContent=(liquidityState.range==="all" && plotted.start ? stampIso(plotted.start).slice(0,7)+" 起 · " : "")+view.cadence;
  $("#liq-glance").innerHTML=Object.entries(liquidityAlertRules).map(([id,rule])=>liquidityGlanceCard(id,rule)).join("");
  $("#liq-legend").innerHTML=plotted.series.map(s=>{
    const hasRows=s.item.rows.length>0;
    const [date,value]=last(s.item);
    return '<span class="liq-legend-item"><button type="button" data-liq-legend="'+s.item.id+'" aria-pressed="'+!liquidityState.hidden.has(s.item.id)+'"><i style="--series-color:'+s.color+'"></i>'+
      s.label+' <b>'+(hasRows ? liquidityValue(s.item,value) : "待接入")+'</b> <time'+(date ? ' datetime="'+date+'"' : '')+'>'+(hasRows ? (view.markObservations?.includes(s.item.id) ? observation(s.item) : date) : "等待 API")+'</time></button>'+
      '<button type="button" class="liq-info-btn" data-info="'+s.item.id+'" title="查看「'+escape(s.label)+'」定义与怎么看" aria-label="查看 '+escape(s.label)+' 定义与怎么看">?</button></span>';
  }).join("");
  $("#liq-description").innerHTML=escape(view.note)+" "+view.links.map(([label,url])=>
    '<a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+escape(label)+'</a>').join("");
  renderLiquidityEmpty(plotted);
  drawLiquidity();
}

function liquidityAxis(series, startY, bottomY, includeZero, referenceValue) {
  const values=series.flatMap(item=>item.values.map(row=>row[1]));
  if (!values.length) return null;
  if (includeZero) values.push(0);
  if (Number.isFinite(referenceValue)) values.push(referenceValue);
  const low=Math.min(...values);
  const high=Math.max(...values);
  const step=sensibleStep(Math.max(high-low, .01));
  const paddedLow=Math.floor((low-step*.06)/step)*step;
  const min=low>=0 ? Math.max(0,paddedLow) : paddedLow;
  const max=Math.ceil((high+step*.06)/step)*step;
  const decimals=String(+step.toFixed(4)).split(".")[1]?.length ?? 0;
  const ticks=Array.from({length:Math.round((max-min)/step)+1},(_,i)=>Math.abs(min+i*step)<1e-9 ? 0 : min+i*step);
  const format=v=>num(v,decimals);
  return {ticks,format,y:value=>bottomY-(value-min)/(max-min)*(bottomY-startY)};
}
function keepVisibleExtremes(points,x,pixels) {
  if (points.length <= pixels*2) return points;
  const buckets=new Map();
  for (const point of points) {
    const pixel=Math.floor(x(point[0]));
    const bucket=buckets.get(pixel);
    if (!bucket) {
      buckets.set(pixel,{first:point,low:point,high:point,last:point});
      continue;
    }
    if (point[1]<bucket.low[1]) bucket.low=point;
    if (point[1]>bucket.high[1]) bucket.high=point;
    bucket.last=point;
  }
  return [...buckets.values()].flatMap(v=>[...new Set([v.first,v.low,v.high,v.last])].sort((a,b)=>a[0]-b[0]));
}
function liquidityTick(date) {
  const months=chartRanges[liquidityState.range].months;
  const stamp=stampIso(date);
  return !months || months>=36 ? stamp.slice(0,4) : months>=12 ? stamp.slice(0,7).replace("-","/") : day(stamp);
}
function drawLiquidityReference(ctx,ref,axis,left,right,top) {
  const y=axis.y(ref.value);
  ctx.strokeStyle="#ef8798";
  ctx.lineWidth=1;
  ctx.setLineDash([5,4]);
  ctx.beginPath();
  ctx.moveTo(left,y);
  ctx.lineTo(right,y);
  ctx.stroke();
  ctx.setLineDash([]);
  const labelY=y<top+17 ? y+3 : y-17;
  const labelWidth=Math.ceil(ctx.measureText(ref.label).width)+10;
  ctx.fillStyle="#2a2031";
  ctx.fillRect(right-labelWidth,labelY,labelWidth,15);
  ctx.fillStyle="#ffadb9";
  ctx.textAlign="right";
  ctx.fillText(ref.label,right-5,labelY+11);
  ctx.textAlign="left";
}
function drawLiquidity() {
  const surface=canvasContext(liquidityCanvas);
  if (!surface) return;
  const {ctx,width,height}=surface;
  const plotted=liquidityWindow();
  const view=liqView();
  const shown=plotted.series.filter(s=>!liquidityState.hidden.has(s.item.id));
  const visible=shown.filter(s=>s.values.length);
  const dates=[...new Set(visible.flatMap(s=>s.values.map(v=>v[0])))].sort((a,b)=>a-b);
  if (!dates.length) {
    ctx.clearRect(0,0,width,height);
    liquidityPlot=null;
    liquidityTip.hidden=true;
    return;
  }
  const top=25, bottom=height-29;
  const referenceSeries=visible.find(s=>s.item.id===view.reference?.id);
  const axes={
    left:liquidityAxis(visible.filter(s=>s.axis==="left"),top,bottom,view.zero,
      referenceSeries?.axis==="left" ? view.reference.value : null),
    right:liquidityAxis(visible.filter(s=>s.axis==="right"),top,bottom,Boolean(view.rightZero),
      referenceSeries?.axis==="right" ? view.reference.value : null)
  };
  ctx.font='11px "Segoe UI", "Microsoft YaHei", sans-serif';
  const axisWidth=axis=>axis ? Math.ceil(Math.max(...axis.ticks.map(v=>ctx.measureText(axis.format(v)).width)))+11 : 16;
  const left=Math.max(axes.left ? 44 : 16,axisWidth(axes.left));
  const right=width-Math.max(axes.right ? 39 : 16,axisWidth(axes.right));
  const x=date=>left+(date-plotted.start)/Math.max(TS,plotted.end-plotted.start)*(right-left);
  const calendarHover=shown.some(s=>hasReferencePeriods(s.item) && s.item.rows.length);
  liquidityPlot={dates,x,start:plotted.start,end:plotted.end,calendarHover};
  const primary=axes.left?"left":"right";
  for (const side of ["left","right"]) {
    const axis=axes[side];
    if (!axis) continue;
    const opts=visible.find(s=>s.axis===side);
    ctx.textAlign=side==="left" ? "left" : "right";
    const edge=side==="left" ? 2 : width-2;
    ctx.fillStyle=side==="left" ? "#9eb9d9" : opts.color;
    ctx.fillText(opts.item.unit,edge,14);
    for (const tick of axis.ticks) {
      const y=axis.y(tick);
      if (side===primary || (side==="right" && view.rightZero && tick===0)) {
        const isZero=(side==="left" && view.zero && tick===0) || (side==="right" && view.rightZero && tick===0);
        ctx.strokeStyle=isZero ? "#617892" : "#263851";
        ctx.lineWidth=1;
        ctx.setLineDash(isZero ? [4,4] : []);
        ctx.beginPath();
        ctx.moveTo(left,y);
        ctx.lineTo(right,y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle=side==="left" ? "#93a9c5" : opts.color;
      ctx.fillText(axis.format(tick),edge,y+3);
    }
  }
  drawTrendTicks(ctx,width,height,x,plotted.start,plotted.end,liquidityTick);
  const pixelTolerance=2*(plotted.end-plotted.start)/Math.max(1,right-left);
  visible.forEach(s=>{
    const y=axes[s.axis].y;
    const gapTolerance=Math.max((view.gaps?.[s.item.id] ?? view.gap)*TS,pixelTolerance);
    ctx.strokeStyle=s.color;
    ctx.lineWidth=s===visible[0] ? 2 : 1.55;
    ctx.lineJoin="round";
    ctx.setLineDash(s.dashed ? [5,3] : []);
    pathPoints(ctx,keepVisibleExtremes(s.values,x,right-left),x,y,gapTolerance);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle=s.color;
    const markers=view.markObservations?.includes(s.item.id) ? s.values : s.values.slice(-1);
    for (const [date,v] of markers) {
      ctx.beginPath();
      ctx.arc(x(date),y(v),3,0,Math.PI*2);
      ctx.fill();
    }
  });
  if (referenceSeries) drawLiquidityReference(ctx,view.reference,axes[referenceSeries.axis],left,right,top);
  const focus=liquidityState.focus;
  if (focus==null) {
    liquidityTip.hidden=true;
    return;
  }
  const px=x(focus);
  ctx.strokeStyle="#7792b5";
  ctx.lineWidth=1;
  ctx.setLineDash([4,4]);
  ctx.beginPath();
  ctx.moveTo(px,top);
  ctx.lineTo(px,bottom);
  ctx.stroke();
  ctx.setLineDash([]);
  const focusDate=stampIso(focus);
  const rows=shown.filter(s=>s.values.length || hasReferencePeriods(s.item)).map(s=>{
    const value=s.observations.get(focus);
    const exact=Number.isFinite(value);
    if (exact) {
      ctx.beginPath();
      ctx.fillStyle=s.color;
      ctx.arc(px,axes[s.axis].y(value),3.5,0,Math.PI*2);
      ctx.fill();
    }
    const prior=priorTooltipObservation(s.item,focusDate,value);
    const reading=prior?.[1] ?? value;
    const observed=tooltipObservationDates(s.item,prior?.[0] ?? (exact ? focusDate : null),Boolean(prior));
    return '<div><span style="color:'+s.color+'">'+s.label+'</span><b>'+(
      Number.isFinite(reading) ? liquidityValue(s.item,reading) : "—"
    )+observed+'</b></div>';
  }).join("");
  liquidityTip.innerHTML="<strong>"+focusDate+"</strong>"+rows;
  liquidityTip.hidden=false;
  const tipWidth=liquidityTip.offsetWidth;
  liquidityTip.style.left=Math.max(2,Math.min(width-tipWidth-2,px+(px>width*.60 ? -tipWidth-12 : 12)))+"px";
}

function focusLiquidityAt(event) {
  if (!liquidityPlot) return;
  const date=plotDateAt(liquidityPlot,event.clientX-liquidityCanvas.getBoundingClientRect().left);
  if (date===liquidityState.focus) return;
  liquidityState.focus=date;
  drawLiquidity();
}
function clearLiquidityFocus() {
  if (liquidityState.focus==null) return;
  liquidityState.focus=null;
  drawLiquidity();
}
liquidityCanvas.addEventListener("pointermove",event=>{if(event.pointerType!=="touch")focusLiquidityAt(event);});
liquidityCanvas.addEventListener("pointerdown",event=>{if(event.pointerType==="touch")focusLiquidityAt(event);});
liquidityCanvas.addEventListener("pointerleave",event=>{if(event.pointerType!=="touch")clearLiquidityFocus();});
liquidityCanvas.addEventListener("blur",clearLiquidityFocus);
liquidityCanvas.addEventListener("keydown",event=>{
  if (!liquidityPlot || !["ArrowLeft","ArrowRight","Escape"].includes(event.key)) return;
  event.preventDefault();
  if (event.key==="Escape") return clearLiquidityFocus();
  liquidityState.focus=stepPlotDate(liquidityPlot.dates,liquidityState.focus,event.key);
  drawLiquidity();
});
function selectLiquidityRange(value) {
  liquidityState.range=value;
  liquidityState.focus=null;
}
$("#liq-range-select").addEventListener("change",event=>{
  selectLiquidityRange(event.currentTarget.value);
  renderLiquidity();
});
liquiditySyncBtn.addEventListener("click",()=>$("#refresh-action").click());
liquidityPanel.addEventListener("click",event=>{
  const button=event.target.closest("button");
  if (!button) return;
  const {liqTab,liqView:target,liqRange,liqLegend}=button.dataset;
  if (!liqTab && !target && !liqRange && !liqLegend) return;
  if (liqTab) liquidityChoice(Object.keys(liquidityViews).find(id=>liquidityViews[id].group===liqTab));
  if (target) liquidityChoice(target);
  if (liqRange) selectLiquidityRange(liqRange);
  if (liqLegend) {
    if (liquidityState.hidden.has(liqLegend)) liquidityState.hidden.delete(liqLegend);
    else if (liquidityState.hidden.size===liqView().ids.length-1) return notify("请保留至少一个指标");
    else liquidityState.hidden.add(liqLegend);
    liquidityState.focus=null;
  }
  const attribute=["data-liq-tab","data-liq-view","data-liq-range","data-liq-legend"].find(name=>button.hasAttribute(name));
  const savedSelector='['+attribute+'="'+button.getAttribute(attribute)+'"]';
  const parent=button.parentElement;
  renderLiquidity();
  $(savedSelector,parent)?.focus({preventScroll:true});
});
$("#liq-export").addEventListener("click",()=>{
  const rows=liquidityWindow().series.filter(s=>!liquidityState.hidden.has(s.item.id)).flatMap(s=>
    s.values.map(([date,v])=>[stampIso(date),s.item.id,s.label,+v.toFixed(6),s.item.unit])
  ).sort((a,b)=>a[0].localeCompare(b[0]));
  if (!rows.length) return notify("当前视图暂无已加载数据，请先同步或接入 API");
  downloadObservations("宏观罗盘_流动性_"+liqView().name+"_"+snapshotDate+".csv",rows);
});
let liquidityResize;
addEventListener("resize",()=>{
  clearTimeout(liquidityResize);
  liquidityResize=setTimeout(drawLiquidity,80);
});
renderLiquidity();

  
window.readCompassView=()=>({chart:chartState.group,range:chartState.range,liquidity:liquidityState.view,liqRange:liquidityState.range});
