import asyncio
import logging
import os
import uuid
from contextlib import asynccontextmanager, suppress
from datetime import datetime, time
from functools import partial
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from . import providers as p
from . import pages, releases
from .history import build_history
from .store import Store, merge_patch

LOG = logging.getLogger('uvicorn.error')
BASE = Path(__file__).resolve().parents[1]
FRED_OVERRIDES = {'美债收益率':p.treasury_rates, '美国跨资产行情':p.market_rates}
JOBS = {
    **{label: FRED_OVERRIDES.get(label,partial(p.fetch_fred,keys=keys.split())) for label,keys in p.FRED_GROUPS.items()},
    '纽约联储 SOFR 分位数': p.sofr_tail,
    'SPY 流动性': partial(p.etf_impact,symbol='SPY',key='spyImpact'),
    'TLT 流动性': partial(p.etf_impact,symbol='TLT',key='tltImpact'),
    'MOVE 指数': p.move_index,
    '黄金现货 XAU/USD': p.gold_spot,
    'DefiLlama 稳定币': partial(p.defi,stable=True),
    'DefiLlama TVL': partial(p.defi,stable=False),
    'Binance BTC 现货冲击': p.btc_impact,
    'Deribit BTC DVOL': p.deribit_dvol,
    'Deribit BTC 资金费率': p.deribit_funding,
    'OKX BTC 合约持仓': p.btc_open_interest,
    'ADP 周度就业': pages.adp,
    '美国财政部季度融资估算': pages.treasury_finance,
    '美国财政部再融资公告': pages.treasury_refunding,
    '国家统计局中国 CPI': pages.china_cpi,
    'Eurostat 欧元区 HICP': p.euro_inflation,
    'BIS 日本政策利率': partial(p.bis_policy,country='JP',key='bojRate'),
    'BIS 中国政策利率': partial(p.bis_policy,country='CN',key='chinaPolicyRate'),
    'BLS 发布日历': pages.bls_calendar,
    'BEA 发布日历': pages.bea_calendar,
    'FOMC 会议日历': pages.fomc_calendar,
    '美国 CPI 实际发布日期': partial(releases.bls_releases,code='cpi',title='Consumer Price Index',group='cpi'),
    '美国就业实际发布日期': partial(releases.bls_releases,code='empsit',title='Employment Situation',group='jobs'),
    '美国 PCE 实际发布日期': releases.bea_pce_releases,
    '联储 H.4.1 实际发布日期': releases.h41_releases,
}


class Settings:
    def __init__(self):
        self.database = Path(os.environ.get('COMPASS_DATABASE',BASE/'runtime'/'dashboard.db'))
        self.timezone = ZoneInfo(os.environ.get('COMPASS_TIMEZONE','Asia/Shanghai'))
        self.daily_at = time.fromisoformat(os.environ.get('COMPASS_DAILY_AT','07:30'))
        self.scheduler = os.environ.get('COMPASS_SCHEDULER','1') == '1'


