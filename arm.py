"""B601-RS local operator. No zero, mode, calibration or persistent writes."""
import math
import time
from contextlib import contextmanager

MODELS = ('rs-06',) * 3 + ('rs-00',) * 4
AMPLITUDE = math.radians(3)
PERIOD = 6.0
# Lower than the B601-RS driver defaults (50 / 4). Only unloaded roll.
WRIST_KP, WRIST_KD = 12.0, 1.2
MAX_SPEED = math.pi * AMPLITUDE / PERIOD
MAX_GAP = 0.15
REFERENCE_DEG = .45  # Station repeatability check, not a manufacturer limit.
CHANNEL = 'can0@1000000'


@contextmanager
def bus():
    from motorbridge import Controller
    ctrl = Controller(CHANNEL)
    motors = []
    try:
        for i, model in enumerate(MODELS, 1):
            motors.append(ctrl.add_robstride_motor(i, 0xFD, model))
        yield motors
    finally:
        for motor in motors:
            motor.close()
        try:
            ctrl.close_bus()
        finally:
            ctrl.close()


def read(motors):
    rows = []
    for i, motor in enumerate(motors, 1):
        if motor.robstride_ping_host_id(0xFD, 180)[0] != i:
            raise RuntimeError(f'모터 {i} 식별 실패')
        def number(key):
            value = motor.robstride_get_param_f32(key, 120)
            if not math.isfinite(value):
                raise RuntimeError('센서값 오류')
            return value
        q, v, amp, voltage = map(number, [0x7019, 0x701B, 0x701A, 0x701C])
        mode = motor.robstride_get_param_i8(0x7005, 120)
        fault, warning = motor.robstride_get_fault_report()
        rows.append(dict(id=i, q=q, v=v, amp=amp, voltage=voltage, mode=mode,
                         fault=fault, warning=warning))
    return rows


def guard(rows):
    if [r['id'] for r in rows] != list(range(1, 8)):
        return '모터 응답 확인 필요'
    for r in rows:
        if (not all(math.isfinite(r[k]) for k in ('q','v','amp','voltage'))
                or r['mode'] != 0 or r['fault'] or r['warning']
                or not 42 <= r['voltage'] <= 53 or abs(r['v']) > 0.18
                or abs(r['amp']) > 0.15 or abs(r['q']) > 0.26):
            return f"모터 {r['id']} 상태 또는 시작 자세 확인 필요"
    return ''


def reference_errors(rows, reference, *, jaw_travel=0.):
    if not reference or len(reference.get('zero', [])) != 7:
        return '저장된 기준이 없습니다'
    error = guard(rows)
    if error:
        return error
    differences = []
    for r, z in zip(rows, reference['zero']):
        delta = r['q'] - z
        if not math.isfinite(delta) or abs(z) >= .26:
            return '저장된 기준값 확인 필요'
        # After calibration an opened jaw must still be able to close.
        # The reference measurement itself always requires a closed jaw.
        if r['id']==7 and jaw_travel and -.002 <= delta <= jaw_travel+.002:
            continue
        if abs(delta) > math.radians(REFERENCE_DEG):
            differences.append(f"J{r['id']} {math.degrees(delta):+.3f}°")
    return '저장 기준 차이 · ' + ' / '.join(differences) if differences else ''


def wrist(motors, direction, interrupted, publish, manual=False, rate=lambda:1.0, *, reference):
    # Only the roll joint is ever enabled. Other links must be supported at rest.
    if direction not in (-1, 1):
        raise ValueError('지정되지 않은 방향')
    first = read(motors)
    time.sleep(0.12)
    rows = read(motors)
    reason = reference_errors(first, reference) or reference_errors(rows, reference)
    if reason or max(abs(a['q']-b['q']) for a, b in zip(first, rows)) > 0.012:
        raise RuntimeError(reason or '시작 자세가 움직이고 있습니다')
    if interrupted():
        raise InterruptedError
    m = motors[5]
    start = rows[5]['q']
    travel = 0.0
    elapsed = 0.0
    speed = 1.0
    previous = time.monotonic()
    try:
        m.enable()
        while True:
            now = time.monotonic()
            dt = now - previous
            speed += max(-dt,min(dt,rate()-speed))
            elapsed += dt*speed
            if interrupted():
                if manual:
                    break
                raise InterruptedError
            if now - previous > MAX_GAP:
                raise RuntimeError('제어 주기 지연')
            previous = now
            target = start + direction*AMPLITUDE*(1-math.cos(2*math.pi*min(elapsed/PERIOD,1)))/2
            if manual:
                target = start + direction*AMPLITUDE*min(1, elapsed/2)
            m.send_mit(target, 0.0, WRIST_KP, WRIST_KD, 0.0)
            time.sleep(0.012)
            feedback = m.get_state_snapshot()
            if feedback is None or feedback.feedback_age_s > 0.08:
                raise RuntimeError('손목 피드백 지연')
            # MotorBridge 0.6.1 does not propagate fault_code in snapshot.state.
            state = m.get_state()
            if state is None or any(m.robstride_get_fault_report()):
                raise RuntimeError('J6 피드백 또는 모터 경고 확인 필요')
            pos, vel = state.pos, state.vel
            if state.fault_code:
                raise RuntimeError(f'J6 모터 오류 {state.fault_code}')
            if not math.isfinite(pos+vel):
                raise RuntimeError('J6 유효하지 않은 피드백')
            if abs(state.torq) > 0.55 or not math.isfinite(state.torq):
                raise RuntimeError('J6 부하 확인 필요')
            if abs(pos-start)>0.075:
                raise RuntimeError(f'J6 이동 한계 초과 {math.degrees(pos-start):+.2f}°')
            if abs(vel)>0.24:
                raise RuntimeError(f'J6 속도 한계 초과 {math.degrees(vel):+.2f}°/s')
            if abs(target-pos)>0.036:
                raise RuntimeError(f'J6 추종 오차 · 목표 {math.degrees(target-start):+.2f}° / 실측 {math.degrees(pos-start):+.2f}°')
            travel = max(travel, direction*(pos-start))
            rows[5].update(q=pos,v=vel,target=target,base=start)
            publish(rows, min(1, elapsed/PERIOD))
            if elapsed >= (2.0 if manual else PERIOD+0.22):
                break
    finally:
        m.disable()
    time.sleep(0.15)
    after = read(motors)
    publish(after, 1)
    if manual:
        if elapsed > 1.0 and travel < math.radians(0.3):
            raise RuntimeError('J6 수동 이동 미확인 · 간섭 확인 필요')
        return f'수동 정지 · 손목 변화 {math.degrees(after[5]["q"]-start):+.1f}°'
    if (guard(after) or travel < AMPLITUDE*0.55 or abs(after[5]['q']-start) > 0.022
            or any(abs(x['q']-y['q'])>0.035 for x,y in zip(rows,after) if x['id'] != 6)):
        raise RuntimeError('왕복 변위 또는 복귀 자세 확인 필요')
    return f'손목 왕복 확인 · 최대 변위 {math.degrees(travel):.1f}° · 복귀 오차 {abs(math.degrees(after[5]["q"]-start)):.1f}°'
