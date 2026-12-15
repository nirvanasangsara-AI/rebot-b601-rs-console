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
            return arm.wrist([None]*5+[self,None],1,stop,lambda *_:None,manual,lambda:1.5 if 1<self.t<3 else 1.)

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
