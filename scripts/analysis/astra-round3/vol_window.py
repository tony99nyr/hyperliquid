import json, math, random, sys
from datetime import datetime, timezone
D='/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study/'
H=3600_000; DAY=24*H
def ms(s): return int(datetime.strptime(s,'%Y-%m-%d').replace(tzinfo=timezone.utc).timestamp()*1000)
COINS=['BTC','ETH','SOL','HYPE']
daily={c:{b['t']:b for b in json.load(open(D+f'htf-entry-delay/{c}_1d.json')) if float(b['v'])>0} for c in COINS}
h4={c:{b['t']:b for b in json.load(open(D+f'htf-entry-delay/{c}_4h.json'))} for c in COINS}
fund={}
for c in COINS:
    f={}
    for r in json.load(open(D+f'spot-perp-carry/funding-{c}.json'))['value']:
        f[round(r['time']/H)*H]=r['fundingHourly']
    fund[c]=f
PARTS={'IS':(ms('2024-09-01'),ms('2025-07-01')),'OOS':(ms('2025-07-08'),ms('2026-10-24'))}
HYPE_START=ms('2025-01-01')
def signal(c,close_t):
    # close_t = time of the daily close (00:00). Uses the 21 daily bars that end there.
    rets=[]
    for k in range(20,-1,-1):
        b=daily[c].get(close_t-(k+1)*DAY)
        if not b: return None
        rets.append(b)
    lr=[math.log(float(rets[i]['c'])/float(rets[i-1]['c'])) for i in range(1,21)]
    sq=[x*x for x in lr]; s=sum(sq)
    if s<=0: return None
    share=sq[0]/s
    if share<0.30: return None
    if abs(sum(lr[-3:]))>0.04: return None
    return share
def trade(c,entry_t,slip):
    b=h4[c].get(entry_t)
    if not b: return None
    fee=0.00045; e=float(b['o'])*(1+slip); stop=e*0.95; notional=200.0; qty=notional/e
    exit_t=entry_t+48*H; t=entry_t; px=None; stopped=False
    while t<exit_t:
        bb=h4[c].get(t)
        if not bb: return 'MISSING'
        o,l=float(bb['o']),float(bb['l'])
        if t>entry_t and o<=stop: px=o; stopped=True; break
        if l<=stop: px=stop; stopped=True; break
        t+=4*H
    end_t=t+4*H if stopped else exit_t
    if not stopped:
        bb=h4[c].get(exit_t)
        if not bb: return 'MISSING'
        px=float(bb['o'])
    px_fill=px*(1-slip)
    f=0.0; hh=entry_t+H
    while hh<=end_t:
        r=fund[c].get(hh)
        if r is None: return 'MISSING'
        f+=r*notional; hh+=H
    pnl=qty*(px_fill-e)-fee*notional-fee*qty*px_fill-f
    return dict(coin=c,entry=entry_t,end=end_t,R=pnl/10,stopped=stopped,fund=f)
def run(part,slip):
    a,b=PARTS[part]; out=[]; busy_until=0; miss=0; t=a
    while t<b:
        cands=[]
        for c in COINS:
            if c=='HYPE' and t<HYPE_START: continue
            s=signal(c,t)
            if s is not None: cands.append((-s,c))
        entry=t+4*H
        if cands and entry>=busy_until and entry+48*H<=b:
            cands.sort(); c=cands[0][1]
            r=trade(c,entry,slip)
            if r=='MISSING' or r is None: miss+=1
            else: out.append(r); busy_until=r['end']
        t+=DAY
    return out,miss
def boot(tr,part):
    a,b=PARTS[part]; nb=int((b-a)//(28*DAY)); blocks=[[] for _ in range(nb+1)]
    for x in tr: blocks[min(nb,int((x['entry']-a)//(28*DAY)))].append(x['R'])
    rnd=random.Random(20261214); means=[]
    N=20000
    for _ in range(N):
        s=0;n=0
        for _ in blocks:
            bl=rnd.choice(blocks); s+=sum(bl); n+=len(bl)
        if n: means.append(s/n)
    means.sort(); m=sum(x['R'] for x in tr)/len(tr)
    lo=means[int(0.003125*len(means))]; lo5=means[int(0.05*len(means))]
    tail=sum(1 for x in means if x-m>=m)/len(means)  # centred null: P(mean* - m >= m)
    occ=sum(1 for bl in blocks if bl)
    best=max(range(len(blocks)),key=lambda i:sum(blocks[i]))
    rest=[r for i,bl in enumerate(blocks) if i!=best for r in bl]
    return lo,lo5,tail,occ,(sum(rest)/len(rest) if rest else float('nan'))
for name,slip in (('base',0.0016),('stress',0.0032)):
    for part in ('IS','OOS'):
        tr,miss=run(part,slip)
        n=len(tr)
        if not n: print(name,part,'n=0 missing',miss); continue
        m=sum(x['R'] for x in tr)/n
        lo,lo5,tail,occ,exb=boot(tr,part)
        half=sorted(tr,key=lambda x:x['entry']); h1=half[:n//2]; h2=half[n//2:]
        print(f"{name} {part}: n={n} meanR={m:+.3f} total$={10*sum(x['R'] for x in tr):+.2f} stops={sum(x['stopped'] for x in tr)} wins={sum(x['R']>0 for x in tr)} funding$={sum(x['fund'] for x in tr):.2f} missing={miss} occBlocks={occ} exBestR={exb:+.3f} half1={sum(x['R'] for x in h1)/max(1,len(h1)):+.3f} half2={sum(x['R'] for x in h2)/max(1,len(h2)):+.3f} lo(0.3%)={lo:+.3f} lo(5%)={lo5:+.3f} nullTail={tail:.3f}")
        if name=='base':
            from collections import Counter
            print('   coins',dict(Counter(x['coin'] for x in tr)))
            for x in tr: print('   ',datetime.fromtimestamp(x['entry']/1000,timezone.utc).strftime('%Y-%m-%d'),x['coin'],f"{x['R']:+.2f}",'STOP' if x['stopped'] else '')
