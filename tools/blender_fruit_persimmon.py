# -*- coding: utf-8 -*-
"""真实柿子（半熟 / 熟透脆柿）hero 场景 — Blender 5.3

Run:
  blender --background --factory-startup --python tools/blender_fruit_persimmon.py

- 扁圆 UV 球 + 弱 4 次对称浅棱沟 + 顶/底压平微凹 + 轻微不对称 + 少量小凹坑
- 4 片革质柿蒂（宽大、略厚、边缘下卷），黄绿→枯褐渐变；短粗弯曲木质果柄
- Principled BSDF: Subsurface 0.42 (暖橙红), Coat 0.32, Roughness 0.22-0.32
- 主光（左前上大面积柔光）+ 弱补光 + 窄条侧逆光
- 深色哑光陶盘 + 暗褐背景；85mm 等效、20° 俯视、浅景深
- Cycles CPU, 224 samples, OpenImageDenoise, 1920x1080, AgX Medium High Contrast
"""
import bpy
import math
import random
from mathutils import Vector

random.seed(11)
OUT_DIR = r'D:\AI输出\2027-01-02_微观世界_柿子'
OUT_PNG = OUT_DIR + r'\fruit_persimmon.png'
OUT_BLEND = OUT_DIR + r'\fruit_persimmon.blend'

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# =============================================================== FRUIT BODY ===
bpy.ops.mesh.primitive_uv_sphere_add(segments=160, ring_count=110, radius=1.0)
fruit = bpy.context.active_object
fruit.name = 'Persimmon'

for v in fruit.data.vertices:
    x, y, z = v.co
    theta = math.atan2(y, x)
    # 横向略宽于纵向的扁圆
    x *= 1.045; y *= 1.045; z *= 0.95
    # 弱 4 次对称浅棱沟（向内收 2%，绝不南瓜）
    groove = 1.0 - 0.016 * math.cos(4.0 * theta)
    # 略微方圆（superellipse 感）
    sq = 1.0 + 0.022 * (math.cos(4.0 * theta) ** 2)
    x *= groove * sq; y *= groove * sq
    # 顶 / 底压平
    if z > 0.30:
        z = 0.30 + (z - 0.30) * 0.74
    if z < -0.30:
        z = -0.30 + (z + 0.30) * 0.74
    rr = math.hypot(x, y)
    # 顶部果窝浅凹
    if z > 0.45:
        z -= 0.085 * math.exp(-(rr * rr) / 0.09)
    # 底部微凹
    if z < -0.50:
        z += 0.045 * math.exp(-(rr * rr) / 0.07)
    # 轻微不对称 / 歪斜
    x += 0.030 * math.sin(z * 2.2 + 0.5)
    y += 0.018 * math.cos(z * 1.8 + 1.0)
    # 极轻微大尺度起伏
    k = 1.0 + 0.010 * math.sin(x * 2.0 + 0.3) * math.sin(y * 1.7) + 0.006 * math.sin((x + y) * 1.3 + z)
    x *= k; y *= k
    # 1–2 处小凹坑
    z -= 0.020 * math.exp(-((x - 0.52) ** 2 + (y + 0.28) ** 2 + (z - 0.10) ** 2) / 0.020)
    z -= 0.014 * math.exp(-((x + 0.35) ** 2 + (y - 0.55) ** 2 + (z + 0.05) ** 2) / 0.016)
    v.co = (x, y, z)
fruit.data.update()
for p in fruit.data.polygons:
    p.use_smooth = True


# ================================================================= CALYX ====
TOP_Z = 0.815
calyx_mesh = bpy.data.meshes.new('Calyx')
verts, faces = [], []
for k in range(4):
    a0 = k * math.pi / 2.0 + 0.46
    NU, NV = 16, 8
    base = len(verts)
    for i in range(NU + 1):
        s = i / NU
        r = 0.10 + s * 0.95
        w = 0.46 * (math.sin(math.pi * (0.10 + 0.86 * s)) ** 0.62) * (1.0 - 0.25 * s)
        w = max(0.01, w)
        for j in range(NV + 1):
            u = (j / NV) * 2.0 - 1.0
            ang = a0 + u * (w / max(r, 0.12)) * 0.92
            rr = r * (1.0 + 0.05 * math.sin(s * 11.0 + k * 1.7) * abs(u))
            px, py = math.cos(ang) * rr, math.sin(ang) * rr
            zz = TOP_Z + 0.035 * math.sin(math.pi * min(1.0, s * 1.05)) - 0.22 * (s ** 1.35)
            zz -= 0.075 * (u * u) * (0.5 + s)          # 边缘下卷
            zz += 0.022 * math.sin(s * 19.0 + u * 3.0 + k * 2.1) * s   # 轻微皱
            verts.append((px, py, zz))
    for i in range(NU):
        for j in range(NV):
            a = base + i * (NV + 1) + j
            b = a + 1
            c = a + NV + 2
            d = a + NV + 1
            faces.append((a, b, c, d))
