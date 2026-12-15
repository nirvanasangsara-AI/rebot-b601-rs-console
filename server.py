"""Loopback-only dashboard. Physical actuation requires --hardware and a live operator."""
import argparse
import copy
import json
import kinematics as ik
import time
import threading
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version, PackageNotFoundError
import arm
import calibration
import jog
import numpy as np

ROOT = Path(__file__).resolve().parent
SERVICE_LOCK = ROOT / '.local' / 'service-lock'
LOCK_REASON = '실물 점검 잠금 · 손목 정지 이력 및 기준 자세 확인'
clock = time.monotonic
lock = threading.RLock()
busy = threading.Lock()
cancel = threading.Event()
state = dict(profile=4,jogging=False,xyz=None,calibrated=False,cal=None,rate=1.0,rows=[], phase='대기', message='장치 확인 전', step=0, active='', events=[])
last_read = last_beat = 0
jog_seq, direction = 0, ''
hardware = False
monitor_only = False
recent = {}
ACTIONS = {'one':-1, 'two':1, 'minus':-1, 'plus':1}


def inspection_required():
    return monitor_only or SERVICE_LOCK.exists()


def setup_station(inspect):
    global monitor_only
    state['cal'] = calibration.load()
    # Machine-local lock files and zero offsets do not travel with a clone.
    monitor_only = inspect or not state['cal']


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
    compare = op == 'compare'
    if not hardware or (inspection_required() and not compare):
        return 409
    # A read-only comparison may overlap the last in-flight telemetry poll.
    if not busy.acquire(timeout=1.0 if compare else 0):
        return 409
    try:
        with lock:
            cancel.clear()
            state.update(calibrated=False,phase='보정 중')
        prev=calibration.load() if op in ('verify','compare') else None
        if op in ('verify','compare') and not prev:
            raise RuntimeError('저장된 기준이 없습니다')
        with arm.bus() as motors:
            doc=calibration.measure(motors,cancel.is_set,prev)
            rows=arm.read(motors)
            error=arm.reference_errors(rows,doc)
            if error:
                raise RuntimeError(error)
        with lock:
            if cancel.is_set():
                raise InterruptedError
            if compare or inspection_required():
                state.update(cal=doc,calibrated=False,phase='점검')
                publish(rows,0)
                log(f"저장 기준 일치 · 최대 차이 {doc['error']:.3f}° · 운전 잠금 유지")
                return 200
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


SIM_SPEED = .080  # metres per second of simulated time


def simulate(q, direction, rate, seconds=.06):
    # Virtual tool translation only. Never pass these targets to the hardware.
    q=np.asarray(q,dtype=float)
    if (direction not in jog.CARTESIAN or not 3 <= rate <= 12 or not 0 < seconds <= .1
            or q.shape!=(6,) or not np.all(np.isfinite(q)) or np.any(q<ik.LOW) or np.any(q>ik.HIGH)):
        raise ValueError('모의 위치 또는 속도 오류')
    remaining=SIM_SPEED*seconds*rate
    while remaining>1e-7:
        step=min(.002,remaining)
        while step>=.00001:
            try:
                candidate=ik.move(q,direction,step,tolerance=1e-10)
                if np.max(abs(candidate-q)) <= np.radians(3):
                    q=candidate
                    remaining-=step
                    break
            except ValueError:
                pass
            step*=.5
        else:
            break
    return q


def jog_status(rows, xyz, message):
    with lock:
        publish(rows, 0)
        state.update(xyz=np.round(xyz*1000, 2).tolist(), message=message)


def jog_input():
    with lock:
        return direction, state['rate']


def run(name):
    try:
        if inspection_required() or (name=='jog' and not snapshot()['cartesian']):
            raise InterruptedError
        with arm.bus() as motors:
            if name == 'jog':
                jog.run(motors, state['cal'], jog_input, expired, jog_status)
                raise InterruptedError
            if name in jog.GRIP:
                result = jog.grip_only(motors, state['cal'], name, expired, publish, lambda:state['rate'])
            else:
                result = arm.wrist(motors, ACTIONS[name], expired, publish, name in ('minus','plus'),lambda:state['rate'],reference=state['cal'])
        with lock:
            state['phase'] = '대기'
            log(result)
    except InterruptedError:
        with lock:
            state.update(phase='정지', rows=[], calibrated=False)
            log('조작 중단 · 모터 상태를 다시 확인하세요')
    except Exception as ex:
        with lock:
            state.update(phase='점검', rows=[],calibrated=False)
            detail = str(ex) if type(ex) is RuntimeError else '통신 또는 구동 오류'
            log(detail + ' · 실물 정지 상태 확인 필요')
    finally:
        with lock:
            state.update(active='', step=0, jogging=False, xyz=None)
            busy.release()


def probe():
    if not hardware or not busy.acquire(False):
        return
    try:
        with arm.bus() as motors:
            rows = arm.read(motors)
        with lock:
            publish(rows, 0)
            if state['calibrated'] and arm.reference_errors(rows,state['cal'],jaw_travel=jog.JAW_LIMIT if state['calibrated'] and not inspection_required() else 0.):
                state.update(calibrated=False, phase='점검')
            if inspection_required() and not state['events']:
                state.update(phase='점검', message='모터 7개 응답 · 실측 전용')
            elif state['phase'] in ('대기','연결 대기') and not state['events']:
                state.update(phase='대기', message='모터 7개 응답')
    except Exception:
        with lock:
            if inspection_required():
                state.update(rows=[], calibrated=False, phase='점검')
                if not state['events']:
                    state['message']='모터 응답 없음 · USB-CAN과 전원 확인'
            else:
                state.update(rows=[], calibrated=False, phase='연결 대기', message='USB-C 연결과 로봇 전원을 확인하세요')
    finally:
        busy.release()


