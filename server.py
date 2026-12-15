"""Loopback-only dashboard. Physical actuation requires --hardware and a live operator."""
import argparse
import copy
import json
import time
import threading
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version, PackageNotFoundError
import arm
import calibration
import kinematics as ik
import numpy as np

ROOT = Path(__file__).resolve().parent
clock = time.monotonic
lock = threading.RLock()
busy = threading.Lock()
cancel = threading.Event()
state = dict(profile=3,calibrated=False,cal=None,rate=1.0,rows=[], phase='대기', message='장치 확인 전', step=0, active='', events=[])
last_read = last_beat = 0
hardware = False
recent = {}
ACTIONS = {'one':-1, 'two':1, 'minus':-1, 'plus':1}


def log(message):
    state['message'] = message
    state['events'] = [[time.strftime('%H:%M:%S'), message]] + state['events'][:39]
    if hardware:
        try:
            (ROOT/'.local').mkdir(exist_ok=True)
            (ROOT/'.local'/'events.json').write_text(json.dumps(state['events'], ensure_ascii=False))
        except OSError:
            pass


def publish(rows, step):
    global last_read
    with lock:
        last_read = clock()
        state.update(rows=copy.deepcopy(rows), step=step)


def expired():
    return cancel.is_set() or clock() - last_beat > .38


def calibrate(op):
    if not hardware or not busy.acquire(False):
        return 409
    try:
        with lock:
            cancel.clear()
            state.update(calibrated=False,phase='보정 중')
        prev=calibration.load() if op=='verify' else None
        if op=='verify' and not prev:
            raise RuntimeError('저장된 기준이 없습니다')
        with arm.bus() as motors:
            doc=calibration.measure(motors,cancel.is_set,prev)
            rows=arm.read(motors)
        with lock:
            if cancel.is_set():
                raise InterruptedError
            state.update(cal=doc,calibrated=True,phase='대기',rate=1.0)
            publish(rows,0)
            log(f"기준 자세 측정 완료 · 최대 잔차 {doc['error']:.3f}°")
        return 200
    except Exception as ex:
        with lock:
            state.update(phase='점검',calibrated=False)
            log(str(ex) if type(ex) is RuntimeError else '기준 측정 중단 · 연결 및 자세 확인')
        return 422
    finally:
        busy.release()


def run(name):
    try:
        with arm.bus() as motors:
            result = arm.wrist(motors, ACTIONS[name], expired, publish, name in ('minus','plus'),lambda:state['rate'])
        with lock:
            state['phase'] = '대기'
            log(result)
    except InterruptedError:
        with lock:
            state.update(phase='정지', rows=[])
            log('조작 중단 · 모터 상태를 다시 확인하세요')
    except Exception as ex:
        with lock:
            state.update(phase='점검', rows=[],calibrated=False)
            detail = str(ex) if type(ex) is RuntimeError else '통신 또는 구동 오류'
            log(detail + ' · 실물 정지 상태 확인 필요')
    finally:
        with lock:
            state.update(active='', step=0)
            busy.release()


def probe():
    if not hardware or not busy.acquire(False):
        return
    try:
        with arm.bus() as motors:
            rows = arm.read(motors)
        publish(rows, 0)
        with lock:
            if state['phase'] in ('대기','연결 대기') and not state['events']:
                state.update(phase='대기', message='모터 7개 응답')
    except Exception:
        with lock:
            state.update(rows=[], calibrated=False, phase='연결 대기', message='USB-C 연결과 로봇 전원을 확인하세요')
    finally:
        busy.release()


def snapshot():
    with lock:
        rows = state['rows'] if clock()-last_read < 6 else []
        if rows and state['cal']:
            rows=[dict(r,angle=r['q']-z) for r,z in zip(rows,state['cal']['zero'])]
        return {**state, 'rows':rows, 'hardware':hardware, 'reason':arm.guard(rows) or ('' if state['calibrated'] else '영점 보정 필요'),
                'fresh':round(clock()-last_read,2) if rows else None}


