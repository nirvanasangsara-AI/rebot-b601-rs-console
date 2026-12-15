"""Local hold-to-move control near the supported, unloaded B601-RS reference."""
import math
from pathlib import Path
from typing import Protocol
import time
import numpy as np

import arm
import kinematics as ik

CARTESIAN = frozenset(('u', 'd', 'f', 'b', 'l', 'r'))
GRIP = {'open': 1, 'close': -1}
ROLL = {'plus': 1, 'minus': -1}
DIRECTIONS = CARTESIAN.union(GRIP, ROLL)
JAW_LIMIT = math.radians(4)
# Short commissioning moves only, in the base frame. No serialised joint targets.
LIFT = .005
EXTENT = np.array([.003, .004, .012])
HOME = ik.fk(ik.HOME)[0]
# Seeed B601 RS gravity-compensated gains. Retain the local J6 limits.
KP = (50., 50., 50., 30., 50., arm.WRIST_KP)
KD = (3., 5., 5., 3., 4., arm.WRIST_KD)
LOAD = np.array([1.5, 3., 9., 3., 1., .55])
gravity = None


def initialize():
    global gravity
    from lerobot_robot_seeed_b601.gravity import load_dynamics_model, compute_generalized_gravity
    model = load_dynamics_model(str(Path(__file__).with_name('RS.urdf').resolve()))
    if [j.name for j in model.joints if j.jtype == 'revolute'] != [f'joint{i}' for i in range(1, 7)]:
        raise RuntimeError('RS 관절 순서 확인 필요')
    def compute(q):
        tau = compute_generalized_gravity(model, q)[:6]
        if not np.all(np.isfinite(tau)) or np.any(abs(tau) >= LOAD):
            raise RuntimeError('중력 보상값 확인 필요')
        return tau
    compute(ik.HOME)
    gravity = compute


def offset(q):
    return ik.fk(q)[0] - HOME


def advance(q, direction, dt, rate):
    if direction not in CARTESIAN or not 0 < dt <= arm.MAX_GAP or not 1 <= rate <= 1.5:
        raise ValueError('수동 입력 확인 필요')
    if direction not in ('u', 'd') and offset(q)[2] < LIFT:
        raise ValueError('먼저 위로 올리세요')
    # Limit both tool speed and per-axis speed, including near a singularity.
    step = (.0025 if direction in ('u','d') else .0015) * rate * min(dt, .025)
    target = ik.move(q, direction, step)
    p = offset(target)
    if (p[2] < -1e-6 or np.any(abs(p) > EXTENT) or np.any(abs(target) > .075)
            or np.max(abs(target-q)) > dt * arm.MAX_SPEED * rate):
        raise ValueError('시험 범위 끝 · 반대 방향으로 이동하세요')
    return target


def grip_step(q, direction, dt, rate):
    return min(JAW_LIMIT, max(0., q + GRIP[direction]*math.radians(1.5)*rate*min(.025,dt)))


class LoadSupport(Protocol):
    """Independent, fail-safe load retainer. No physical adapter on this rig."""
    def ready(self) -> bool: ...
    def engage(self) -> None: ...
    def secured(self) -> bool: ...


class WristTrackingError(RuntimeError):
    """All six samples are valid. Stop tracking and transfer the load."""
    def __init__(self, message, measured):
        super().__init__(message)
        self.measured = measured


def feedback(motors, rows, target, zero):
    for i, motor in enumerate(motors):
        snap = motor.get_state_snapshot()
        # MotorBridge 0.6.1 snapshot omits fault_code. Read the full state as well.
        st = motor.get_state()
        fault, warning = motor.robstride_get_fault_report()
        if snap is None or st is None or not 0 <= snap.feedback_age_s <= .08:
            raise RuntimeError(f'J{i+1} 피드백 지연')
        if (not all(math.isfinite(v) for v in (st.pos, st.vel, st.torq, st.t_mos, st.t_rotor))
                or fault or warning or st.fault_code or max(st.t_mos, st.t_rotor) >= 80):
            raise RuntimeError(f'J{i+1} 상태 또는 온도 확인 필요')
        if abs(st.torq) > LOAD[i]:
            raise RuntimeError(f'J{i+1} 부하 확인 필요')
        if abs(st.vel) > .24:
            raise RuntimeError(f'J{i+1} 속도 한계 초과')
        if abs(st.pos) > .26:
            raise RuntimeError(f'J{i+1} 센서 각도 한계 · 실측 {math.degrees(st.pos):+.2f}°')
        if abs(st.pos-zero[i]) > .075:
            raise RuntimeError(f'J{i+1} 이동 한계 · 기준 대비 {math.degrees(st.pos-zero[i]):+.2f}°')
        rows[i].update(q=st.pos, v=st.vel, torque=st.torq, target=float(target[i]))
        if abs(st.pos-target[i]) > .036:
            message = (f'J{i+1} 추종 오차 · 목표 {math.degrees(target[i]-zero[i]):+.2f}°'
                       f' / 실측 {math.degrees(st.pos-zero[i]):+.2f}°'
                       f' / 차이 {math.degrees(target[i]-st.pos):+.2f}°')
            if i == 5 and len(motors)==6:
                raise WristTrackingError(message, np.array([r['q'] for r in rows[:6]]) - zero)
            raise RuntimeError(message)
    return np.array([r['q'] for r in rows[:6]]) - zero


