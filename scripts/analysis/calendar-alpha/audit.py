"""Independent campaign and cash flow checks. Standard library, offline."""
import datetime as dt
import json
import math
import statistics
from pathlib import Path

ROOT = Path('/home/tony/gitrepos/hyperliquid/data/backups/hyperliquid-study')
OUTPUT = Path('data/backups/hyperliquid-study/calendar-alpha')
HOUR = 3_600_000
STEP = 4 * HOUR
DAY = 24 * HOUR
FEE = 0.00045
MAJORS = ('BTC', 'ETH', 'SOL', 'HYPE')


def timestamp(iso):
    return int(dt.datetime.fromisoformat(iso.replace('Z', '+00:00')).timestamp() * 1000)


def load(coin):
    raw = json.loads((ROOT / 'htf-entry-delay' / f'{coin}_4h.json').read_text())
    bars = {r['t']: {k: float(r[k]) for k in 'ohlcv'} for r in raw}
    raw = json.loads((ROOT / 'spot-perp-carry' / f'funding-{coin}.json').read_text())['value']
    funding = {r['time'] // HOUR * HOUR: r['fundingHourly'] for r in raw}
    return bars, funding


def breadth_panel():
    def read(name):
        return json.loads((ROOT / 'htf-replay' / f'v2-{name}.json').read_text())['value']

    panel = {}
    for row in read('meta'):
        coin = row['name']
        if coin in MAJORS[1:]:
            continue
        first = read(f'firstfunding-{coin}')
        bars = read(f'bars-{coin}-1640995200000-1792800000000')
        panel[coin] = {b['time'] + DAY: b['close'] for b in bars if b['time'] >= first}
    return panel


def rotation(panel, time):
    def ratio(bars):
        return bars[time] / bars[time - 7 * DAY]
    benchmark = ratio(panel['BTC'])
    votes = [ratio(bars) > benchmark for coin, bars in panel.items()
             if coin != 'BTC' and all(time - i * DAY in bars for i in range(8))]
    if len(votes) < 50:
        return 0
    return 1 if sum(votes) >= 0.6 * len(votes) else -1 if sum(votes) <= 0.4 * len(votes) else 0


def signals(markets, panel, name, start, end):
    """Yield decision time, entry time, scheduled exit and signed legs."""
    def turnover(t):
        return sum(markets[c][0][b]['v'] * markets[c][0][b]['c']
                   for c in MAJORS[:3] for b in range(t - DAY, t, STEP))

    def absorbed(coin, t):
        bars = markets[coin][0]
        last = bars[t - STEP]
        vols = [bars[b]['v'] for b in range(t - STEP * 43, t - STEP, STEP)]
        return (last['v'] >= 2 * statistics.median(vols) and last['l'] <= last['o'] * 0.99
                and last['c'] * 2 >= last['h'] + last['l'])

    armed = True
    for t in range(start, end, STEP):
        date = dt.datetime.fromtimestamp(t / 1000, dt.timezone.utc)
        longs = [('BTC', 1), ('ETH', 1)]
        if name.startswith('weekend-') and date.hour == 0:
            if name == 'weekend-sunday' and date.weekday() == 6:
                yield t, t, t + 2 * DAY, longs
            if name == 'weekend-monday' and date.weekday() == 0:
                yield t, t, t + DAY, longs
        elif name.startswith('session-') and date.weekday() < 5:
            if date.hour == (12 if name == 'session-us' else 0):
                yield t, t, t + 2 * STEP, longs
        elif name == 'absorption' and absorbed('BTC', t) and absorbed('ETH', t):
            yield t, t + STEP, t + STEP + DAY, longs
        elif date.hour == 0 and name == 'activity-hype-eth':
            prior = [turnover(t - i * DAY) for i in range(1, 21)]
            if turnover(t) >= 1.5 * statistics.median(prior):
                yield t, t + STEP, t + STEP + 2 * DAY, [('HYPE', 1), ('ETH', -1)]
        elif date.hour == 0 and name.startswith(('pairs-', 'breadth-')):
            alt = name.split('-')[1].upper()
            if name.startswith('pairs-'):
                logs = [math.log(markets[alt][0][b]['c'] / markets['BTC'][0][b]['c'])
                        for b in range(t - STEP - 20 * DAY, t, DAY)]
                z = (logs[-1] - statistics.mean(logs[:-1])) / statistics.stdev(logs[:-1])
                armed = armed or abs(z) < 1
                if not armed or abs(z) < 2:
                    continue
                side = -1 if z > 0 else 1
            else:
                side = rotation(panel, t)
            if side:
                accepted = yield t, t + STEP, t + STEP + 3 * DAY, [('BTC', -side), (alt, side)]
                if accepted:
                    armed = False


def replay(markets, panel, name, start, end, slip):
    results = []
    stream = signals(markets, panel, name, start, end)
    flat_at = start
    accepted = None
    while True:
        try:
            t, entry, planned_exit, legs = stream.send(accepted)
        except StopIteration:
            break
        accepted = t >= flat_at
        if not accepted or planned_exit >= end:
            continue
        fills = []
        for coin, side in legs:
            bars, rates = markets[coin]
            price = bars[entry]['o'] * (1 + side * slip)
            fills.append((bars, rates, side * 125 / price, price))
        flat_at = planned_exit
        for time in range(entry, planned_exit, STEP):
            price_pnl = sum(q * (bars[time]['c'] - price) for bars, _, q, price in fills)
            if price_pnl <= -10:
                flat_at = time + STEP
                break
        gross = fees = slippage = funding = 0.0
        for bars, rates, q, price in fills:
            exit_price = bars[flat_at]['o'] * (1 - math.copysign(slip, q))
            gross += q * (bars[flat_at]['o'] - bars[entry]['o'])
            fees += FEE * abs(q) * (price + exit_price)
            slippage += abs(q) * slip * (bars[entry]['o'] + bars[flat_at]['o'])
            for hour in range(entry + HOUR, flat_at + HOUR, HOUR):
                funding += q * bars[hour // STEP * STEP]['o'] * rates[hour]
        results.append((gross, fees, slippage, funding))
    return results


def main():
    markets = {coin: load(coin) for coin in MAJORS}
    panel = breadth_panel()
    checked = 0
    for phase in ('is', 'oos'):
        report = json.loads((OUTPUT / f'screen-{phase}.json').read_text())
        assert len(report['cells']) == 20
        for cell in report['cells']:
            rows = replay(markets, panel, cell['id'], timestamp(cell['start']),
                          timestamp(report['end']), cell['slippageBps'] / 10_000)
            summary = cell['summary']
            assert len(rows) == summary['n'], (phase, cell['id'], 'count')
            totals = [sum(r[i] for r in rows) for i in range(4)]
            for key, total in zip(('grossUsd', 'feesUsd', 'slippageUsd', 'fundingUsd'), totals):
                assert abs(total - summary[key]) < 1e-8, (phase, cell['id'], key)
            net = totals[0] - sum(totals[1:])
            assert abs(net - summary['netUsd']) < 1e-8, (phase, cell['id'], 'net')
            checked += 1
    print(f'PASS. All {checked} cells match independent counts, costs, funding and net P&L.')


if __name__ == '__main__':
    main()