def control(data):
    global last_beat
    op, ident = data.get('op'), data.get('id')
    if op == 'probe':
        probe()
        return 200
    if op in ('calibrate','verify') and data.get('confirmed') is True:
        return calibrate(op)
    rate=data.get('rate',1)
    if not isinstance(rate,(int,float)) or not 1<=rate<=1.5:
        return 400
    with lock:
        now = clock()
        for k in list(recent):
            if now-recent[k]>60:
                del recent[k]
        if op == 'stop':
            cancel.set()
            if isinstance(ident,str):
                recent[ident]=now
            return 200
        if not isinstance(ident,str) or not 8<=len(ident)<=64 or not hardware:
            return 403
        if op == 'beat':
            if ident != state['active'] or expired():
                return 409
            state['rate']=rate
            last_beat=now
            return 200
        if (data.get('profile')!=3 or op not in ACTIONS or ident in recent or data.get('clear') is not True
                or abs(time.time()*1000-float(data.get('at',0)))>600
                or snapshot()['reason'] or not busy.acquire(False)):
            return 409
        recent[ident]=now
        cancel.clear()
        last_beat=now
        state.update(active=ident,rate=rate, phase='동작 중', step=0)
        log({'one':'1번 · 손목 음의 방향 왕복','two':'2번 · 손목 양의 방향 왕복',
             'minus':'수동 −','plus':'수동 ＋'}[op]+' 시작')
        threading.Thread(target=run,args=(op,),daemon=False).start()
        return 200


class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kw):
        super().__init__(*args,directory=str(ROOT/'dist'),**kw)

    def log_message(self,*args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; frame-ancestors 'none'")
        super().end_headers()

    def reply(self, code=200):
        body=json.dumps(snapshot(),allow_nan=False).encode()
        self.send_response(code)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get('Host')!=self.server.authority:
            return self.send_error(403)
        if self.path=='/api/notes':
            note=ROOT/'.local'/'talk.txt'
            text=note.read_bytes() if note.exists() else b''
            self.send_response(200)
            self.send_header('Content-Type','text/plain; charset=utf-8')
            self.end_headers()
            self.wfile.write(text)
            return
        if self.path=='/api/status':
            return self.reply()
        super().do_GET()

    def do_POST(self):
        if (self.path!='/api/control' or self.headers.get('Host')!=self.server.authority
                or self.headers.get('Origin')!='http://'+self.server.authority
                or self.headers.get('Content-Type')!='application/json'):
            return self.send_error(403)
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<512:
                raise ValueError
            payload=json.loads(self.rfile.read(size))
            if not isinstance(payload,dict):
                raise ValueError
            if payload.get('op')=='plan':
                result=ik.move(np.radians(payload['q']),payload['dir'],.001)
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(json.dumps(np.degrees(result).tolist()).encode())
                return
            code=control(payload)
        except (ValueError, TypeError, KeyError):
            return self.send_error(400)
        self.reply(code)


if __name__ == '__main__':
    args=argparse.ArgumentParser()
    args.add_argument('--hardware',action='store_true')
    args.add_argument('--port',type=int,default=8617)
    opts=args.parse_args()
    hardware=opts.hardware
    try:
        state['sdk']=version('dreamlabs')
    except PackageNotFoundError:
        state['sdk']=None
    http=ThreadingHTTPServer(('127.0.0.1',opts.port),Handler)
    http.authority=f'127.0.0.1:{opts.port}'
    if hardware:
        state['cal']=calibration.load()
        import fcntl
        old=ROOT/'.local'/'events.json'
        if old.exists():
            try: state['events']=json.loads(old.read_text())
            except ValueError: pass
        buslock=open(Path.home()/'Library'/'Caches'/'rebot-rs-console.lock','a')
        fcntl.flock(buslock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        probe()
    print('http://'+http.authority, flush=True)
    try:
        http.serve_forever()
    finally:
        cancel.set()
        http.server_close()
