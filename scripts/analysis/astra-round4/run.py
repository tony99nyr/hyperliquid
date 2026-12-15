"""Astra round 4: three frozen tests on fetched public history. Run: python3 -I run.py (from any folder)."""
import json, glob, zipfile, csv, io, re, random, html
from datetime import datetime, timedelta, timezone, date
from zoneinfo import ZoneInfo
B='/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study/'
H=3600_000; UTC=timezone.utc; NY=ZoneInfo('America/New_York')
def ms(*a): return int(datetime(*a,tzinfo=UTC).timestamp()*1000)
h4={b['t']:b for b in json.load(open(B+'htf-entry-delay/BTC_4h.json'))}
fund={round(r['time']/H)*H:r['fundingHourly'] for r in json.load(open(B+'spot-perp-carry/funding-BTC.json'))['value']}
PARTS={'IS':(ms(2024,9,1),ms(2025,7,1)),'OOS':(ms(2025,7,8),ms(2026,10,24))}
FEE=0.00045
def campaign(entry_t,side,hold_h,stop_frac,slip):
    b=h4.get(entry_t)
    if not b: return None
    notional=min(400,10/stop_frac); e=float(b['o'])*(1+side*slip); stop=e*(1-side*stop_frac); qty=notional/e
    t=entry_t; exit_t=entry_t+hold_h*H; px=None; hit=False
    while t<exit_t:
        bb=h4.get(t)
        if not bb: return None
        o,hi,lo=float(bb['o']),float(bb['h']),float(bb['l'])
        if t>entry_t and ((o<=stop) if side>0 else (o>=stop)): px=o; hit=True; break
        if (lo<=stop) if side>0 else (hi>=stop): px=stop; hit=True; break
        t+=4*H
    end=t+4*H if hit else exit_t
    if not hit:
        bb=h4.get(exit_t)
        if not bb: return None
        px=float(bb['o'])
    pf=px*(1-side*slip); f=0.0; hh=entry_t+H
    while hh<=end:
        r=fund.get(hh)
        if r is None: return None
        f+=side*r*notional; hh+=H
    pnl=side*qty*(pf-e)-FEE*notional-FEE*qty*pf-f
    return dict(entry=entry_t,end=end,R=pnl/10,hit=hit,side=side)
def replay(signals,hold_h,stop,slip,part):
    a,b=PARTS[part]; out=[]; busy=0
    for t,side in sorted(signals):
        if t<a or t+hold_h*H>b or t<busy: continue
        r=campaign(t,side,hold_h,stop,slip)
        if r: out.append(r); busy=r['end']
    return out
