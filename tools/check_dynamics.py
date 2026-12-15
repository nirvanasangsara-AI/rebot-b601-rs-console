"""Offline failure reconstruction, not an estimate of hardware drop distance."""
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import xml.etree.ElementTree as ET

import mujoco as mj
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import jog
import kinematics as ik


def bare_arm():
    # Isolate the inertial effect of torque loss. No contact, friction, cabling,
    # rotor inertia, brakes or support stand are modelled. Closed empty jaws.
    root = ET.parse(ROOT / 'RS.urdf').getroot()
    for link in root.findall('link'):
        for child in list(link):
            if child.tag in ('visual', 'collision'):
                link.remove(child)
    for joint in root.findall('joint'):
        if joint.get('type') == 'prismatic':
            joint.set('type', 'fixed')
    return mj.MjModel.from_xml_string(ET.tostring(root, encoding='unicode'))


class Dynamics(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = bare_arm()
        if cls.model.nq != 6:
            raise ValueError('Unexpected URDF')
        jog.initialize()

    def lifted(self):
        data = mj.MjData(self.model)
        data.qpos[:] = ik.move(ik.HOME, 'u', .01)
        mj.mj_forward(self.model, data)
        return data

    def test_gravity_matches_independent_solver(self):
        for direction in ('u','d','l','r','f','b'):
            with self.subTest(direction=direction):
                data = self.lifted()
                data.qpos[:] = ik.move(data.qpos, direction, .001)
                mj.mj_forward(self.model, data)
                np.testing.assert_allclose(jog.gravity(data.qpos), data.qfrc_bias, atol=1e-5)
                self.assertTrue(np.all(np.abs(data.qfrc_bias) < jog.LOAD))

    def test_wrist_error_keeps_lift_during_support_transfer(self):
        # Represent the continuous motor damping in MuJoCo's implicit solve.
        # Sampling -Kd*v explicitly at 2 ms destabilises the low-inertia wrist.
        model=bare_arm()
        model.dof_damping[:]=jog.KD
        data=mj.MjData(model)
        data.qpos[:]=self.lifted().qpos
        mj.mj_forward(model,data)
        initial=data.qpos.copy()
        target=initial.copy()
        target[5]+=.04
        rows=[{} for _ in initial]
        class Axis:
            def __init__(self,i):
                self.i=i
                self.force=0.
            def get_state_snapshot(self):
                return SimpleNamespace(feedback_age_s=0.)
            def robstride_get_fault_report(self):
                return 0,0
            def get_state(self):
                return SimpleNamespace(pos=data.qpos[self.i],vel=data.qvel[self.i],torq=self.force,
                                       fault_code=0,t_mos=30.,t_rotor=30.)
            def send_mit(self,q,v,kp,kd,tau):
                self.q,self.v,self.kp,self.kd,self.force=q,v,kp,kd,tau
        axes=[Axis(i) for i in range(6)]
        zero=np.zeros(6)
        with self.assertRaises(jog.WristTrackingError) as failure:
            jog.feedback(axes,rows,target,zero)
        samples=[]
        def step(seconds):
            for _ in range(round(seconds/model.opt.timestep)):
                for m in axes:
                    i=m.i
                    self.assertEqual(m.kd,model.dof_damping[i])
                    data.qfrc_applied[i]=m.force+m.kp*(m.q-data.qpos[i])+m.kd*m.v
                mj.mj_step(model,data)
                samples.append(jog.offset(data.qpos)[2])
        retainer=SimpleNamespace(engage=lambda:None,secured=lambda:data.time>=.3)
        with patch.object(jog,'time',SimpleNamespace(sleep=step,monotonic=lambda:data.time)):
            jog.transfer_load(axes,rows,zero,failure.exception.measured,retainer,
                              lambda:False,lambda *_:None)
        self.assertGreaterEqual(data.time,.3)
        self.assertGreaterEqual(len(samples),150)
        np.testing.assert_allclose(samples,jog.offset(initial)[2],atol=1e-6)
        np.testing.assert_allclose(initial,data.qpos,atol=1e-6)

    def test_torque_loss_removes_support(self):
        data = self.lifted()
        z0 = jog.offset(data.qpos)[2]
        data.qfrc_applied[:] = jog.gravity(data.qpos)
        for _ in range(10):
            mj.mj_step(self.model, data)
        z1 = jog.offset(data.qpos)[2]
        self.assertAlmostEqual(z0, z1, places=7)
        data.qfrc_applied[:] = 0.
        for _ in range(10):
            mj.mj_step(self.model, data)
        z2 = jog.offset(data.qpos)[2]
        print(f"Offline, no supports, {self.model.opt.timestep*10000:.0f} ms each: "
              f"z {1000*z0:.3f} -> {1000*z1:.3f} -> {1000*z2:.3f} mm")
        self.assertLess(z2,z1)


if __name__ == '__main__':
    unittest.main()