calyx_mesh.from_pydata(verts, [], faces)
calyx_mesh.update()
calyx = bpy.data.objects.new('Calyx', calyx_mesh)
scene.collection.objects.link(calyx)
calyx_mesh.polygons.foreach_set('use_smooth', [True] * len(calyx_mesh.polygons))
sol = calyx.modifiers.new('Solidify', 'SOLIDIFY'); sol.thickness = 0.028; sol.offset = 0

# ================================================================= STEM =====
bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.075, depth=0.50, location=(0.0, 0.0, TOP_Z + 0.22))
stem = bpy.context.active_object; stem.name = 'Stem'
for v in stem.data.vertices:
    t = (v.co.z + 0.25) / 0.50
    v.co.x += 0.075 * t * t + 0.02 * math.sin(t * 7.0)
    v.co.y += 0.035 * t
    v.co.x *= (1.0 - 0.30 * t); v.co.y *= (1.0 - 0.30 * t)
    v.co.z += 0.012 * math.sin(t * 5.0)          # 节
stem.data.update()
for p in stem.data.polygons: p.use_smooth = True
bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=0.105, location=(0.075, 0.035, TOP_Z + 0.47))
cap = bpy.context.active_object; cap.name = 'StemCap'; cap.scale = (1.0, 1.0, 0.58)

# =============================================================== MATERIALS ===
def newmat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    return m, m.node_tree, m.node_tree.nodes.get('Principled BSDF')

skin, nt, bsdf = newmat('PersimmonSkin')
N, L = nt.nodes, nt.links
bsdf.inputs['Subsurface Weight'].default_value = 0.42
bsdf.inputs['Subsurface Radius'].default_value = (1.0, 0.36, 0.13)
if 'Subsurface Scale' in bsdf.inputs: bsdf.inputs['Subsurface Scale'].default_value = 0.42
bsdf.inputs['Coat Weight'].default_value = 0.32
bsdf.inputs['Coat Roughness'].default_value = 0.09
bsdf.inputs['Coat IOR'].default_value = 1.45

tc = N.new('ShaderNodeTexCoord'); tc.location = (-1200, 200)
# --- base colour: large-scale noise -> ramp (yellow-orange -> orange red -> dark orange brown)
nbase = N.new('ShaderNodeTexNoise'); nbase.location = (-1000, 300)
nbase.inputs['Scale'].default_value = 1.5; nbase.inputs['Detail'].default_value = 4.0; nbase.inputs['Roughness'].default_value = 0.55
mp = N.new('ShaderNodeMapping'); mp.location = (-1100, 300); mp.inputs['Scale'].default_value = (1.0, 1.0, 1.9)
L.new(tc.outputs['Generated'], mp.inputs['Vector']); L.new(mp.outputs['Vector'], nbase.inputs['Vector'])
ramp = N.new('ShaderNodeValToRGB'); ramp.location = (-760, 300)
cr = ramp.color_ramp
cr.elements[0].position = 0.32; cr.elements[0].color = (0.26, 0.036, 0.006, 1)   # #8C3410 deep orange brown
cr.elements[1].position = 0.74; cr.elements[1].color = (0.69, 0.25, 0.022, 1)    # #D98A28 yellow-orange
e = cr.elements.new(0.52); e.color = (0.58, 0.094, 0.008, 1)                       # #C95616 orange-red
L.new(nbase.outputs['Fac'], ramp.inputs['Fac'])

# greenish-yellow tint near calyx: Z gradient mask
sep = N.new('ShaderNodeSeparateXYZ'); sep.location = (-1000, 20); L.new(tc.outputs['Generated'], sep.inputs['Vector'])
mrz = N.new('ShaderNodeMapRange'); mrz.location = (-800, 20)
mrz.inputs['From Min'].default_value = 0.62; mrz.inputs['From Max'].default_value = 0.86
mrz.inputs['To Min'].default_value = 0.0; mrz.inputs['To Max'].default_value = 0.55
L.new(sep.outputs['Z'], mrz.inputs['Value'])
mixg = N.new('ShaderNodeMixRGB'); mixg.location = (-500, 220)
mixg.inputs['Color2'].default_value = (0.48, 0.36, 0.042, 1)   # #B8A23A
L.new(ramp.outputs['Color'], mixg.inputs['Color1']); L.new(mrz.outputs['Result'], mixg.inputs['Fac'])

