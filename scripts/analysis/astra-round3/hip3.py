import json, glob, os
from datetime import datetime, timedelta, date
from zoneinfo import ZoneInfo
NY=ZoneInfo('America/New_York'); UTC=ZoneInfo('UTC')
D='/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study/hip3/'
bars={}
for f in glob.glob(D+'xyz_*-1h.json'):
    c=os.path.basename(f)[4:-8]
    bars[c]={b['timestamp']:b for b in json.load(open(f))['value']}
HOL={date(2026,5,25),date(2026,6,19),date(2026,7,3),date(2026,9,7)}
def ts(d,h): return int(datetime(d.year,d.month,d.day,h,tzinfo=NY).timestamp()*1000)
def sess(d): return d.weekday()<5 and d not in HOL
def op(c,d,h):
    b=bars[c].get(ts(d,h)); return b['open'] if b else None
START,END=date(2026,5,5),date(2026,10,24)
FEE=0.00045
def summarize(name,tr):
    n=len(tr)
    if not n: print(name,'n=0'); return
    tr.sort(key=lambda x:x[0]); R=[x[2] for x in tr]
    months={}
    for d,c,r,st in tr: months.setdefault(d.strftime('%Y-%m'),[]).append(r)
    best=max(months,key=lambda m:sum(months[m])); rest=[r for m,v in months.items() if m!=best for r in v]
    print(f"{name}: n={n} meanR={sum(R)/n:+.3f} total$={10*sum(R):+.2f} wins={sum(r>0 for r in R)} stops={sum(x[3] for x in tr)} half1={sum(R[:n//2])/max(1,n//2):+.3f} half2={sum(R[n//2:])/max(1,n-n//2):+.3f} exBestMonth={(sum(rest)/len(rest) if rest else float('nan')):+.3f}")
    print('   by month:',{m:(len(v),round(sum(v)/len(v),2)) for m,v in sorted(months.items())})
def etf(coins,slip,thr=0.07):
    out=[]; d=START
    while d<END:
        prev=d-timedelta(days=1)
        if d.weekday() in (1,2,3,4) and sess(d) and sess(prev):
            best=None
            for c in coins:
                a,b=op(c,prev,16),op(c,d,14)
                if a and b:
                    r=b/a-1
                    if abs(r)>=thr and (best is None or abs(r)>abs(best[1])): best=(c,r)
            if best:
                c,r=best; side=1 if r>0 else -1
                b15=bars[c].get(ts(d,15)); x=op(c,d,16)
                if b15 and x:
                    e=b15['open']*(1+side*slip); stop=e*(1-side*0.03)
                    hit=(b15['low']<=stop) if side>0 else (b15['high']>=stop)
                    px=(stop if hit else x)*(1-side*slip)
                    ret=side*(px/e-1)-2*FEE
                    out.append((d,c,ret/0.03,hit))
        d+=timedelta(days=1)
    return out
def weekend(slipIn,slipOut,thr=0.03):
    out=[]; d=START
    while d<END:
        if d.weekday()==6:
            fri,mon=d-timedelta(days=2),d+timedelta(days=1)
            if sess(fri) and sess(mon):
                rets={}
                for c in bars:
                    a,b=op(c,fri,16),op(c,d,18)
                    if a and b: rets[c]=b/a-1
                if len(rets)>=12:
                    v=sorted(rets.values()); med=(v[len(v)//2]+v[(len(v)-1)//2])/2
                    c=max(rets,key=lambda k:abs(rets[k]-med)); res=rets[c]-med
                    if abs(res)>=thr:
                        side=-1 if res>0 else 1
                        e0=op(c,d,19)
                        if e0:
                            e=e0*(1+side*slipIn); stop=e*(1-side*0.05)
                            t=ts(d,19); endt=ts(mon,11); px=None; hit=False; ok=True
                            while t<endt:
                                b=bars[c].get(t)
                                if not b: ok=False; break
                                if t>ts(d,19) and ((b['open']<=stop) if side>0 else (b['open']>=stop)): px=b['open']; hit=True; break
                                if (b['low']<=stop) if side>0 else (b['high']>=stop): px=stop; hit=True; break
                                t+=3600_000
                            if ok:
                                if not hit: px=op(c,mon,11)
                                if px:
                                    px*=(1-side*(slipIn if hit else slipOut))
                                    out.append((d,c,(side*(px/e-1)-2*FEE)/0.05,hit))
        d+=timedelta(days=1)
    return out
L=['TSLA','NVDA','MSTR','AMD','PLTR']; M=['AAPL','MSFT','AMZN','GOOGL','META']
print('coverage:',{c:(datetime.fromtimestamp(min(b)/1000,UTC).strftime('%m-%d'),datetime.fromtimestamp(max(b)/1000,UTC).strftime('%m-%d')) for c,b in list(bars.items())[:6]})
summarize('ETF rebalance base (lev names, 7%)',etf(L,0.0016))
summarize('ETF rebalance stress',etf(L,0.0040))
summarize('ETF diag megacaps 7%',etf(M,0.0016))
summarize('ETF gross, no slip (lev names)',etf(L,0.0))
for t in etf(L,0.0016): print('    ',t[0],t[1],f"{t[2]:+.2f}",'STOP' if t[3] else '')
summarize('Weekend unwind base',weekend(0.0040,0.0016))
summarize('Weekend unwind stress',weekend(0.0100,0.0040))
summarize('Weekend gross, no slip',weekend(0,0))
for t in weekend(0.0040,0.0016): print('    ',t[0],t[1],f"{t[2]:+.2f}",'STOP' if t[3] else '')
