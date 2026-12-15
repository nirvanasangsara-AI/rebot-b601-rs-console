"""Convert Seeed RS visuals for the viewer. Run from the repository root."""
import json, subprocess, concurrent.futures, xml.etree.ElementTree as ET
from pathlib import Path

rev = 'f7835f22f1e3aba0a5dda17765b379435bc1df50'
source = f'https://raw.githubusercontent.com/Seeed-Projects/reBot-DevArm/{rev}/Rebot_Arm_description/RS/'
root = ET.parse('RS.urdf')
out = Path("public/model")
cache = Path(".cache")
cache.mkdir(exist_ok=True)
out.mkdir(exist_ok=True,parents=True)
def vec(s):
    return [float(a) for a in s.split()]
def pose(x):
    return {k:vec(x.find('origin').get(k)) for k in ['xyz','rpy']}
def download(v):
    path = v.find('geometry/mesh').get('filename')[3:]
    p = cache / Path(path).name
    if not p.exists():
        subprocess.run(['curl','--retry','4','--max-time','90','-fsSL',source+path,'-o',str(p)+'.part'],check=True)
        Path(str(p)+'.part').rename(p)
    return p
visuals=root.findall('link/visual')
with concurrent.futures.ThreadPoolExecutor(6) as pool:
    files=dict(zip(visuals,pool.map(download,visuals)))
import numpy as np, trimesh
result={'links':{},'joints':[]}
with (out/'rs.bin').open('wb') as data:
    for link in root.findall('link'):
        group=result['links'][link.get('name')]=[]
        for v in link.findall('visual'):
            mesh=trimesh.load(files[v])
            if len(mesh.faces)>6500:
                mesh=mesh.simplify_quadric_decimation(face_count=6500,aggression=5)
            points=np.ascontiguousarray(mesh.vertices,dtype='<f4')
            faces=np.ascontiguousarray(mesh.faces,dtype='<u4')
            group.append(dict(**pose(v),color=v.find('material').get("name"),vertices=points.size,indices=faces.size))
            data.write(points.tobytes())
            data.write(faces.tobytes())
for j in root.findall('joint'):
    result['joints'].append(dict(**pose(j),parent=j.find('parent').get('link'),child=j.find('child').get('link'),axis=vec(j.find('axis').get('xyz')),kind=j.get('type')))
(out/'rs.json').write_text(json.dumps(result,separators=(',',':'))+'\n')
print('RS visuals',len(visuals), 'bytes', (out/'rs.bin').stat().st_size)