# small brown freckles (sparse voronoi)
vor = N.new('ShaderNodeTexVoronoi'); vor.location = (-1000, -260); vor.feature = 'F1'
vor.inputs['Scale'].default_value = 58.0
L.new(tc.outputs['Generated'], vor.inputs['Vector'])
mrsp = N.new('ShaderNodeMapRange'); mrsp.location = (-760, -260)
mrsp.inputs['From Min'].default_value = 0.045; mrsp.inputs['From Max'].default_value = 0.10
mrsp.inputs['To Min'].default_value = 0.0; mrsp.inputs['To Max'].default_value = 0.5
L.new(vor.outputs['Distance'], mrsp.inputs['Value'])
mixs = N.new('ShaderNodeMixRGB'); mixs.location = (-300, 200)
mixs.inputs['Color2'].default_value = (0.13, 0.035, 0.010, 1)
L.new(mixg.outputs['Color'], mixs.inputs['Color1']); L.new(mrsp.outputs['Result'], mixs.inputs['Fac'])
L.new(mixs.outputs['Color'], bsdf.inputs['Base Color'])

# roughness 0.22 - 0.32 subtle noise
nr = N.new('ShaderNodeTexNoise'); nr.location = (-1000, -520); nr.inputs['Scale'].default_value = 7.0
L.new(tc.outputs['Generated'], nr.inputs['Vector'])
mrr = N.new('ShaderNodeMapRange'); mrr.location = (-760, -520)
mrr.inputs['From Min'].default_value = 0.25; mrr.inputs['From Max'].default_value = 0.75
mrr.inputs['To Min'].default_value = 0.22; mrr.inputs['To Max'].default_value = 0.32
L.new(nr.outputs['Fac'], mrr.inputs['Value']); L.new(mrr.outputs['Result'], bsdf.inputs['Roughness'])

# bump: very low frequency undulation + faint skin shrink (no orange-peel)
nb = N.new('ShaderNodeTexNoise'); nb.location = (-1000, -780); nb.inputs['Scale'].default_value = 1.6; nb.inputs['Detail'].default_value = 2.0
L.new(tc.outputs['Generated'], nb.inputs['Vector'])
ns = N.new('ShaderNodeTexNoise'); ns.location = (-1000, -980); ns.inputs['Scale'].default_value = 26.0; ns.inputs['Detail'].default_value = 2.0
L.new(tc.outputs['Generated'], ns.inputs['Vector'])
addh = N.new('ShaderNodeMath'); addh.operation = 'ADD'; addh.location = (-760, -780)
L.new(nb.outputs['Fac'], addh.inputs[0]); L.new(ns.outputs['Fac'], addh.inputs[1])
bump = N.new('ShaderNodeBump'); bump.location = (-500, -780)
bump.inputs['Strength'].default_value = 0.055; bump.inputs['Distance'].default_value = 0.02
L.new(addh.outputs['Value'], bump.inputs['Height']); L.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
fruit.data.materials.append(skin)

# ---- calyx (leathery, yellow-green -> dry brown) ----
calm, cnt, cbs = newmat('CalyxLeather')
CN, CL = cnt.nodes, cnt.links
cbs.inputs['Roughness'].default_value = 0.78
cbs.inputs['Subsurface Weight'].default_value = 0.0
ctc = CN.new('ShaderNodeTexCoord')
cn = CN.new('ShaderNodeTexNoise'); cn.inputs['Scale'].default_value = 3.5; cn.inputs['Detail'].default_value = 5.0
CL.new(ctc.outputs['Generated'], cn.inputs['Vector'])
cramp = CN.new('ShaderNodeValToRGB')
cc = cramp.color_ramp
cc.elements[0].position = 0.30; cc.elements[0].color = (0.085, 0.075, 0.018, 1)   # dark olive
cc.elements[1].position = 0.78; cc.elements[1].color = (0.30, 0.17, 0.035, 1)     # dry brown
ce = cc.elements.new(0.56); ce.color = (0.20, 0.19, 0.045, 1)                      # yellow-green
CL.new(cn.outputs['Fac'], cramp.inputs['Fac'])
CL.new(cramp.outputs['Color'], cbs.inputs['Base Color'])
# veins / leathery bump: wave + noise small
cwave = CN.new('ShaderNodeTexNoise'); cwave.inputs['Scale'].default_value = 28.0; cwave.inputs['Detail'].default_value = 4.0
CL.new(ctc.outputs['Generated'], cwave.inputs['Vector'])
cbump = CN.new('ShaderNodeBump'); cbump.inputs['Strength'].default_value = 0.25; cbump.inputs['Distance'].default_value = 0.012
CL.new(cwave.outputs['Fac'], cbump.inputs['Height']); CL.new(cbump.outputs['Normal'], cbs.inputs['Normal'])
calyx.data.materials.append(calm)