class Jaw:
    def __init__(self, motor, zero):
        self.motor = motor
        self.zero = zero
        self.enabled = False
        self.finished = False

    def release(self):
        if self.enabled:
            self.motor.disable()
            self.enabled = False

    def apply(self, direction, dt, rate, cancelled):
        if direction not in GRIP:
            self.release()
            self.finished = False
            return
        if self.finished:
            self.release()
            return
        if not self.enabled:
            self.target = self.motor.robstride_get_param_f32(0x7019, 50) - self.zero
            if not math.isfinite(self.target) or not -.002 <= self.target <= JAW_LIMIT+.002:
                raise RuntimeError('집게 시작 위치 확인 필요')
            if cancelled():
                raise InterruptedError
            self.enabled = True
            self.motor.enable()
        self.target = grip_step(self.target, direction, dt, rate)
        if abs(self.zero+self.target) > .26:
            raise RuntimeError('집게 범위 초과')
        if cancelled():
            raise InterruptedError
        self.motor.send_mit(self.zero+self.target, 0., 12., .05, 0.)
        self.finished = self.target == (JAW_LIMIT if direction=='open' else 0.)

    def check(self, row):
        if not self.enabled:
            return
        snap = self.motor.get_state_snapshot()
        st = self.motor.get_state()
        if snap is None or st is None or not 0 <= snap.feedback_age_s <= .08:
            raise RuntimeError('집게 피드백 지연')
        if (st.fault_code or any(self.motor.robstride_get_fault_report())
                or not all(math.isfinite(v) for v in (st.pos, st.vel, st.torq, st.t_mos, st.t_rotor))
                or max(st.t_mos,st.t_rotor) >= 80 or abs(st.pos) > .26
                or abs(st.vel) > .24 or abs(st.torq) > .3
                or not -.004 <= st.pos-self.zero <= .075
                or abs(st.pos-self.zero-self.target) > .018):
            raise RuntimeError('집게 부하 또는 추종 오차 · 빈 집게 확인 필요')
        row.update(q=st.pos, v=st.vel, torque=st.torq, target=float(self.zero+self.target))


def grip_only(motors, calibration, direction, cancelled, publish, rate):
    rows = arm.read(motors)
    reason = arm.reference_errors(rows, calibration, jaw_travel=JAW_LIMIT)
    if reason or not calibration:
        raise RuntimeError(reason or '집게 영점 확인 필요')
    jaw = Jaw(motors[6], calibration['zero'][6])
    last = start = time.monotonic()
    try:
        while not cancelled() and time.monotonic()-start < 3:
            now = time.monotonic()
            if now-last > arm.MAX_GAP:
                raise RuntimeError('제어 주기 지연')
            jaw.apply(direction, now-last, rate(), cancelled)
            last = now
            time.sleep(.012)
            jaw.check(rows[6])
            publish(rows, 0)
            if jaw.finished:
                break
    finally:
        jaw.release()
    return '집게 정지 · 빈 집게 저속 시험'


def check_position(measured):
    xyz = offset(measured)
    if np.any(abs(xyz) > EXTENT + .004) or xyz[2] < -.004:
        raise RuntimeError('그리퍼 실측 위치 범위 초과')
    return xyz


def transfer_load(axes, rows, zero, measured, support, cancelled, report):
    """A latched stop, never a retry. Only valid feedback permits powered hold."""
    check_position(measured)
    target = zero + measured
    support.engage()
    last = time.monotonic()
    while not support.secured():
        now = time.monotonic()
        if cancelled() or now-last > arm.MAX_GAP:
            raise RuntimeError('지지 전환 중 긴급 정지')
        last = now
        tau = gravity(measured)
        for i, motor in enumerate(axes):
            if cancelled():
                raise InterruptedError
            motor.send_mit(float(target[i]), 0., KP[i], KD[i], float(tau[i]))
        time.sleep(.012)
        measured = feedback(axes, rows, target, zero)
        report(rows, check_position(measured), '손목 추종 정지 · 하중 지지 확인 중')


