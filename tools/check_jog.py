"""Offline seven-motor tests. No USB or hardware threads."""
from pathlib import Path
from types import SimpleNamespace
import sys
import time
import unittest
from unittest.mock import patch
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import arm
import jog
import server


class Motor:
    def __init__(self, raw):
        self.enabled = False
        self.commands = []
        self.age = 0.
        self.state = SimpleNamespace(pos=raw,vel=0.,torq=0.,fault_code=0,t_mos=30.,t_rotor=30.)

    def enable(self):
        self.enabled=True

    def disable(self):
        self.enabled=False

    def send_mit(self,q,v,kp,kd,tau):
        assert self.enabled
        self.commands.append(q)
        self.state.pos=q
        self.state.torq=tau

    def get_state_snapshot(self):
        return SimpleNamespace(state=self.state,feedback_age_s=self.age)

    def get_state(self):
        return self.state

    def robstride_get_param_f32(self,*_):
        return self.state.pos

    def robstride_get_fault_report(self):
        return 0,0


class TestSupport:
    def __init__(self):
        self.engaged = False
        self.wait = 0
    def ready(self):
        return True
    def engage(self):
        self.engaged = True
    def secured(self):
        self.wait -= 1
        return self.engaged and self.wait < 0


class TestJog(unittest.TestCase):
    def setUp(self):
        self.zeros=[-.06,-.01,-.002,.016,-.13,.004,-.002]
        self.axes=[Motor(z) for z in self.zeros]
        self.support=TestSupport()
        self.t=0.
        self.path=[]
        self.now=SimpleNamespace(monotonic=lambda:self.t,sleep=self.sleep)

    def sleep(self,dt):
        self.t+=dt

    def read(self,motors):
        return [dict(id=i+1,q=m.state.pos,v=0,mode=0,voltage=48.,amp=0.,fault=0,warning=0)
                for i,m in enumerate(motors)]

    def drive(self, program):
        def command():
            return next((op for end,op in program if self.t < end),''),1.
        def report(rows,point,info):
            self.path.append((self.t,point.copy(),rows[5]['q'],rows[6]['q']))
        with patch.object(jog,'time',self.now),patch.object(arm,'read',self.read),patch.object(jog,'gravity',lambda _:np.zeros(6)):
            jog.run(self.axes,{'zero':self.zeros},command,lambda:self.t>=program[-1][0],report,support=self.support)

    def test_press_hold_and_release_all_axes(self):
        program=[(4.4,'u'),(4.8,''),(5.4,'f'),(6.,'b'),(6.2,''),(6.8,'l'),(7.4,'r'),
                 (7.6,''),(8.1,'minus'),(8.6,'plus'),(9.1,'open'),(9.6,'close'),(10.1,'d'),(10.3,'')]
        with self.assertRaises(InterruptedError):
            self.drive(program)
        points=[next(row for row in reversed(self.path) if row[0]<=end) for end,_ in program]
        self.assertGreater(points[0][1][2],jog.LIFT)
        np.testing.assert_allclose(points[0][1],points[1][1],atol=.00005)
        self.assertGreater(points[2][1][0],points[1][1][0])
        self.assertLess(points[3][1][0],points[2][1][0])
        self.assertGreater(points[5][1][1],points[4][1][1])
        self.assertLess(points[6][1][1],points[5][1][1])
        self.assertLess(points[8][2],points[9][2])
        self.assertGreater(points[10][3],points[11][3])
        self.assertLess(points[12][1][2],points[11][1][2])
        for motor in self.axes:
            self.assertGreater(np.ptp(motor.commands),.001)
            self.assertFalse(motor.enabled)

    def test_error_disables_every_motor(self):
        for field,value in [('fault_code',1),('vel',.25),('t_mos',85.),('vel',float('nan'))]:
            with self.subTest(field=field,value=value):
                self.setUp()
                setattr(self.axes[5].state,field,value)
                with self.assertRaisesRegex(RuntimeError,'J6'):
                    self.drive([(4,'u')])
                self.assertFalse(any(m.enabled for m in self.axes))

    def test_no_actuation_without_support(self):
        self.support=None
        with self.assertRaisesRegex(RuntimeError,'독립 하중 지지'):
            self.drive([(4.,'u')])
        self.assertFalse(any(m.commands for m in self.axes))

    def test_release_holds_until_cancel_then_requests_support(self):
        with self.assertRaises(InterruptedError):
            self.drive([(4.,'u'),(4.5,'')])
        self.assertGreater(self.path[-1][1][2],jog.LIFT)
        self.assertFalse(any(m.enabled for m in self.axes))
        self.assertFalse(server.snapshot()['cartesian'])

        self.assertTrue(self.support.engaged)

    def test_fault_after_lift_holds_until_support_secured(self):
        original=self.sleep
        frozen=[]
        self.support.wait=6
        def inject(dt):
            original(dt)
            if self.t>4. and not frozen:
                self.axes[5].state.pos+=.04
                frozen.extend(m.state.pos for m in self.axes[:6])
            elif frozen:
                self.assertTrue(all(m.enabled for m in self.axes[:6]))
                np.testing.assert_allclose([m.state.pos for m in self.axes[:6]],frozen)
        self.now.sleep=inject
        with self.assertRaisesRegex(RuntimeError,'J6 추종 오차'):
            self.drive([(4.5,'u')])
        self.assertGreater(self.path[-1][1][2],jog.LIFT)
        self.assertFalse(any(m.enabled for m in self.axes))
        self.assertFalse(server.snapshot()['cartesian'])
        self.assertTrue(self.support.engaged)
        self.assertEqual(self.support.wait,-1)
        self.assertGreaterEqual(len(frozen),6)

    def test_distinct_limit_and_tracking_failure(self):
        zero=np.array(self.zeros[:6])
        for delta,cause in ((.04,'추종 오차.*목표.*실측.*차이'),(.08,'이동 한계'),(.30,'센서 각도 한계')):
            self.axes[5].state.pos=zero[5]+delta
            with self.assertRaisesRegex(RuntimeError,'J6 '+cause):
                jog.feedback(self.axes[:6],self.read(self.axes),zero,zero)

    def test_stale_feedback(self):
        self.axes[2].age=.09
        with self.assertRaisesRegex(RuntimeError,'J3'):
            self.drive([(4,'u')])
        self.assertFalse(any(m.enabled for m in self.axes))

    def test_no_unrequested_lift_or_invalid_zero(self):
        with self.assertRaises(InterruptedError):
            self.drive([(1,'f')])
        self.axes[5].state.pos+=.01
        with self.assertRaisesRegex(RuntimeError,'기준 자세'):
            self.drive([(1,'u')])
        self.assertFalse(any(m.commands for m in self.axes))

    def test_gripper_only(self):
        with patch.object(jog,'time',self.now),patch.object(arm,'read',self.read):
            for op in ['open','close']:
                start=self.t
                jog.grip_only(self.axes,{'zero':self.zeros},op,lambda:self.t-start>=.7,lambda *_:None,lambda:1.)
                self.assertFalse(self.axes[6].enabled)
        self.assertFalse(any(m.commands for m in self.axes[:6]))
        self.assertGreater(max(self.axes[6].commands),self.zeros[6]+.01)
        self.assertAlmostEqual(self.axes[6].state.pos,self.zeros[6],delta=.001)

    def test_inspection_prevents_motion_and_rezero(self):
        status=dict(server.state,calibrated=True,cal={'zero':self.zeros},rows=self.read(self.axes))
        with patch.multiple(server,hardware=True,state=status,last_read=server.clock(),SERVICE_LOCK=Path(__file__)),patch.object(arm,'bus') as bus:
            self.assertTrue(server.snapshot()['inspection'])
            self.assertFalse(server.snapshot()['calibrated'])
            for op in ('verify','calibrate','one','two','minus','plus','open','close'):
                self.assertEqual(server.control(dict(op=op,id='offline-lock',at=int(time.time()*1000),
                                                     profile=4,dir='u',clear=True,confirmed=True)),409)
            bus.assert_not_called()

    def test_no_live_lift_even_with_valid_calibration_and_model(self):
        rows=self.read(self.axes)
        status=dict(server.state,calibrated=True,cal={'zero':self.zeros},rows=rows)
        with patch.multiple(server,hardware=True,state=status,last_read=server.clock(),SERVICE_LOCK=Path(__file__).with_suffix('.absent')),patch.object(jog,'gravity',lambda _:np.zeros(6)),patch.object(arm,'bus') as bus:
            self.assertFalse(server.snapshot()['cartesian'])
            self.assertEqual(server.control(dict(op='jog',dir='u',id='locked-lift',clear=True,
                                                 at=int(time.time()*1000),profile=4)),423)
            bus.assert_not_called()

    def test_simulation_rate_is_isolated(self):
        for rate in (3.,6.,9.,12.):
            p=jog.offset(server.simulate(np.zeros(6),'u',rate))
            self.assertAlmostEqual(p[2],server.SIM_SPEED*.06*rate,delta=1e-6)
        for rate in (2.25,3.,12.,float('nan'),float('inf')):
            self.assertEqual(server.control(dict(op='one',rate=rate)),400)
            self.assertEqual(server.control(dict(op='beat',rate=rate)),400)
        for rate in (2.99,12.01,float('nan')):
            with self.assertRaises(ValueError):
                server.simulate(np.zeros(6),'u',rate)

    def test_late_input_and_timeout(self):
        ident='offline-test'
        state=dict(server.state,active=ident,calibrated=True,jogging=True)
        with patch.multiple(server,state=state,hardware=True,last_beat=server.clock(),direction='u',jog_seq=0):
            def beat(seq,op):
                return server.control(dict(id=ident,op='beat',at=int(time.time()*1000),dir=op,seq=seq))
            self.assertEqual(beat(2,''),200)
            self.assertEqual(beat(1,'u'),200)
            self.assertEqual(server.direction,'')
            self.assertEqual(beat(3,'fl'),409)
            server.last_beat-=1
            self.assertEqual(beat(4,'f'),409)
            self.assertEqual(server.direction,'')

    def test_level_extension_and_return(self):
        q=np.zeros(6)
        for _ in range(15):
            q=server.simulate(q,'u',3)
        start=q.copy()
        p0,R0,_=jog.ik.fk(start)
        peak=0.
        for i in range(22):
            q=server.simulate(q,'f',3)
            p,R,_=jog.ik.fk(q)
            np.testing.assert_allclose(p,p0+[(i+1)*.0144,0,0],atol=1e-6)
            np.testing.assert_allclose(R,R0,atol=1e-6)
            peak=max(peak,q[1])
        self.assertGreater(peak,np.pi/2)
        self.assertTrue(np.all(abs(q[1:4]-start[1:4])>.1))
        for _ in range(22):
            q=server.simulate(q,'b',3)
        np.testing.assert_allclose(q,start,atol=1e-5)
        for op in ('l','r'):
            q=server.simulate(q,op,12)
        np.testing.assert_allclose(q,start,atol=1e-5)

    def test_simulated_end_of_reach_allows_reverse(self):
        q=server.simulate(np.zeros(6),'u',12)
        for _ in range(12):
            next_q=server.simulate(q,'f',12)
            if np.array_equal(next_q,q):
                break
            q=next_q
        else:
            self.fail('model did not stop at reach')
        self.assertGreater(jog.offset(q)[0],.4)
        self.assertLess(jog.offset(server.simulate(q,'b',3))[0],jog.offset(q)[0])

    def test_work_envelope(self):
        for op in ('f','b','l','r','d','fr'):
            with self.assertRaises(ValueError):
                jog.advance(np.zeros(6),op,.02,1.)
        q=np.zeros(6)
        with self.assertRaises(ValueError):
            for _ in range(300):
                q=jog.advance(q,'u',.02,1.)
        self.assertLessEqual(jog.offset(q)[2],jog.EXTENT[2])


if __name__=='__main__':
    unittest.main()