def snapshot():
    with lock:
        rows = state['rows'] if clock()-last_read < 6 else []
        if rows and state['cal']:
            rows=[dict(r,angle=r['q']-z) for r,z in zip(rows,state['cal']['zero'])]
        reason = arm.guard(rows)
        if not state['active'] and state['cal'] and not reason:
            reason = arm.reference_errors(rows,state['cal'],jaw_travel=jog.JAW_LIMIT if state['calibrated'] and not inspection_required() else 0.)
        locked = hardware and inspection_required()
        if locked:
            reason = '실물 점검 잠금 · '+reason if reason else ('실측 전용 · 구동 잠금' if monitor_only else LOCK_REASON)
        elif not state['calibrated'] or not state['cal']:
            reason = reason or ('정지 원인과 저장 기준 확인 필요' if state['cal'] else '영점 보정 필요')
        # No release-qualified physical lift backend. Offline tests still
        # exercise the controller, including the effects of losing support.
        return {**state, 'rows':rows, 'hardware':hardware, 'cartesian':False,
                'inspection':locked, 'calibrated':state['calibrated'] and not locked and (bool(state['active']) or not reason),
                'referenceDeg':arm.REFERENCE_DEG,
                'reason':reason,
                'fresh':round(clock()-last_read,2) if rows else None}


def control(data):
    global last_beat, jog_seq, direction
    op, ident = data.get('op'), data.get('id')
    if op == 'probe':
        probe()
        return 200
    if op == 'compare' and hardware and inspection_required():
        return calibrate(op)
    if op in ('calibrate','verify') and data.get('confirmed') is True:
        return calibrate(op)
    rate=data.get('rate',1)
    if type(rate) not in (int,float) or not 1<=rate<=1.5:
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
        stamp=data.get('at')
        fresh=type(stamp) is int and abs(time.time()*1000-stamp)<250
        requested=data.get('dir')
        if op == 'beat':
            if ident != state['active'] or not fresh or expired():
                return 409
            if state['jogging']:
                seq=data.get('seq')
                if (type(seq) is not int or not isinstance(requested,str)
                        or (requested and requested not in jog.DIRECTIONS)):
                    return 409
                if seq <= jog_seq:
                    return 200  # never reapply a delayed press after release
                if direction and requested and requested != direction:
                    return 409
                jog_seq, direction = seq, requested
            state['rate']=rate
            last_beat=now
            return 200
        is_jog = op == 'jog'
        if is_jog and not snapshot()['cartesian']:
            return 423
        if (data.get('profile') != 4 or not isinstance(op,str) or (not is_jog and op not in ACTIONS and op not in jog.GRIP)
                or ident in recent or not fresh or data.get('clear') is not True
                or (is_jog and (requested != 'u' or jog.gravity is None))
                or snapshot()['reason'] or not busy.acquire(False)):
            return 409
        recent[ident]=now
        cancel.clear()
        last_beat=now
        jog_seq, direction = 0, 'u' if is_jog else ''
        state.update(active=ident,rate=rate,phase='동작 중', step=0, jogging=is_jog)
        log({'one':'1번 · 손목 음의 방향 왕복','two':'2번 · 손목 양의 방향 왕복',
             'minus':'수동 −','plus':'수동 ＋','jog':'그리퍼 좌표 수동 운전','open':'집게 열기','close':'집게 닫기'}[op]+' 시작')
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
                q=np.radians(payload['q'])
                direction=payload['dir']
                if q.shape!=(6,) or not np.all(np.isfinite(q)) or direction not in jog.CARTESIAN:
                    raise ValueError
                rate=float(payload.get('rate',3))
                seconds=float(payload.get('seconds',.06))
                start=q
                q=simulate(start,direction,rate,seconds)
                result=dict(q=np.degrees(q).tolist(),xyz=np.round(jog.offset(q)*1000,2).tolist(),
                            limit=np.array_equal(q,start))
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(json.dumps(result).encode())
                return
            code=control(payload)
        except (ValueError, TypeError, KeyError):
            return self.send_error(400)
        self.reply(code)


if __name__ == '__main__':
    args=argparse.ArgumentParser()
    modes=args.add_mutually_exclusive_group()
    modes.add_argument('--hardware',action='store_true')
    modes.add_argument('--inspect',action='store_true',help='실측 전용 · 구동 및 영점 쓰기 금지')
    args.add_argument('--port',type=int,default=8617)
    opts=args.parse_args()
    hardware=opts.hardware or opts.inspect
    try:
        state['sdk']=version('dreamlabs')
    except PackageNotFoundError:
        state['sdk']=None
    http=ThreadingHTTPServer(('127.0.0.1',opts.port),Handler)
    http.authority=f'127.0.0.1:{opts.port}'
    if hardware:
        setup_station(opts.inspect)
        # Do not load the experimental lift controller on a physical bus.
        # Its fault exit releases the load. Offline dynamics tests only.
        if inspection_required():
            state['phase']='점검'
            print('실측 전용 · 구동 잠금' if monitor_only else LOCK_REASON,flush=True)
        import fcntl
        old=ROOT/'.local'/'events.json'
        if old.exists():
            try: state['events']=json.loads(old.read_text())
            except ValueError: pass
            if state['events']:
                state['message']=state['events'][0][1]
        buslock=open(Path.home()/'Library'/'Caches'/'rebot-rs-console.lock','a')
        fcntl.flock(buslock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        probe()
    print('http://'+http.authority, flush=True)
    try:
        http.serve_forever()
    finally:
        cancel.set()
        http.server_close()
