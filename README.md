# 宏观罗盘

本地看板。原有页面、图表、经济日历和历史研究采用独立的前端目录，Python 服务负责采集、存储与更新。

## 启动

在 `D:\MyWork\MainBorad` 中执行：

```powershell
docker compose up -d --build --wait
```

打开 [宏观罗盘](http://127.0.0.1:8780)。第一次启动先显示随项目提供的快照，再进行自动采集。右上角「刷新数据」可立即发起采集。「数据状态」分别显示各来源的检查时间、最新观测、新增或修订数量。日度行情只在交易日增加，周度、月度及季度指标按发布机构的日程更新。

运行期间默认每天北京时间 **07:30** 自动采集。每日排程可用环境变量 `COMPASS_DAILY_AT` 调整。指定 `COMPASS_PORT` 可更换本机端口。需要临时关闭自动排程时将 `COMPASS_SCHEDULER` 设为 `0`，手动刷新照常使用。

停止服务并保留数据：

```powershell
docker compose stop
```

## 项目结构

- `frontend/` 保留现有看板设计。Nginx 提供页面并把同源 `/api/` 请求转发至 Python 服务。
- `backend/` 使用 FastAPI、SQLite 和独立采集适配器。数据库写入 Docker 命名卷 `macro-compass_data`。刷新完成后发布整版数据，重复触发会加入当前任务。某个来源失败时，上次成功数据继续可读。
- `compose.yaml` 连接两个容器。对主机只开放本地回环地址的前端端口，后端在容器网络内。

采集优先使用 FRED、纽约联储、Eurostat、BIS、DefiLlama 和行情供应商的公开接口。美国财政部原始日度曲线及 Cboe 收盘数据补齐 FRED 的近期美债和 VIX 观测。ADP、美国财政部、中国国家统计局及部分官方日历使用站点适配器。页面采集参考 `E:\aicreator\ai-crawler` 的「请求与解析分离」结构，独立于现有创作系统运行。

日期按来源观察日保存。ADP 为私营就业周净增的四周移动平均初值。季度融资保留估算、实绩与再融资组合的发布日。黄金使用 XAU/USD 现货，在每个观测日保留最近一次采集。日历展示官方排程，超过排程时间显示「时间已过」。历史研究的较早季度沿用归档，新季度用共同观测日重算。

## API

| 方法 | 地址 | 内容 |
| --- | --- | --- |
| GET | `/api/health` | 服务健康 |
| GET | `/api/dashboard` | 看板数据、来源及刷新状态 |
| GET | `/api/status` | 每个来源的采集状态 |
| POST | `/api/refresh` | 发起刷新，发送空 JSON 对象 |

## 测试

运行 Python 解析、存储、API 与调度测试：

```powershell
$compassTests = (Resolve-Path backend/tests).Path
docker compose run --rm --no-deps -v "${compassTests}:/tests:ro" backend python -m unittest discover -s /tests -v
```

Docker 服务启动后，从 `frontend/` 运行浏览器冒烟测试：

```powershell
npm install
npx playwright install chromium
npm test
```

测试覆盖桌面及窄屏、通胀和就业切换、历史对照、CSV 导出、手动刷新及恢复选择。可用 `COMPASS_SKIP_MANUAL=1` 跳过真实采集环节。