def run(motors, calibration, command, cancelled, report, *, support: LoadSupport | None = None):
    """Keep a measured pose between presses only while this operator is connected."""
    if support is None or not support.ready():
        raise RuntimeError('독립 하중 지지 장치 확인 필요')
    if gravity is None or not calibration:
        raise RuntimeError('실물 좌표 제어 준비 필요')
    first = arm.read(motors)
    time.sleep(.12)
    rows = arm.read(motors)
    reason = arm.guard(first) or arm.guard(rows)
    if reason or max(abs(a['q']-b['q']) for a,b in zip(first,rows)) > .012:
        raise RuntimeError(reason or '시작 자세가 움직이고 있습니다')
    zeros = np.array(calibration['zero'])
    delta = np.array([r['q'] for r in rows]) - zeros
    if (zeros.shape != (7,) or not np.all(np.isfinite(delta))
            or np.max(abs(delta)) > math.radians(arm.REFERENCE_DEG)):
        raise RuntimeError('접힌 기준 자세 재확인 필요')
    zero = zeros[:6]
    measured = delta[:6]
    goal = measured.copy()
    axes = motors[:6]
    armed = []
    transferred = False
    jaw = Jaw(motors[6], zeros[6])
    if cancelled() or command()[0] != 'u':
        raise InterruptedError
    try:
        for motor in axes:
            if cancelled() or command()[0] != 'u':
                raise InterruptedError
            armed.append(motor)
            motor.enable()
        start = last = time.monotonic()
        previous = None
        speed = 1.
        while True:
            now = time.monotonic()
            dt = now-last
            if cancelled():
                raise InterruptedError
            if dt > arm.MAX_GAP:
                raise RuntimeError('제어 주기 지연')
            if not support.ready():
                raise RuntimeError('하중 지지 장치 준비 신호 상실')
            last = now
            direction, rate = command()
            speed += max(-dt, min(dt, rate-speed))
            ramp = min(1., (now-start)/1.0)
            if ramp < 1 and direction != 'u':
                raise InterruptedError
            info = '무부하 자세 확인 중' if ramp < 1 else '위치 유지 · 정지 시 모터 해제'
            if previous and direction != previous:
                goal = measured.copy()
            if direction in ROLL and ramp >= 1:
                goal[5] = np.clip(goal[5]+ROLL[direction]*math.radians(1.5)*min(dt,.025)*speed,
                                  -arm.AMPLITUDE, arm.AMPLITUDE)
                info = '손목 수동 조작'
            if direction in GRIP and ramp >= 1:
                info = '빈 집게 수동 조작'
            if direction in CARTESIAN and ramp >= 1 and dt > 0:
                try:
                    if direction not in ('u','d') and offset(measured)[2] < LIFT:
                        raise ValueError('먼저 위로 올리세요')
                    # Correct sub-resolution encoder noise at the folded lower stops.
                    base = goal.copy()
                    base[1:3] = np.maximum(base[1:3], 0.)
                    next_goal = advance(base, direction, dt, speed)
                    # Approach the lower stop at the same bounded rate if the
                    # measured angle is a fraction below the model's zero.
                    goal += np.clip(next_goal-goal, -arm.MAX_SPEED*dt*speed, arm.MAX_SPEED*dt*speed)
                    info = '수동 이동 중 · 손을 떼면 위치 유지'
                except ValueError as exc:
                    info = str(exc)
            previous = direction
            target = zero + goal
            if not np.all(np.isfinite(target)) or np.any(abs(target) > .26):
                raise RuntimeError('관절 시작 범위 초과')
            tau = gravity(measured)*ramp
            for i, motor in enumerate(axes):
                if cancelled():
                    raise InterruptedError
                motor.send_mit(float(target[i]), 0., KP[i], KD[i], float(tau[i]))
            if cancelled():
                raise InterruptedError
            jaw.apply(direction if ramp >= 1 else '', dt, speed, cancelled)
            time.sleep(.012)
            if not jaw.enabled:
                rows[6].pop('target',None)
            jaw.check(rows[6])
            try:
                measured = feedback(axes, rows, target, zero)
            except WristTrackingError as error:
                if ramp < 1 or cancelled():
                    raise
                jaw.release()
                transfer_load(axes, rows, zero, error.measured, support, cancelled, report)
                transferred = True
                raise
            report(rows, check_position(measured), info)
    finally:
        # On hard faults or loss of power/communications the independent
        # retainer must catch the load without relying on more servo commands.
        failed = []
        if armed and not transferred:
            try:
                support.engage()
                transferred = support.secured()
            except Exception:
                transferred = False
        try:
            jaw.release()
        except Exception:
            failed.append('7')
        for i, motor in reversed(list(enumerate(armed))):
            try:
                motor.disable()
            except Exception:
                failed.append(str(i+1))
        if failed:
            raise RuntimeError('모터 해제 확인 필요 · J' + ', J'.join(failed))
        if armed and not transferred:
            raise RuntimeError('비상 정지 · 독립 하중 지지 미확인')
