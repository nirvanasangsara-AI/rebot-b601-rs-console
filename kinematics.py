"""B601-RS. Base +X forward, +Y left, +Z up. Angles are motor radians."""
import xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np
from scipy.spatial.transform import Rotation

root=ET.parse(Path(__file__).with_name('RS.urdf'))
chain=root.findall('joint')[:7]
def vec(node,name):
    return np.fromstring(node.get(name),sep=' ')
T=[(vec(j.find('origin'),'xyz'),Rotation.from_euler('xyz',vec(j.find('origin'),'rpy')).as_matrix(),
    vec(j.find('axis'),'xyz')) for j in chain]
LOW=np.maximum(np.array([float(j.find('limit').get('lower')) for j in chain[:6]]),np.radians([-145,0,0,-80,-90,-130]))
HIGH=np.minimum(np.array([float(j.find('limit').get('upper')) for j in chain[:6]]),np.radians([145,170,200,90,90,130]))
DIR={'f':(1,0,0),'b':(-1,0,0),'l':(0,1,0),'r':(0,-1,0),'u':(0,0,1),'d':(0,0,-1),
     'fl':(1,1,0),'fr':(1,-1,0),'bl':(-1,1,0),'br':(-1,-1,0)}
HOME=np.zeros(6)
def fk(q):
    p=np.zeros(3)
    R=np.eye(3)
    origins,axes=[],[]
    for i,(t,B,a) in enumerate(T):
        p=p+R@t
        R=R@B
        if i<6:
            origins.append(p)
            axes.append(R@a)
            R=R@Rotation.from_rotvec(a*q[i]).as_matrix()
    return p,R,np.vstack((np.cross(axes,p-np.array(origins)).T,np.array(axes).T))

def move(q,op,metres,*,tolerance=1e-6):
    q=np.array(q,dtype=float)
    if q.shape!=(6,) or not np.all(np.isfinite(q)) or op not in DIR or not 0<metres<=.06:
        raise ValueError('위치 입력 확인 필요')
    if np.any(q<LOW) or np.any(q>HIGH):
        raise ValueError('시작 자세가 관절 범위 밖입니다')
    p0,R0,_=fk(q)
    target=p0+metres*np.array(DIR[op])/np.linalg.norm(DIR[op])
    if target[2]<.10:
        raise ValueError('작업대 높이 제한')
    result=q.copy()
    for _ in range(14):
        p,R,J=fk(result)
        error=np.r_[target-p,Rotation.from_matrix(R0@R.T).as_rotvec()]
        if np.linalg.norm(error)<tolerance:
            return result
        step=J.T@np.linalg.solve(J@J.T+1e-6*np.eye(6),error)
        result+=step/max(1,np.max(np.abs(step))/.045)
        if np.any(result<LOW) or np.any(result>HIGH) or np.max(abs(result-q))>.42:
            raise ValueError('관절 한계 · 반대 방향으로 이동하세요')
    raise ValueError('목표에 도달할 수 없습니다')