def stats(tr,part):
    n=len(tr)
    if n==0: return 'n=0'
    R=[x['R'] for x in tr]; m=sum(R)/n
    a,b=PARTS[part]; nb=int((b-a)//(28*24*H))+1; blocks=[[] for _ in range(nb)]
    for x in tr: blocks[min(nb-1,int((x['entry']-a)//(28*24*H)))].append(x['R'])
    rnd=random.Random(20261214); means=[]
    for _ in range(20000):
        s=0;k=0
        for _ in blocks:
            bl=rnd.choice(blocks); s+=sum(bl); k+=len(bl)
        if k: means.append(s/k)
    means.sort(); lo=means[int(0.005*len(means))]; tail=sum(1 for v in means if v<=0)/len(means)
    best=max(range(nb),key=lambda i:sum(blocks[i])); rest=[r for i,bl in enumerate(blocks) if i!=best for r in bl]
    return (f"n={n} meanR={m:+.3f} total$={10*sum(R):+.1f} wins={sum(r>0 for r in R)} stops={sum(x['hit'] for x in tr)} "
            f"long/short={sum(x['side']>0 for x in tr)}/{sum(x['side']<0 for x in tr)} half1={sum(R[:n//2])/max(1,n//2):+.3f} half2={sum(R[n//2:])/max(1,n-n//2):+.3f} "
            f"exBest={(sum(rest)/len(rest) if rest else float('nan')):+.3f} lo0.5%={lo:+.3f} P(mean<=0)={tail:.3f} blocks={sum(1 for bl in blocks if bl)}")
def report(name,signals,hold,stop,control=None):
    print('\n== '+name)
    for cost,slip in (('base',0.0016),('stress',0.0032)):
        for part in ('IS','OOS'):
            print(f"  {cost:6} {part:3} {stats(replay(signals,hold,stop,slip,part),part)}")
    if control is not None:
        for part in ('IS','OOS'): print(f"  control base {part:3} {stats(replay(control,hold,stop,0.0016,part),part)}")
def pct(vals,q):
    v=sorted(vals); return v[min(len(v)-1,int(q*len(v)))]

# ---- D: Coinbase participation
cb={r[0]*1000:r for r in json.load(open(B+'astra-round4/coinbase-btcusd-1h.json'))}
bn={}
for z in sorted(glob.glob(B+'catalyst-classes/binance-klines/BTCUSDT-15m-*.zip')):
    with zipfile.ZipFile(z) as zf:
        for row in csv.reader(io.TextIOWrapper(zf.open(zf.namelist()[0]))):
            if not row[0].isdigit(): continue
            t=int(row[0]); t=t//1000 if t>10**14 else t
            bn[t]=float(row[5])
sigD=[];ctlD=[];hist=[]; d=date(2024,6,3)
while d<date(2026,10,24):
    if d.weekday()<5:
        t0=ms(d.year,d.month,d.day,12); hrs=[cb.get(t0+i*H) for i in range(8)]; q=[bn.get(t0+i*900_000) for i in range(32)]
        if all(hrs) and all(v is not None for v in q) and sum(q)>0:
            ratio=sum(h[5] for h in hrs)/sum(q); ret=hrs[-1][4]/hrs[0][3]-1
            if len(hist)>=60:
                w=hist[-60:]; side=1 if ret>0 else -1; entry=t0+12*H
                if abs(ret)>=0.0075:
                    if ratio>pct(w,0.8): sigD.append((entry,side))
                    elif pct(w,0.4)<=ratio<=pct(w,0.6): ctlD.append((entry,side))
            hist.append(ratio)
    d+=timedelta(days=1)
report('D Coinbase spot participation -> follow, 36h, stop 3%',sigD,36,0.03,ctlD)

# ---- C: Treasury dealer share
au=json.load(open(B+'astra-round4/treasury-auctions.json')); byterm={}; sigC=[]; ctlC=[]
TERMS={'2-Year','3-Year','5-Year','7-Year','10-Year','20-Year','30-Year'}
for a in sorted(au,key=lambda x:x['auction_date']):
    if a['security_type'] not in ('Note','Bond') or a['original_security_term'] not in TERMS: continue
    if a.get('inflation_index_security')=='Yes' or a.get('floating_rate')=='Yes': continue
    try: pd_,di,ind=float(a['primary_dealer_accepted']),float(a['direct_bidder_accepted']),float(a['indirect_bidder_accepted'])
    except (TypeError,ValueError): continue
    share=pd_/(pd_+di+ind); hist=byterm.setdefault(a['original_security_term'],[])
    y,m,dd=map(int,a['auction_date'].split('-')); hm=datetime.strptime(a['closing_time_comp'],'%I:%M %p')
    dl=datetime(y,m,dd,hm.hour,hm.minute,tzinfo=NY).astimezone(UTC)+timedelta(hours=4)
    e=int(dl.timestamp()*1000); e=((e+4*H-1)//(4*H))*(4*H)
    if len(hist)>=12:
        if share>=pct(hist[-12:],0.75): sigC.append((e,-1))
        else: ctlC.append((e,-1))
    hist.append(share)
report('C Treasury high dealer share -> short BTC, 36h, stop 3%',sigC,36,0.03,ctlC)

# ---- B: ETF flows
raw=open(B+'astra-round4/farside-btc.html',encoding='utf-8',errors='replace').read(); flows=[]
for tr in re.findall(r'<tr[^>]*>(.*?)</tr>',raw,flags=re.S):
    cells=[html.unescape(re.sub(r'<[^>]+>','',c)).strip() for c in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>',tr,flags=re.S)]
    if len(cells)<3: continue
    try: dt=datetime.strptime(cells[0],'%d %b %Y').date()
    except ValueError: continue
    v=cells[-1].replace(',','')
    if v in ('','-'): continue
    neg=v.startswith('('); v=v.strip('()')
    try: flows.append((dt,-float(v) if neg else float(v)))
    except ValueError: pass
flows.sort(); print('\nETF rows',len(flows),flows[0],flows[-1])
sigB=[]; sums=[]; pers=[]
for i in range(2,len(flows)):
    last=[f for _,f in flows[i-2:i+1]]; s=sum(last)
    if len(sums)>=60 and all(x>0 for x in last) or (len(sums)>=60 and all(x<0 for x in last)):
        if abs(s)>=pct([abs(x) for x in sums[-60:]],0.8):
            dd=flows[i][0]+timedelta(days=3); side=1 if s>0 else -1
            sigB.append((ms(dd.year,dd.month,dd.day,16),side))
            nxt=[f for _,f in flows[i+1:i+4]]
            if len(nxt)==3: pers.append(side*sum(nxt))
    sums.append(s)
report('B ETF 3-day persistent flow -> follow BTC, 48h, stop 3%',sigB,48,0.03)
allfw=[abs(sum(f for _,f in flows[i:i+3])) for i in range(len(flows)-3)]
print(f"  flow persistence: next-3-day flow in signal direction mean {sum(pers)/max(1,len(pers)):+.0f} $m over {len(pers)} signals, share positive {sum(p>0 for p in pers)/max(1,len(pers)):.2f}; unconditional mean |3-day flow| {sum(allfw)/len(allfw):.0f} $m")