class Service:
    def __init__(self, settings, store, jobs=None):
        self.settings, self.store = settings, store
        self.jobs = JOBS if jobs is None else jobs
        self.snapshot, self.status = store.load()
        self.task = None
        self.active = None

    def now(self):
        return datetime.now(self.settings.timezone)

    def state(self):
        return {**self.status,'running':self.active,'daily_at':self.settings.daily_at.isoformat(timespec='minutes'),
                'timezone':str(self.settings.timezone),'scheduled':self.settings.scheduler}

    def trigger(self, kind):
        if self.active:
            return self.active, False
        self.active = {'id':uuid.uuid4().hex,'kind':kind,'started_at':self.now().isoformat()}
        self.task = asyncio.create_task(self.refresh(self.active))
        return self.active, True

    def due(self, now):
        if not self.status.get('last_run'):
            return True
        return now.time() >= self.settings.daily_at and self.status.get('scheduled_date') != now.date().isoformat()

    async def scheduler(self):
        while True:
            if self.due(self.now()):
                self.trigger('scheduled')
            await asyncio.sleep(30)

    async def refresh(self, run):
        now = self.now()
        dry_sources = self.status.get('sources', {})
        fresh_sources = {label:value for label,value in dry_sources.items() if label in self.jobs}
        snapshot = self.snapshot
        gate = asyncio.Semaphore(7)

        async def collect(label, provider, client):
            try:
                async with gate:
                    patch = await asyncio.wait_for(provider(client=client,today=now.date()),timeout=105)
                return label, patch, None
            except Exception as exc:
                error = f'HTTP {exc.response.status_code}' if isinstance(exc,httpx.HTTPStatusError) else f'{type(exc).__name__}: {str(exc)[:160]}'
                return label, None, error

        try:
            good=0
            async with httpx.AsyncClient(timeout=httpx.Timeout(12, connect=8),follow_redirects=True,max_redirects=4,
                    headers={'User-Agent':'MacroCompass/1.0 (local data dashboard)'},
                    limits=httpx.Limits(max_connections=9,max_keepalive_connections=7)) as client:
                pending = [asyncio.create_task(collect(label,job,client)) for label,job in self.jobs.items()]
                try:
                    for task in asyncio.as_completed(pending):
                        label,patch,error = await task
                        old = dry_sources.get(label,{})
                        checked=self.now().isoformat()
                        if error is None:
                            try:
                                candidate,counts,latest,changes = merge_patch(snapshot,patch,now.date().isoformat())
                            except (KeyError,TypeError,ValueError) as exc:
                                LOG.warning('Invalid update from %s: %s',label,exc)
                                fresh_sources[label]={**old,'state':'failed','checked_at':checked,'error':'来源结果格式异常'}
                                continue
                            if counts or any(patch.get(group) for group in ('fiscal','calendar','links','release_dates')):
                                snapshot=candidate
                                good+=1
                                fresh_sources[label] = {'state':'partial' if patch.get('missing') else 'ok',
                                    'checked_at':checked,'success_at':checked,'missing':patch.get('missing',[]),
                                    'observations':sum(counts.values()),'latest':latest,'changes':changes}
                                continue
                            error='来源返回空结果，已保留上次数据'
                        fresh_sources[label]={**old,'state':'failed','checked_at':checked,'error':error}
                        LOG.warning('Provider %s: %s',label,error)
                finally:
                    for task in pending:
                        task.cancel()
                    await asyncio.gather(*pending,return_exceptions=True)
            if good:
                snapshot['history']=build_history(snapshot,now.date())
            finished=self.now().isoformat()
            partial_count=sum(source['state']=='partial' for source in fresh_sources.values())
            failed=len(self.jobs)-good
            activity = [source['changes'] for source in fresh_sources.values() if source['state'] in ('ok','partial')]
            status = {**self.status,'revision':self.status.get('revision',0)+1,'sources':fresh_sources,
                'last_run':{**run,'finished_at':finished,'state':'failed' if not good else 'partial' if failed or partial_count else 'ok',
                            'succeeded':good,'failed':failed,'partial':partial_count,
                            'new_observations':sum(item['added'] for item in activity),
                            'revised_observations':sum(item['revised'] for item in activity),
                            'metadata_changed':any(item['metadata_changed'] for item in activity)}}
            if run['kind']=='scheduled':
                status['scheduled_date']=now.date().isoformat()
            if good:
                status['updated_at']=finished
            self.store.save(snapshot,status)
            self.snapshot,self.status = snapshot,status
        except Exception:
            LOG.exception('Unable to publish dashboard refresh')
            failed_status = {**self.status,'last_run':{**run,'finished_at':self.now().isoformat(),'state':'failed',
                'succeeded':0,'failed':len(self.jobs),'partial':0}}
            if run['kind']=='scheduled':
                failed_status['scheduled_date']=now.date().isoformat()
            self.store.save(self.snapshot,failed_status)
            self.status=failed_status
        finally:
            self.active=None


def create_app(settings=None, jobs=None):
    settings=settings or Settings()

    @asynccontextmanager
    async def lifespan(app):
        store=Store(settings.database, BASE/'seed'/'dashboard.json')
        service=app.state.service=Service(settings,store,jobs)
        scheduler=asyncio.create_task(service.scheduler()) if settings.scheduler else None
        try:
            yield
        finally:
            for task in (scheduler,service.task):
                if task:
                    task.cancel()
                    with suppress(asyncio.CancelledError):
                        await task
            store.connection.close()

    app=FastAPI(title='Macro Compass',lifespan=lifespan)

    @app.get('/api/health')
    async def health():
        return {'ok':True}

    @app.get('/api/status')
    async def status(request: Request):
        return JSONResponse(request.app.state.service.state(),headers={'Cache-Control':'no-store'})

    @app.get('/api/dashboard')
    async def dashboard(request: Request):
        service=request.app.state.service
        return JSONResponse({**service.snapshot,'status':service.state()},headers={'Cache-Control':'no-store'})

    @app.post('/api/refresh',status_code=202)
    async def refresh(request: Request):
        if request.headers.get('sec-fetch-site')=='cross-site' or request.headers.get('content-type','').split(';')[0]!='application/json':
            raise HTTPException(415,'请从本地看板发起 JSON 刷新请求')
        record,started=request.app.state.service.trigger('manual')
        return {'run':record,'started':started}

    return app


app=create_app()
