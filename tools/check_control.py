"""Bench checks. No USB, browser, or physical controller is opened."""
import math
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import arm
import calibration
import jog
from contextlib import nullcontext
import kinematics as ik
import server


class Bench(unittest.TestCase):
    def setUp(self):
        self.t=0.
        self.traces=[]
        self.enabled=False
        self.blocked=False

    def sleep(self,dt):
        self.t+=dt

    def enable(self):
        self.enabled=True

    def disable(self):
        self.enabled=False

    def send_mit(self,q,*args):
        self.assertTrue(self.enabled)
        self.traces.append((self.t,q))

    def get_state_snapshot(self):
        pos=0 if self.blocked else self.traces[-1][1]
        return SimpleNamespace(feedback_age_s=0,state=SimpleNamespace(pos=pos,vel=0,torq=0,fault_code=0))

    def get_state(self):
        return self.get_state_snapshot().state

    def robstride_get_fault_report(self):
        return 0,0

    def test_wrist_fault_in_full_state(self):
        with patch.object(self,'get_state',return_value=SimpleNamespace(pos=0,vel=0,fault_code=1)):
            with self.assertRaisesRegex(RuntimeError,'모터 오류'):
                self.execute()
        self.assertFalse(self.enabled)

    def execute(self, stop=lambda:False, manual=False):
        samples=[dict(id=i,q=0,v=0,amp=0,voltage=48,mode=0,fault=0,warning=0) for i in range(1,8)]
        with patch.object(arm,'time',SimpleNamespace(monotonic=lambda:self.t,sleep=self.sleep)),patch.object(arm,'read',return_value=samples):
            return arm.wrist([None]*5+[self,None],1,stop,lambda *_:None,manual,lambda:1.5 if 1<self.t<3 else 1.,reference={"zero":[0.]*7})

    def test_speed_change_does_not_jump(self):
        self.execute()
        points=np.array(self.traces)
        speed=np.diff(points[:,1])/np.diff(points[:,0])
        self.assertLessEqual(np.max(abs(speed)),math.radians(2.36))
        self.assertGreater(np.max(abs(speed)),math.radians(1.6))
        self.assertAlmostEqual(points[-1,1],0,places=4)
        self.assertFalse(self.enabled)

    def test_blocked_joint(self):
        self.blocked=True
        with self.assertRaisesRegex(RuntimeError,'추종 오차'):
            self.execute()
        self.assertFalse(self.enabled)

    def test_release(self):
        self.execute(lambda:self.t>=.54,True)
        self.assertFalse(self.enabled)
        self.assertLess(self.traces[-1][0],.54)

    def test_no_live_start_without_calibration(self):
        ok=[dict(id=i,q=0,v=0,amp=0,voltage=48,mode=0,fault=0,warning=0) for i in range(1,8)]
        self.assertEqual(arm.guard(ok),'')
        with patch.object(server,'hardware',True),patch.object(server,'last_read',server.clock()),patch.object(server,'state',{**server.state,'rows':ok, 'calibrated':False}),patch.object(server,'run') as run:
            self.assertEqual(server.control(dict(op='one',id='bench-only-1',at=int(server.time.time()*1000),profile=4,clear=True)),409)
            run.assert_not_called()

    def stationary(self, delta=0):
        return [dict(id=i,q=delta if i==5 else 0,v=0,amp=0,voltage=48,mode=0,fault=0,warning=0)
                for i in range(1,8)]

    def test_fresh_reference_check_before_enable(self):
        reference=dict(zero=[0.]*7)
        with patch.object(arm,'read',return_value=self.stationary(.08)),patch.object(arm,'time',self):
            with self.assertRaisesRegex(RuntimeError,'J5'):
                arm.wrist([self]*7,1,lambda:False,None,reference=reference)
            with self.assertRaisesRegex(RuntimeError,'J5'):
                jog.grip_only([self]*7,reference,'open',lambda:False,None,lambda:1.)
        self.assertFalse(self.enabled)
        self.assertFalse(self.traces)

    def test_jaw_travel_not_applied_to_reference_check(self):
        rows=self.stationary()
        ref=dict(zero=[0.]*7)
        rows[6]['q']=jog.JAW_LIMIT
        self.assertIn('J7',arm.reference_errors(rows,ref))
        self.assertEqual('',arm.reference_errors(rows,ref,jaw_travel=jog.JAW_LIMIT))
        rows[6]['q']+=.01
        self.assertIn('J7',arm.reference_errors(rows,ref,jaw_travel=jog.JAW_LIMIT))

    def test_first_sample_cannot_hide_behind_last_four(self):
        values=[self.stationary(math.radians(d)) for d in [.50]+[.3]*15]
        with patch.object(arm,'read',side_effect=values),patch.object(calibration,'time',self):
            with self.assertRaisesRegex(RuntimeError,'J5'):
                calibration.measure([],lambda:False,dict(zero=[0.]*7,stamp='test'))

    def test_station_handoff_never_enables_or_writes(self):
        for inspect,ref in [(False,None),(True,None),(True,dict(zero=[0.]*7))]:
            status=dict(server.state,cal=None,calibrated=False,rows=[],events=[])
            with patch.multiple(server,hardware=True,monitor_only=False,state=status,
                                SERVICE_LOCK=Path(__file__).with_suffix('.absent')), \
                    patch.object(calibration,'load',return_value=ref), \
                    patch.object(arm,'bus',side_effect=lambda:nullcontext([])) as bus, \
                    patch.object(arm,'read',return_value=self.stationary()), \
                    patch.object(server.threading,'Thread') as worker:
                server.setup_station(inspect)
                server.probe()
                result=server.snapshot()
                self.assertTrue(result['inspection'])
                self.assertFalse(result['calibrated'])
                self.assertEqual(len(result['rows']),7)
                self.assertEqual('angle' in result['rows'][0],bool(ref))
                for op in ('calibrate','verify','jog','one','two','minus','plus','open','close'):
                    request=dict(op=op,confirmed=True,clear=True,profile=4,id='test-0000',
                                 dir='u',at=int(server.time.time()*1000))
                    self.assertIn(server.control(request),(409,423))
                worker.assert_not_called()
                bus.assert_called_once()

    def test_compare_under_inspection_never_saves_or_arms(self):
        ref=dict(zero=[0.]*7,stamp='test')
        for degrees,code in ((0.,200),(4.55,422)):
            status=dict(server.state,cal=ref,calibrated=False,rows=[],events=[])
            with patch.multiple(server,hardware=True,state=status,SERVICE_LOCK=Path(__file__)), \
                    patch.object(arm,'read',return_value=self.stationary(math.radians(degrees))), \
                    patch.object(arm,'bus',return_value=nullcontext([])),patch.object(server,'log'), \
                    patch.object(calibration,'load',return_value=ref),patch.object(calibration,'time',self), \
                    patch.object(calibration,'FILE') as file:
                self.assertEqual(server.control({'op':'compare'}),code)
                self.assertFalse(server.snapshot()['calibrated'])
                self.assertTrue(server.snapshot()['inspection'])
                self.assertFalse(file.mock_calls)

    def test_stale_verified_state_latches_closed_on_drift(self):
        status=dict(server.state,cal={'zero':[0.]*7},calibrated=True,rows=[],events=[])
        with patch.multiple(server,hardware=True,state=status,SERVICE_LOCK=Path(__file__).with_suffix('.absent')), \
                patch.object(arm,'bus',side_effect=lambda:nullcontext([])), \
                patch.object(arm,'read',side_effect=[self.stationary(.08),self.stationary()]):
            server.probe()
            self.assertIn('J5',server.snapshot()['reason'])
            server.probe()
            self.assertFalse(server.snapshot()['calibrated'])

    def test_cartesian_directions(self):
        q=ik.move(ik.HOME,'u',.015)
        for op,axis in ik.DIR.items():
            p,R,_=ik.fk(q)
            p2,R2,_=ik.fk(ik.move(q,op,.001))
            np.testing.assert_allclose(p2-p,np.array(axis)*.001/np.linalg.norm(axis),atol=.000002)
            np.testing.assert_allclose(R2,R,atol=.000002)
        with self.assertRaises(ValueError):
            ik.move(ik.HOME,'d',.001)


if __name__=='__main__':
    unittest.main()
