"""Non-destructive station zero, measured only at the operator-confirmed RS reference pose."""
import json
import math
import statistics
import time
from pathlib import Path
import arm

FILE=Path(__file__).resolve().parent / '.local' / 'rs-zero.json'


def load():
    try:
        doc=json.loads(FILE.read_text())
        q=doc['zero']
        if doc['model']=='B601-RS' and len(q)==7 and all(math.isfinite(x) and abs(x)<.26 for x in q):
            return doc
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return None


def sample(motors, cancelled):
    rows=arm.read(motors)
    error=arm.guard(rows)
    if cancelled():
        raise InterruptedError
    if error:
        raise RuntimeError(error)
    return [r['q'] for r in rows]


def measure(motors, cancelled, previous=None):
    samples=[]
    for _ in range(12):
        samples.append(sample(motors,cancelled))
        time.sleep(.045)
    columns=list(zip(*samples))
    zero=previous['zero'] if previous else [statistics.median(c) for c in columns]
    samples.extend(sample(motors,cancelled) for _ in range(4))
    columns=list(zip(*samples))
    if max(max(c)-min(c) for c in columns)>math.radians(.35):
        raise RuntimeError('측정 중 자세가 변했습니다. 정지 후 다시 측정하세요')
    worst=[max((a-z for a in col),key=abs) for col,z in zip(columns,zero)]
    residual=max(map(abs,worst))
    if residual>math.radians(arm.REFERENCE_DEG):
        axes=[f'J{i} {math.degrees(d):+.3f}°' for i,d in enumerate(worst,1)
              if abs(d)>math.radians(arm.REFERENCE_DEG)]
        raise RuntimeError('저장 기준 차이 · '+' / '.join(axes))
    result=dict(model='B601-RS',zero=zero,stamp=previous['stamp'] if previous else time.strftime('%Y-%m-%d %H:%M:%S'),
                error=round(math.degrees(residual),3))
    if cancelled():
        raise InterruptedError
    if not previous:
        FILE.parent.mkdir(exist_ok=True)
        if FILE.exists():
            backup=FILE.with_name('rs-zero-'+str(time.time_ns())+'.json')
            backup.write_bytes(FILE.read_bytes())
        tmp=FILE.with_suffix('.tmp')
        tmp.write_text(json.dumps(result,allow_nan=False))
        tmp.replace(FILE)
    return result
