"""Astra round 4 test A: long an established HL perp after its first Upbit KRW trading day. Fetches HL bars on first run."""
import json, urllib.request, time, os
from datetime import datetime, timezone
B='/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study/'; H=3600_000; DAY=24*H
def ms(s): return int(datetime.strptime(s,'%Y-%m-%d').replace(tzinfo=timezone.utc).timestamp()*1000)
def post(body):
    req=urllib.request.Request('https://api.hyperliquid.xyz/info',data=json.dumps(body).encode(),headers={'Content-Type':'application/json'})
    for k in range(6):
        try: return json.loads(urllib.request.urlopen(req,timeout=30).read())
        except Exception as e: err=e; time.sleep(5+5*k)
    raise err
up=json.load(open(B+'astra-round4/upbit-first-days.json')); man={x['coin']:x for x in json.load(open(B+'listing-drift/manifest.json'))['listings']}
cache=B+'astra-round4/upbit-hl-windows.json'
W=json.load(open(cache)) if os.path.exists(cache) else {}
events=[]
for c,v in up['first'].items():
    if not v['complete'] or v['first'][:10]<'2024-10-01': continue
    d0=ms(v['first'][:10]); btc=up['btc'].get(v['first'][:10])
    if not btc or v['day1_krw']<0.05*btc: continue
    if man[c]['firstFunding']>d0-90*DAY: continue
    events.append((d0,c))
events.sort(); print('eligible events (HL perp 90+ days old):',len(events),[c for _,c in events])
for d0,c in events:
    if c in W: continue
    a,b=d0-36*DAY,d0+8*DAY
    cs=post({"type":"candleSnapshot","req":{"coin":c,"interval":"4h","startTime":a,"endTime":b}}); time.sleep(1.2)
    fs=[]; s=a
    while s<b:
        r=post({"type":"fundingHistory","coin":c,"startTime":s,"endTime":min(b,s+7*DAY)-1}); fs+=r; s+=7*DAY; time.sleep(1.2)
    W[c]=dict(c=[[x['t'],float(x['o']),float(x['h']),float(x['l'])] for x in cs],f=[[round(x['time']/H)*H,float(x['fundingRate'])] for x in fs])
    json.dump(W,open(cache,'w'))
FEE=0.00045
def camp(c,entry,slip):
    bars={x[0]:x for x in W[c]['c']}; fund=dict(W[c]['f']); b=bars.get(entry)
    if not b: return None
    n=125.0; e=b[1]*(1+slip); stop=e*0.92; t=entry; ex=entry+48*H; px=None; hit=False
    while t<ex:
        bb=bars.get(t)
        if not bb: return None
        if t>entry and bb[1]<=stop: px=bb[1]; hit=True; break
        if bb[3]<=stop: px=stop; hit=True; break
        t+=4*H
    end=t+4*H if hit else ex
    if not hit:
        bb=bars.get(ex)
        if not bb: return None
        px=bb[1]
    pf=px*(1-slip); f=sum(fund.get(h,0)*n for h in range(entry+H,end+H,H)); miss=sum(1 for h in range(entry+H,end+H,H) if h not in fund)
    return dict(R=(n/e*(pf-e)-FEE*n-FEE*n/e*pf-f)/10,hit=hit,end=end,miss=miss)
PARTS={'IS':(ms('2024-10-01'),ms('2025-07-01')),'OOS':(ms('2025-07-08'),ms('2026-10-24'))}
for label,shift in (('signal',0),('control (28 days earlier)',-28*DAY)):
    for cost,slip in (('base',0.0030),('stress',0.0075)):
        for part,(a,b) in PARTS.items():
            out=[]; busy=0; nodata=0
            for d0,c in events:
                e=d0+DAY+4*H
                if not (a<=e and e+48*H<=b): continue
                e+=shift
                if shift==0 and e<busy: continue
                r=camp(c,e,slip)
                if r is None: nodata+=1; continue
                out.append((c,r)); busy=r['end'] if shift==0 else busy
            n=len(out)
            if n:
                R=[r['R'] for _,r in out]
                print(f"{label:26} {cost:6} {part:3} n={n} meanR={sum(R)/n:+.3f} total$={10*sum(R):+.1f} wins={sum(x>0 for x in R)} stops={sum(r['hit'] for _,r in out)} half1={sum(R[:n//2])/max(1,n//2):+.3f} half2={sum(R[n//2:])/max(1,n-n//2):+.3f} noData={nodata} fundingMissingHours={sum(r['miss'] for _,r in out)}")
                if label=='signal' and cost=='base': print('    ',[(c,round(r['R'],2)) for c,r in out])
            else: print(label,cost,part,'n=0 noData',nodata)
