"""Offline failure reconstruction, not an estimate of hardware drop distance."""
from pathlib import Path
import sys
import unittest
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