# ---- stem: dark woody brown, rough ----
stm, snt, sbs = newmat('StemWood')
sbs.inputs['Base Color'].default_value = (0.085, 0.045, 0.018, 1)
sbs.inputs['Roughness'].default_value = 0.86
stem.data.materials.append(stm); cap.data.materials.append(stm)

# ================================================================ SET ======
# dark matte ceramic plate
bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=3.3, depth=0.18, location=(0, 0, -0.99))
plate = bpy.context.active_object; plate.name = 'Plate'
bpy.ops.object.modifier_add(type='BEVEL'); plate.modifiers['Bevel'].width = 0.06; plate.modifiers['Bevel'].segments = 3
pm, pnt, pbs = newmat('PlateCeramic')
pbs.inputs['Base Color'].default_value = (0.045, 0.038, 0.032, 1)
pbs.inputs['Roughness'].default_value = 0.72
plate.data.materials.append(pm)

# background backdrop: dark grey-brown wall
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 6.5, 1.0), rotation=(math.radians(90), 0, 0))
wall = bpy.context.active_object; wall.name = 'Backdrop'
wm, wnt, wbs = newmat('BackdropMatte')
wbs.inputs['Base Color'].default_value = (0.026, 0.022, 0.020, 1)
wbs.inputs['Roughness'].default_value = 0.9
wall.data.materials.append(wm)

# ================================================================ LIGHTS ====
def area(name, loc, rot, sx, sy, energy, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, 'AREA'); ld.shape = 'RECTANGLE'
    ld.size = sx; ld.size_y = sy; ld.energy = energy; ld.color = color
    ob = bpy.data.objects.new(name, ld); ob.location = loc; ob.rotation_euler = rot
    scene.collection.objects.link(ob); return ob

# 左前上方大面积柔光（主光）
area('Key', (-3.6, -3.4, 4.4), (math.radians(42), 0, math.radians(-46)), 4.6, 4.6, 950, (1.0, 0.95, 0.88))
# 很弱的补光
area('Fill', (4.2, -2.6, 1.6), (math.radians(72), 0, math.radians(58)), 3.5, 3.5, 40, (0.85, 0.9, 1.0))
# 窄条侧逆光（只让边缘/薄处透出琥珀）
area('Rim', (2.6, 3.2, 2.6), (math.radians(-62), 0, math.radians(-38)), 0.45, 4.0, 420, (1.0, 0.62, 0.30))

world = bpy.data.worlds.new('World'); world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.012, 0.010, 0.010, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.25
scene.world = world

# ================================================================ CAMERA ====
cd = bpy.data.cameras.new('Cam'); cd.lens = 85
cam = bpy.data.objects.new('Cam', cd); scene.collection.objects.link(cam)
cam.location = (1.05, -9.6, 4.05)          # ~20° 俯视，留出整果与陶盘
tgt = bpy.data.objects.new('Target', None); tgt.location = (0.05, 0.0, 0.02)
scene.collection.objects.link(tgt)
con = cam.constraints.new('TRACK_TO'); con.target = tgt; con.track_axis = 'TRACK_NEGATIVE_Z'; con.up_axis = 'UP_Y'
cd.dof.use_dof = True
cd.dof.focus_object = tgt
cd.dof.aperture_fstop = 4.5
scene.camera = cam

# ================================================================ RENDER ====
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 224
scene.cycles.use_denoising = True
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.02
try: scene.cycles.denoiser = 'OPENIMAGEDENOISE'
except Exception: pass
try: scene.view_layers[0].cycles.use_denoising = True
except Exception: pass
scene.render.resolution_x = 1920
scene.render.resolution_y = 1080
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.filepath = OUT_PNG
try: scene.view_settings.view_transform = 'AgX'
except Exception: pass
try: scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception: pass

import os
os.makedirs(OUT_DIR, exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
bpy.ops.render.render(write_still=True)
print('RENDERED', OUT_PNG)
