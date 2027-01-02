# -*- coding: utf-8 -*-
"""Build the angiosperm micro-realm plant with Blender shape keys.

Run:
  D:\\Blender\\blender.exe --background --factory-startup --python tools/blender_micro_realm.py

Exports assets/micro-realm/angiosperm.glb (morph targets only, no animation clips)
and keeps a .blend source next to it.
"""
import bpy
import bmesh
import math
import os
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'assets', 'micro-realm')
OUT_GLB = os.path.join(OUT_DIR, 'angiosperm.glb')
OUT_BLEND = os.path.join(OUT_DIR, 'angiosperm.blend')
os.makedirs(OUT_DIR, exist_ok=True)

TAU = math.pi * 2.0


# -----------------------------------------------------------------------------
# reset
# -----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'

# -----------------------------------------------------------------------------
# materials
# -----------------------------------------------------------------------------
def make_mat(name, color, rough=0.82, metal=0.0, double_sided=True):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not double_sided
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    if bsdf is not None:
        try:
            bsdf.inputs['Base Color'].default_value = (color[0], color[1], color[2], 1.0)
        except Exception:
            pass
        for key, val in [('Roughness', rough), ('Metallic', metal), ('Specular IOR Level', 0.32)]:
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = val
    m.diffuse_color = (color[0], color[1], color[2], 1.0)
    return m


M_ROOT = make_mat('mr_root', (0.74, 0.61, 0.40), 0.93)
M_STEM = make_mat('mr_stem', (0.24, 0.40, 0.16), 0.88)
M_LEAF_LOW = make_mat('mr_leaf_low', (0.085, 0.190, 0.050), 0.86)
M_LEAF_MID = make_mat('mr_leaf_mid', (0.105, 0.235, 0.060), 0.82)
M_LEAF_HIGH = make_mat('mr_leaf_high', (0.130, 0.285, 0.075), 0.80)
M_LEAF_TOP = make_mat('mr_leaf_top', (0.175, 0.345, 0.095), 0.78)
M_VEIN = make_mat('mr_vein', (0.28, 0.40, 0.145), 0.86)
M_PETAL = make_mat('mr_petal', (0.93, 0.42, 0.51), 0.78)
M_PETAL_BACK = make_mat('mr_petal_back', (0.98, 0.72, 0.72), 0.78)
M_FLOWER_CENTER = make_mat('mr_flower_center', (0.93, 0.68, 0.16), 0.68)
M_PETAL2 = make_mat('mr_petal2', (0.96, 0.62, 0.72), 0.78)
M_PETAL3 = make_mat('mr_petal3', (0.98, 0.80, 0.60), 0.78)
M_PETAL4 = make_mat('mr_petal4', (0.94, 0.86, 0.93), 0.78)
M_FRUIT = make_mat('mr_fruit', (0.72, 0.24, 0.03), 0.28)
try:
    _pimg = bpy.data.images.load(os.path.join(ROOT, 'assets', 'micro-realm', 'persimmon_skin.png'))
    _pnt = M_FRUIT.node_tree
    _ptex = _pnt.nodes.new('ShaderNodeTexImage'); _ptex.image = _pimg
    _pbs = _pnt.nodes.get('Principled BSDF')
    _pnt.links.new(_ptex.outputs['Color'], _pbs.inputs['Base Color'])
    _pn = _pnt.nodes.new('ShaderNodeTexImage')
    _pn.image = bpy.data.images.load(os.path.join(ROOT, 'assets', 'micro-realm', 'persimmon_skin_normal.png'))
    _pn.image.colorspace_settings.name = 'Non-Color'
    _pnm = _pnt.nodes.new('ShaderNodeNormalMap'); _pnm.inputs['Strength'].default_value = 0.35
    _pnt.links.new(_pn.outputs['Color'], _pnm.inputs['Color'])
    _pnt.links.new(_pnm.outputs['Normal'], _pbs.inputs['Normal'])
    _pr = _pnt.nodes.new('ShaderNodeTexImage')
    _pr.image = bpy.data.images.load(os.path.join(ROOT, 'assets', 'micro-realm', 'persimmon_skin_rough.png'))
    _pr.image.colorspace_settings.name = 'Non-Color'
    _pnt.links.new(_pr.outputs['Color'], _pbs.inputs['Roughness'])
except Exception as _pe:
    print('persimmon skin texture failed', _pe)
M_FRUIT_BLUSH = make_mat('mr_fruit_blush', (0.52, 0.10, 0.012), 0.26)
M_CALYX = make_mat('mr_calyx', (0.30, 0.22, 0.06), 0.80)
M_SEED = make_mat('mr_seed', (0.44, 0.30, 0.16), 0.92)


# -----------------------------------------------------------------------------
# small geometry helpers
# -----------------------------------------------------------------------------
def catmull_rom(ctrl, per_seg=6):
    pts = [Vector(p) for p in ctrl]
    if len(pts) < 2:
        return pts
    out = []
    padded = [pts[0]] + pts + [pts[-1]]
    for i in range(1, len(padded) - 2):
        p0, p1, p2, p3 = padded[i - 1], padded[i], padded[i + 1], padded[i + 2]
        for k in range(per_seg):
            t = k / per_seg
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(pts[-1])
    return out


def add_tube(verts, faces, anchors, points, radii, sides=7, anchor=None):
    """Plain triangle-strip tube. anchors[] is the point the vertex grows out from."""
    pts = [Vector(p) for p in points]
    if anchor is None:
        anchor = pts[0]
    anchor = Vector(anchor)
    base = len(verts)
    n = len(pts)
    for i, p in enumerate(pts):
        if i == 0:
            tan = pts[1] - pts[0]
        elif i == n - 1:
            tan = pts[-1] - pts[-2]
        else:
            tan = pts[i + 1] - pts[i - 1]
        if tan.length < 1e-7:
            tan = Vector((0, 0, 1))
        tan.normalize()
        ref = Vector((0, 1, 0)) if abs(tan.y) < 0.9 else Vector((1, 0, 0))
        nn = tan.cross(ref)
        if nn.length < 1e-6:
            nn = Vector((1, 0, 0))
        nn.normalize()
        bb = tan.cross(nn).normalized()
        r = radii[i] if i < len(radii) else radii[-1]
        for k in range(sides):
            a = TAU * k / sides
            v = p + nn * (math.cos(a) * r) + bb * (math.sin(a) * r)
            verts.append(v)
            anchors.append(anchor)
    for i in range(n - 1):
        for k in range(sides):
            a = base + i * sides + k
            b = base + i * sides + (k + 1) % sides
            c = base + (i + 1) * sides + (k + 1) % sides
            d = base + (i + 1) * sides + k
            faces.append((a, b, c, d))
    # end caps: tiny centre fans (mostly hidden; makes closed tubes for normals)
    for end, ring_i, flip in [(0, 0, False), (1, n - 1, True)]:
        centre = pts[0] if end == 0 else pts[-1]
        idx = len(verts)
        verts.append(centre.copy())
        anchors.append(anchor)
        off = base + ring_i * sides
        for k in range(sides):
            a = off + k
            b = off + (k + 1) % sides
            faces.append((idx, b, a) if not flip else (idx, a, b))
    return base


def mesh_object(name, verts, faces, mats, face_mats=None, smooth=True, origin=None, do_recalc=False):
    me = bpy.data.meshes.new(name + '_mesh')
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.update(calc_edges=True)
    for m in mats:
        me.materials.append(m)
    if face_mats is not None:
        for p, mi in zip(me.polygons, face_mats):
            p.material_index = mi
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    if do_recalc:
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(me)
        bm.free()
        me.update()
    ob = bpy.data.objects.new(name, me)
    if origin is not None:
        ob.location = Vector(origin)
    bpy.context.collection.objects.link(ob)
    return ob


def add_grow_shape(ob, key_name, coords):
    ob.shape_key_add(name='Basis')
    sk = ob.shape_key_add(name=key_name)
    for i, co in enumerate(coords):
        sk.data[i].co = Vector(co)
    sk.value = 0.0
    return sk


def grow_basis(verts, anchors, factor=0.045):
    out = []
    for v, a in zip(verts, anchors):
        out.append(tuple(a + (v - a) * factor))
    return out


def uv_sphere(center=None, rx=1.0, ry=1.0, rz=1.0, nu=24, nv=14, profile=None):
    """Lat-long sphere with clean triangle caps. Returns (verts, faces, normals-centre)."""
    if center is None:
        center = Vector((0, 0, 0))
    else:
        center = Vector(center)
    verts = []
    # top pole
    top = center + Vector((0, 0, rz))
    verts.append(top)
    for j in range(1, nv):
        ph = math.pi * j / nv
        z = math.cos(ph)
        rr = math.sin(ph)
        for i in range(nu):
            th = TAU * i / nu
            x = math.cos(th) * rr * rx
            y = math.sin(th) * rr * ry
            zz = z * rz
            if profile is not None:
                sc = profile(z)
                x *= sc
                y *= sc
            verts.append(center + Vector((x, y, zz)))
    bot = center + Vector((0, 0, -rz))
    verts.append(bot)
    faces = []
    n = nv - 1
    # top cap
    for i in range(nu):
        faces.append((0, 1 + i, 1 + (i + 1) % nu))
    # rings
    for j in range(n - 1):
        a0 = 1 + j * nu
        a1 = 1 + (j + 1) * nu
        for i in range(nu):
            faces.append((a0 + i, a0 + (i + 1) % nu, a1 + (i + 1) % nu, a1 + i))
    b = len(verts) - 1
    last = 1 + (n - 1) * nu
    for i in range(nu):
        faces.append((b, last + (i + 1) % nu, last + i))
    return verts, faces, center


# -----------------------------------------------------------------------------
# stem path (world/local coordinates at root; z is up in Blender)
# -----------------------------------------------------------------------------
stem_ctrl = [
    (0.00, 0.00, 0.02), (0.025, 0.015, 0.33), (-0.045, 0.012, 0.68),
    (-0.035, -0.010, 1.04), (0.055, -0.022, 1.42), (0.095, -0.010, 1.80),
    (0.060, 0.035, 2.18), (0.005, 0.055, 2.55), (0.025, 0.030, 2.90),
    (0.040, 0.000, 3.17),
]
stem_pts = catmull_rom(stem_ctrl, 7)
stem_top = stem_pts[-1].copy()
# radius taper along the path
stem_r = [0.070 * (1 - 0.80 * (i / (len(stem_pts) - 1))) + 0.014 for i in range(len(stem_pts))]
# slight swell at a couple of nodes
for _idx, _h in [(0, 0.73), (1, 1.25), (2, 1.82), (3, 2.37)]:
    pass


def at_height(h):
    """Closest stem sample to world z = h, return position and tangent."""
    best = min(range(len(stem_pts)), key=lambda i: abs(stem_pts[i].z - h))
    p = stem_pts[best]
    if best == 0:
        t = stem_pts[1] - stem_pts[0]
    elif best == len(stem_pts) - 1:
        t = stem_pts[-1] - stem_pts[-2]
    else:
        t = stem_pts[best + 1] - stem_pts[best - 1]
    if t.length < 1e-7:
        t = Vector((0, 0, 1))
    return p.copy(), t.normalized()


# -----------------------------------------------------------------------------
# roots
# -----------------------------------------------------------------------------
root_v, root_f, root_a = [], [], []


def root_tube(ctrl, r0, r1, per=5, sides=6, anchor=None):
    pts = catmull_rom(ctrl, per)
    radii = [r0 + (r1 - r0) * (i / (len(pts) - 1)) for i in range(len(pts))]
    add_tube(root_v, root_f, root_a, pts, radii, sides=sides, anchor=anchor if anchor is not None else pts[0])


# taproot: gently wanders down the section
root_tube([(0.0, 0.0, -0.02), (0.03, 0.02, -0.28), (-0.03, 0.035, -0.62),
           (0.03, 0.02, -1.02), (-0.02, 0.025, -1.46), (0.06, 0.01, -1.92),
           (0.00, 0.02, -2.38), (-0.05, 0.015, -2.68)], 0.072, 0.014, per=5, sides=7)

# main lateral roots (anchored at their junction for shape-key growth)
root_tube([(0.0, 0.02, -0.28), (0.35, 0.02, -0.40), (0.75, 0.01, -0.56), (1.12, 0.0, -0.80)], 0.050, 0.014, per=5)
root_tube([(0.0, 0.02, -0.42), (-0.35, 0.01, -0.58), (-0.78, -0.01, -0.72), (-1.20, 0.01, -0.86)], 0.045, 0.013, per=5)
root_tube([(0.03, 0.03, -0.84), (0.38, 0.01, -1.00), (0.73, 0.0, -1.20), (0.98, 0.0, -1.48)], 0.040, 0.010, per=5)
root_tube([(-0.02, 0.02, -1.02), (-0.34, 0.01, -1.18), (-0.70, 0.0, -1.42), (-0.94, 0.01, -1.66)], 0.033, 0.008, per=5)
root_tube([(0.03, 0.02, -1.48), (0.30, 0.01, -1.63), (0.52, 0.0, -1.90), (0.57, 0.0, -2.12)], 0.024, 0.007, per=5)
root_tube([(-0.01, 0.025, -1.55), (-0.26, 0.01, -1.72), (-0.42, 0.0, -1.98)], 0.022, 0.006, per=5)

# secondary rootlets
root_tube([(0.36, 0.02, -0.41), (0.48, 0.02, -0.63), (0.53, 0.01, -0.86)], 0.020, 0.006, per=4)
root_tube([(0.77, 0.01, -0.58), (0.87, 0.01, -0.76), (0.84, 0.0, -0.96)], 0.015, 0.004, per=4)
root_tube([(-0.42, 0.01, -0.61), (-0.52, 0.01, -0.84), (-0.50, 0.0, -1.04)], 0.017, 0.005, per=4)
root_tube([(-0.72, 0.0, -0.73), (-0.82, 0.0, -0.94), (-0.81, 0.01, -1.15)], 0.015, 0.004, per=4)
root_tube([(0.40, 0.01, -1.02), (0.57, 0.01, -1.12), (0.79, 0.0, -1.15)], 0.015, 0.004, per=4)
root_tube([(0.68, 0.0, -1.17), (0.86, 0.0, -1.16), (0.94, 0.0, -1.30)], 0.012, 0.004, per=4)
root_tube([(-0.36, 0.01, -1.21), (-0.55, 0.0, -1.25), (-0.62, 0.0, -1.40)], 0.013, 0.004, per=4)
root_tube([(-0.68, 0.0, -1.42), (-0.83, 0.0, -1.42), (-0.91, 0.01, -1.57)], 0.012, 0.004, per=4)
root_tube([(0.25, 0.01, -1.58), (0.36, 0.01, -1.80), (0.33, 0.0, -1.96)], 0.009, 0.003, per=4)
root_tube([(-0.25, 0.01, -1.72), (-0.35, 0.0, -1.93), (-0.33, 0.0, -2.11)], 0.009, 0.003, per=4)
root_tube([(0.51, 0.0, -1.90), (0.65, 0.0, -2.02), (0.74, 0.0, -2.04)], 0.008, 0.003, per=4)
root_tube([(-0.04, 0.02, -2.48), (-0.22, 0.01, -2.61), (-0.33, 0.0, -2.58)], 0.008, 0.003, per=4)

root_basis = grow_basis(root_v, root_a, 0.035)
ob_root = mesh_object('Root', root_basis, root_f, [M_ROOT], smooth=True, do_recalc=True)
add_grow_shape(ob_root, 'Grow', root_v)
ob_root['mr_part'] = 'roots'

# -----------------------------------------------------------------------------
# stem
# -----------------------------------------------------------------------------
stem_v, stem_f, stem_a = [], [], []
add_tube(stem_v, stem_f, stem_a, stem_pts, stem_r, sides=9, anchor=stem_pts[0])
stem_basis = grow_basis(stem_v, stem_a, 0.045)
ob_stem = mesh_object('Stem', stem_basis, stem_f, [M_STEM], smooth=True, do_recalc=True)
add_grow_shape(ob_stem, 'Grow', stem_v)
ob_stem['mr_part'] = 'stem'


# -----------------------------------------------------------------------------
# leaf mesh builder
# -----------------------------------------------------------------------------
def add_leaf(verts, faces, anchors, face_mats, anchor, angle, length, half_w,
             lift=0.24, droop=0.10, cup=0.04, n_s=6, roundness=0.82, y_bias=0.0, serrate=0.0, teeth=5.0):
    """Ovate blade built from a 5-wide grid. Adds quads; returns vertex base offset."""
    base = len(verts)
    # outward vector (x/y ground plane) + a slight upward lift
    ca, sa = math.cos(angle), math.sin(angle)
    vr = Vector((ca, sa, 0.0))
    vc = Vector((-sa, ca, 0.0))
    up = Vector((0.0, 0.0, 1.0))
    # u columns: very edge, edge, centre, edge, very edge
    us = [-1.0, -0.48, 0.0, 0.48, 1.0]
    for i in range(n_s + 1):
        s = i / n_s
        wshape = (math.sin(math.pi * s) ** roundness) * (1.0 - 0.16 * s)
        z_curve = 0.02 + lift * s - droop * s * s + cup * math.sin(math.pi * s)
        for u in us:
            ww = wshape * (1.0 + (serrate * abs(math.sin(s * teeth * math.pi + 0.3)) if (serrate and abs(u) > 0.9) else 0.0))
            p = anchor + vr * (length * s) + vc * (u * half_w * ww) + up * z_curve
            p.z += cup * (1.0 - u * u) * math.sin(math.pi * s)
            verts.append(p)
            anchors.append(anchor.copy())
    for i in range(n_s):
        row0 = base + i * len(us)
        row1 = base + (i + 1) * len(us)
        for j in range(len(us) - 1):
            a = row0 + j
            b = row0 + j + 1
            c = row1 + j + 1
            d = row1 + j
            faces.append((a, b, c, d))
            # central two strips get the lighter vein material
            face_mats.append(1 if j in (1, 2) else 0)
    return base



def add_dew(verts, faces, anchors, face_mats, c, r=0.012):
    dirs = [(0,0,1),(0,0,-1),(1,0,0),(-1,0,0),(0,1,0),(0,-1,0)]
    b = len(verts)
    for d in dirs:
        verts.append(c + Vector(d) * r); anchors.append(c.copy())
    for a, b2, c2 in [(2,0,4),(4,0,3),(3,0,5),(5,0,2),(2,4,1),(4,3,1),(3,5,1),(5,2,1)]:
        faces.append((b+a, b+b2, b+c2)); face_mats.append(0)

def build_leaf_group(name, nodes, mat, seed=0.0, serrate=0.0, teeth=5.0, wl=1.0):
    verts, faces, anchors, fm = [], [], [], []
    for k, (h, ang, length, half_w, lift, droop, roundness) in enumerate(nodes):
        anchor, tan = at_height(h)
        anchor = anchor + Vector((0.0, 0.0, 0.0))
        # pull the leaf base a hair out from the stem centre line
        anchor += Vector((math.cos(ang), math.sin(ang), 0.0)) * 0.018
        add_leaf(verts, faces, anchors, fm, anchor, ang, length, half_w * wl,
                 lift=lift, droop=droop, cup=0.035, n_s=9, roundness=roundness, serrate=serrate, teeth=teeth)
        # 露珠：放在叶片中段上表面
        _s = .58
        _zc = .02 + lift * _s - droop * _s * _s + .035 * math.sin(math.pi * _s)
        _c = anchor + Vector((math.cos(ang), math.sin(ang), 0.0)) * (length * _s) + Vector((0.0, 0.0, _zc + .014))
        add_dew(verts, faces, anchors, fm, _c, r=.0115)
    leaf_basis = grow_basis(verts, anchors, 0.055)
    ob = mesh_object(name, leaf_basis, faces, [mat, M_VEIN], face_mats=fm, smooth=True)
    add_grow_shape(ob, 'Grow', verts)
    ob['mr_part'] = 'leaves'
    return ob


# we place leaves around the stem using a golden-ish outward azimuth pattern
leaf_groups = [
    ('Leaves_Cotyl', 0.20, [
        (0.225, 1.12, 0.25, 0.175, 0.18, 0.06, 0.60),
        (0.260, 4.26, 0.25, 0.175, 0.18, 0.06, 0.60),
    ], M_LEAF_LOW),
    ('Leaves_Low', 0.35, [
        (0.58, 0.40, 0.56, 0.295, 0.25, 0.13, 0.82),
        (0.82, 2.92, 0.53, 0.285, 0.27, 0.12, 0.82),
        (1.02, 5.08, 0.49, 0.265, 0.29, 0.12, 0.82),
    ], M_LEAF_LOW),
    ('Leaves_Mid', 0.47, [
        (1.24, 1.65, 0.60, 0.310, 0.28, 0.13, 0.84),
        (1.46, 4.20, 0.56, 0.295, 0.30, 0.13, 0.84),
        (1.68, 0.15, 0.52, 0.275, 0.30, 0.12, 0.84),
    ], M_LEAF_MID),
    ('Leaves_High', 0.58, [
        (1.94, 2.30, 0.51, 0.275, 0.31, 0.12, 0.86),
        (2.18, 5.36, 0.45, 0.250, 0.33, 0.11, 0.86),
        (2.43, 1.05, 0.42, 0.235, 0.31, 0.11, 0.86),
    ], M_LEAF_HIGH),
    ('Leaves_Top', 0.66, [
        (2.70, 3.22, 0.37, 0.215, 0.34, 0.10, 0.88),
        (2.90, 0.88, 0.32, 0.195, 0.33, 0.10, 0.88),
        (3.04, 4.75, 0.26, 0.165, 0.31, 0.09, 0.90),
        (3.12, 2.02, 0.22, 0.150, 0.28, 0.08, 0.90),
    ], M_LEAF_TOP),
]
_serr = {'Leaves_Low': (.24, 4.0), 'Leaves_Mid': (.20, 5.0), 'Leaves_High': (.16, 5.0), 'Leaves_Top': (.35, 3.0), 'Leaves_Cotyl': (0.0, 1.0)}
for gname, ggrow, nodes, gmat in leaf_groups:
    _sr = _serr.get(gname, (.0, 1.0))
    _wl = {'Leaves_Low': 1.0, 'Leaves_Mid': .95, 'Leaves_High': .74, 'Leaves_Top': .62, 'Leaves_Cotyl': 1.12}.get(gname, 1.0)
    ob = build_leaf_group(gname, nodes, gmat, 0.0, serrate=_sr[0], teeth=_sr[1], wl=_wl)
    ob['mr_stage'] = ggrow

# -----------------------------------------------------------------------------
# four secondary stem branches, each with two small leaves
# -----------------------------------------------------------------------------
_BRANCH_TIPS = []
branch_defs = [
    # key, stem height, outward azimuth, length, base radius, leaf material
    ('A', 0.84, 3.86, 0.64, 0.038, M_LEAF_MID),
    ('B', 1.30, 0.98, 0.82, 0.042, M_LEAF_HIGH),
    ('C', 1.78, 4.90, 0.70, 0.036, M_LEAF_HIGH),
    ('D', 2.22, 2.60, 0.54, 0.031, M_LEAF_HIGH),
]
for key, h, ang, length, r0, leafmat in branch_defs:
    node, _tan = at_height(h)
    d = Vector((math.cos(ang), math.sin(ang), 0.0))
    _BRANCH_TIPS.append([key, ang])
    ctrl = [
        node + d * 0.018,
        node + d * (length * 0.30) + Vector((0.0, 0.0, length * 0.10)),
        node + d * (length * 0.63) + Vector((0.0, 0.0, length * 0.25)),
        node + d * (length * 0.94) + Vector((0.0, 0.0, length * 0.43)),
    ]
    pts = catmull_rom(ctrl, 6)
    radii = [r0 * (1.0 - 0.80 * (i / (len(pts) - 1))) + 0.005 for i in range(len(pts))]
    bv, bf, ba = [], [], []
    add_tube(bv, bf, ba, pts, radii, sides=6, anchor=pts[0])
    # --- 细绒毛：沿枝条表面长的细小绒毛，让下部枝条更真实 ---
    _anchor0 = pts[0].copy()
    for _ii in range(2, len(pts)):
        _P = pts[_ii]
        _T = pts[min(_ii + 1, len(pts) - 1)] - pts[max(_ii - 1, 0)]
        if _T.length < 1e-8:
            continue
        _T.normalize()
        _A = _T.cross(Vector((0.0, 0.0, 1.0)))
        if _A.length < 1e-5:
            _A = _T.cross(Vector((1.0, 0.0, 0.0)))
        _A.normalize()
        _B = _T.cross(_A).normalized()
        for _kk in range(14):
            _phi = (_ii * 14 + _kk) * 2.399
            _R = _A * math.cos(_phi) + _B * math.sin(_phi)
            _base = _P + _R * (radii[_ii] * 0.92)
            _hlen = 0.010 + 0.007 * (0.5 + 0.5 * math.sin(_ii * 1.7 + _kk * 4.1))
            _tip = _base + _R * (radii[_ii] * 0.5 + _hlen) + _T * (_hlen * 0.9) + Vector((0.0, 0.0, _hlen * 0.45))
            _side = _T.cross(_R).normalized()
            _hw = 0.0016
            _bi = len(bv)
            bv.extend([_base + _side * _hw, _base - _side * _hw, _tip])
            ba.extend([_anchor0, _anchor0, _anchor0])
            bf.append((_bi, _bi + 1, _bi + 2))
    # --- 二级小枝：从每条枝上再分出两根细枝 ---
    _twigs = []
    for _tf, _taz, _tl in ((0.34, 0.72, 0.46), (0.62, -0.70, 0.38)):
        _tp0 = pts[int(round(_tf * (len(pts) - 1)))].copy()
        _taz = ang + _taz
        _td = Vector((math.cos(_taz), math.sin(_taz), 0.0))
        _tc = [_tp0, _tp0 + _td * (length * _tl * .5) + Vector((0, 0, length * _tl * .22)),
               _tp0 + _td * (length * _tl) + Vector((0, 0, length * _tl * .50))]
        _tpts = catmull_rom(_tc, 4)
        _tr = [r0 * .48 * (1.0 - .82 * i / (len(_tpts) - 1)) + .003 for i in range(len(_tpts))]
        add_tube(bv, bf, ba, _tpts, _tr, sides=5, anchor=_anchor0)
        _twigs.append((_tpts, _taz))
    bbasis = grow_basis(bv, ba, 0.045)
    bname = 'Branch_' + key
    ob = mesh_object(bname, bbasis, bf, [M_STEM], smooth=True, do_recalc=True)
    add_grow_shape(ob, 'Grow', bv)
    ob['mr_part'] = 'branch'

    # two small leaves along the branch (anchored to the branch path)
    lv, lf, la, lfm = [], [], [], []
    # 沿枝条多生几组叶（原来 2 片 → 6 片，左右交替 + 梢头一片）
    _fracs = (.24, .42, .60, .78, .94)
    for j, frac in enumerate(_fracs):
        idx = int(round(min(1.0, frac) * (len(pts) - 1)))
        anchor = pts[idx].copy() + d * 0.012
        side = 1 if (j % 2 == 0) else -1
        aLeaf = ang + side * (0.58 if j < 2 else 0.72)
        llen = (0.33 - 0.025 * j) * (length / 0.56) ** .42
        lhw = (0.170 - 0.010 * j) * (length / 0.56) ** .35
        add_leaf(lv, lf, la, lfm, anchor, aLeaf, llen, lhw,
                 lift=0.24, droop=0.07, cup=0.023, n_s=5, roundness=0.80)
    # 梢头一片向前的顶叶
    idx = len(pts) - 1
    anchor = pts[idx].copy() + d * 0.008
    add_leaf(lv, lf, la, lfm, anchor, ang + 0.25, 0.26 * (length / 0.56) ** .42,
             0.13 * (length / 0.56) ** .35, lift=0.22, droop=0.06, cup=0.02, n_s=5, roundness=0.80)
    for _tpts, _taz in _twigs:
        for _tj, _tf2 in enumerate((.35, .70, .95)):
            _tp = _tpts[int(round(_tf2 * (len(_tpts) - 1)))]
            add_leaf(lv, lf, la, lfm, _tp + Vector((math.cos(_taz), math.sin(_taz), 0.0)) * 0.006,
                     _taz + (.62 if _tj % 2 == 0 else -.62), .20 - .02 * _tj, .10 - .006 * _tj,
                     lift=.22, droop=.06, cup=.02, n_s=4, roundness=0.80)
    lbasis = grow_basis(lv, la, 0.055)
    lo = mesh_object('BranchLeaves_' + key, lbasis, lf, [leafmat, M_VEIN], face_mats=lfm, smooth=True)
    add_grow_shape(lo, 'Grow', lv)
    lo['mr_part'] = 'branch-leaf'
    for _bt in _BRANCH_TIPS:
        if _bt[0] == key: _bt.append(pts[-1].copy())

# -----------------------------------------------------------------------------
# seed (not morph-driven: the page scales it out after germination)
# -----------------------------------------------------------------------------
sv, sf, _ = uv_sphere((0.0, 0.0, 0.055), 0.135, 0.105, 0.070, nu=16, nv=8)
# 稍微拉成一颗稍微扁斜的种子
for i, v in enumerate(sv):
    sv[i] = (v.x * 1.15 + 0.02, v.y * 0.86 - 0.02, v.z + 0.016 * math.sin(v.x * 14.0))
ob_seed = mesh_object('Seed', sv, sf, [M_SEED], smooth=True, do_recalc=True)
ob_seed['mr_part'] = 'seed'

# -----------------------------------------------------------------------------
# flower: closed bud (Basis) -> open bloom (Shape key 'Bloom')
# local origin at flower centre; object is located at the stem tip in the page
# -----------------------------------------------------------------------------
FLOWER_LOC = stem_top + Vector((0.0, 0.0, 0.045))
fv, ff, fa, fm = [], [], [], []


def add_petal(verts, faces, face_mats, angle, open_state):
    base = len(verts)
    ns = 7
    us = [-1.0, -0.55, 0.0, 0.55, 1.0]
    L = 0.56
    for i in range(ns + 1):
        s = i / ns
        for u in us:
            if open_state:
                # open, star-like five-petal bloom
                w = (math.sin(math.pi * s) ** 0.58) * (1.0 - 0.18 * s)
                wid = 0.365 * w
                radial = 0.035 + L * s
                th = angle + u * 0.065 * s
                z = 0.08 + 0.20 * s - 0.18 * s * s + 0.095 * (1.0 - u * u) * math.sin(math.pi * s)
                # slightly recurved tips: lift the centre crease a touch
                z += 0.028 * (1.0 - abs(u)) * s
            else:
                # closed furled bud: petals wrap around the centre and meet on top
                wshape = math.sin(math.pi * (0.06 + 0.87 * s))
                wid = 0.57
                th = angle + u * wid * (1.0 - 0.45 * s)
                radial = 0.055 + 0.155 * wshape + 0.025 * (1.0 - s)
                z = 0.015 + 0.535 * s + 0.045 * math.sin(math.pi * s)
            r = radial
            verts.append(Vector((math.cos(th) * r, math.sin(th) * r, z)))
            # local radial basis for closed state is implicit; anchors not used for this mesh
    for i in range(ns):
        row0 = base + i * len(us)
        row1 = base + (i + 1) * len(us)
        for j in range(len(us) - 1):
            a = row0 + j
            b = row0 + j + 1
            c = row1 + j + 1
            d = row1 + j
            faces.append((a, b, c, d))
            face_mats.append(0)


# 5 open petals, then their closed-bud positions are generated separately into fv_closed
for k in range(5):
    ang = TAU * k / 5.0 + 0.18
    add_petal(fv, ff, fm, ang, True)
closed_v = []
for k in range(5):
    ang = TAU * k / 5.0 + 0.18
    # use the same add_petal builder in a temporary list to get matching topology/order
    tmp_v, tmp_f, tmp_m = [], [], []
    add_petal(tmp_v, tmp_f, tmp_m, ang, False)
    closed_v.extend(tmp_v)
# sanity: closed_v has the same length as fv; if not, fall back to open positions
if len(closed_v) != len(fv):
    closed_v = [v.copy() for v in fv]

# flower centre: low yellow dome (same in both states)
center_v, center_f, _ = uv_sphere((0.0, 0.0, 0.115), 0.115, 0.115, 0.072, nu=18, nv=8)
cbase = len(fv)
fv.extend(center_v)
ff.extend([tuple(i + cbase for i in f) for f in center_f])
fm.extend([1] * len(center_f))
closed_v.extend(center_v)

# small green sepals around the base
for k in range(5):
    ang = TAU * k / 5.0 + 0.5
    r0, r1 = 0.055, 0.18
    a0 = ang - 0.36
    a1 = ang + 0.36
    base_i = len(fv)
    p0 = Vector((math.cos(a0) * r0, math.sin(a0) * r0, 0.04))
    p1 = Vector((math.cos(a1) * r0, math.sin(a1) * r0, 0.04))
    p2 = Vector((math.cos(ang) * r1, math.sin(ang) * r1, 0.08))
    fv.extend([p0, p1, p2])
    ff.append((base_i, base_i + 1, base_i + 2))
    fm.append(2)
    closed_v.extend([p0, p1, p2])

# --- 侧枝上也开几朵花（复用主花的形体，缩放到 0.55-0.68）---
_L0 = len(fv); _F0 = len(ff)
def _dup_flower(off, sc, rz, pslot=0):
    base = len(fv)
    cb, rb = math.cos(rz), math.sin(rz)
    for i in range(_L0):
        v = fv[i]; w = closed_v[i]
        fv.append(Vector((v.x * cb - v.y * rb, v.x * rb + v.y * cb, v.z)) * sc + off)
        closed_v.append(Vector((w.x * cb - w.y * rb, w.x * rb + w.y * cb, w.z)) * sc + off)
    for i in range(_F0):
        f = ff[i]
        ff.append(tuple(x + base for x in f)); fm.append(pslot if fm[i] == 0 else fm[i])

for _bt in _BRANCH_TIPS:
    if _bt[0] in ('B', 'C', 'D') and len(_bt) > 2:
        _sc = {'B': .68, 'C': .62, 'D': .55}[_bt[0]]
        _off = _bt[2] - FLOWER_LOC + Vector((0.0, 0.0, 0.06))
        _dup_flower(_off, _sc, _bt[1] * 0.7, {'B': 3, 'C': 4, 'D': 5}[_bt[0]])
        # 花梗：从枝梢连到花托，花不再凭空长
        _tipL = _bt[2] - FLOWER_LOC
        _pA = _tipL + Vector((0.0, 0.0, -0.02))
        _pB = _off + Vector((0.0, 0.0, 0.055 * _sc))
        _mid1 = (_pA * .66 + _pB * .34) + Vector((math.cos(_bt[1]) * .018, math.sin(_bt[1]) * .018, 0.0))
        _mid2 = (_pA * .33 + _pB * .67)
        _ppts = catmull_rom([_pA, _mid1, _mid2, _pB], 4)
        _prad = [0.020 * _sc / .68 * (1.0 - .55 * i / (len(_ppts) - 1)) for i in range(len(_ppts))]
        _n0 = len(fv); _nf0 = len(ff); _ta = []
        add_tube(fv, ff, _ta, _ppts, _prad, sides=6, anchor=_ppts[0])
        fm.extend([2] * (len(ff) - _nf0))
        closed_v.extend([v.copy() for v in fv[_n0:]])

ob_flower = mesh_object('Flower', closed_v, ff, [M_PETAL, M_FLOWER_CENTER, M_LEAF_HIGH, M_PETAL2, M_PETAL3, M_PETAL4], face_mats=fm,
                       smooth=True, origin=FLOWER_LOC)
ob_flower.shape_key_add(name='Basis')
sk_bloom = ob_flower.shape_key_add(name='Bloom')
for i, co in enumerate(fv):
    sk_bloom.data[i].co = Vector(co)
sk_bloom.value = 0.0
ob_flower['mr_part'] = 'flower'
ob_flower['mr_petal_mat'] = M_PETAL.name

# -----------------------------------------------------------------------------
# fruit: persimmon that sets on a side-branch flower instead of the main apex
# -----------------------------------------------------------------------------
# Branch B is the outward-reaching mid-height side branch (h=1.30).
# Its flower sits 0.06 above the tip; keep the same 0.02 stem offset the old
# apex fruit used relative to the main flower.
FRUIT_BRANCH_KEY = 'B'
FRUIT_TIP = next(bt[2] for bt in _BRANCH_TIPS if bt[0] == FRUIT_BRANCH_KEY)
FRUIT_LOC = FRUIT_TIP + Vector((0.0, 0.0, 0.06 + 0.02))

fruit_v, fruit_f, fc = uv_sphere((0.0, 0.0, 0.235), 0.275, 0.265, 0.300, nu=24, nv=14,
                                 profile=lambda z: 1.0 - 0.10 * max(0.0, z) + 0.035 * max(0.0, -z))
fruit_fm = [0] * len(fruit_f)
# --- 柿子形：扁圆 / 4 浅棱 / 顶窝 / 底部微凹 / 轻微不对称 ---
_fc0 = Vector((0.0, 0.0, 0.235))
for i, v in enumerate(fruit_v):
    nx = v.x / 0.275; ny = v.y / 0.265; nz = (v.z - 0.235) / 0.300
    th = math.atan2(ny, nx)
    g = 1.0 - 0.016 * math.cos(4.0 * th)
    nx *= g; ny *= g
    if nz > 0.30: nz = 0.30 + (nz - 0.30) * 0.74
    if nz < -0.30: nz = -0.30 + (nz + 0.30) * 0.74
    rr = math.hypot(nx, ny)
    if nz > 0.45: nz -= 0.085 * math.exp(-(rr * rr) / 0.09)
    if nz < -0.50: nz += 0.045 * math.exp(-(rr * rr) / 0.07)
    nx += 0.030 * math.sin(nz * 2.2 + 0.5)
    ny += 0.018 * math.cos(nz * 1.8 + 1.0)
    fruit_v[i] = Vector((nx * 0.290, ny * 0.290, 0.235 + nz * 0.290 * 0.95))
# 果实上的小籽（黄色小点，材质槽 1）
for _si in range(0):
    _sz = 0.18 + 0.55 * ((_si * .618) % 1)
    _sa = _si * 2.399
    _rr2 = 0.262 * math.sqrt(max(0.0, 1.0 - ((_sz - 0.235) / 0.30) ** 2))
    _c = Vector((math.cos(_sa) * _rr2 * 1.04, math.sin(_sa) * _rr2 * 1.04, _sz))
    _sb = len(fruit_v)
    for _dd in [(0,0,1),(0,0,-1),(1,0,0),(-1,0,0),(0,1,0),(0,-1,0)]:
        fruit_v.append(_c + Vector(_dd) * 0.010)
    for _ffi in [(2,0,4),(4,0,3),(3,0,5),(5,0,2),(2,4,1),(4,3,1),(3,5,1),(5,2,1)]:
        fruit_f.append((_sb + _ffi[0], _sb + _ffi[1], _sb + _ffi[2])); fruit_fm.append(1)
# ---- 柿蒂：4 片宽大革质萼片（与 hero 同形，缩放到果子尺寸 ~0.27） ----
_K = 0.27
_TOPZ = 0.235 + 0.815 * _K
for k in range(4):
    a0 = k * math.pi / 2.0 + 0.46
    NU, NV = 8, 4
    base_i = len(fruit_v)
    for i in range(NU + 1):
        s = i / NU
        r = (0.10 + s * 0.95) * _K
        w = 0.46 * (math.sin(math.pi * (0.10 + 0.86 * s)) ** 0.62) * (1.0 - 0.25 * s)
        w = max(0.01, w) * _K
        for j in range(NV + 1):
            u = (j / NV) * 2.0 - 1.0
            ang = a0 + u * (w / max(r, 0.12 * _K)) * 0.92
            rr = r * (1.0 + 0.05 * math.sin(s * 11.0 + k * 1.7) * abs(u))
            px, py = math.cos(ang) * rr, math.sin(ang) * rr
            zz = _TOPZ + (0.035 * math.sin(math.pi * min(1.0, s * 1.05)) - 0.22 * s ** 1.35 - 0.075 * u * u * (0.5 + s)) * _K
            fruit_v.append(Vector((px, py, zz)))
    for i in range(NU):
        for j in range(NV):
            a = base_i + i * (NV + 1) + j
            fruit_f.append((a, a + 1, a + NV + 2, a + NV + 1))
            fruit_fm.append(2)

# ---- 短粗木果柄 ----
_stem_base = len(fruit_v)
_stem_rings = 6
for i in range(_stem_rings + 1):
    tt = i / _stem_rings
    r = (0.075 * (1.0 - 0.30 * tt) + 0.006) * _K
    cx = (0.075 * tt * tt + 0.02 * math.sin(tt * 7.0)) * _K
    cy = 0.035 * tt * _K
    cz = _TOPZ + tt * 0.50 * _K
    for j in range(10):
        an = j / 10 * TAU
        fruit_v.append(Vector((cx + math.cos(an) * r, cy + math.sin(an) * r, cz)))
for i in range(_stem_rings):
    for j in range(10):
        a = _stem_base + i * 10 + j
        b = _stem_base + i * 10 + (j + 1) % 10
        fruit_f.append((a, b, b + 10, a + 10))
        fruit_fm.append(3)

# Basis: tiny berry at the flower centre; Grow target: the full fruit
fruit_center_local = Vector((0.0, 0.0, 0.235))
fruit_base = []
for v in fruit_v:
    fruit_base.append(fruit_center_local + (v - fruit_center_local) * 0.025)
ob_fruit = mesh_object('Fruit', fruit_base, fruit_f, [M_FRUIT, M_FRUIT_BLUSH, M_LEAF_HIGH, M_STEM, M_CALYX], face_mats=fruit_fm,
                       smooth=True, origin=FRUIT_LOC, do_recalc=False)
ob_fruit['mr_attach'] = 'Branch_' + FRUIT_BRANCH_KEY
ob_fruit.shape_key_add(name='Basis')
sk_fruit = ob_fruit.shape_key_add(name='Grow')
for i, co in enumerate(fruit_v):
    sk_fruit.data[i].co = Vector(co)
sk_fruit.value = 0.0
ob_fruit['mr_part'] = 'fruit'

# ---- two more persimmons on the other side-branch flowers, deliberately smaller ----
# Each keeps the same Grow morph and branch-flower offset, scaled about its own
# branch-tip origin so the different fruit sizes do not move the attachment.
FRUIT_SIZES = {'C': 0.76, 'D': 0.60}
for _fr_key, _fr_size in FRUIT_SIZES.items():
    _bt = next(bt for bt in _BRANCH_TIPS if bt[0] == _fr_key)
    _loc = _bt[2] + Vector((0.0, 0.0, 0.06 + 0.02))
    _basis = [v * _fr_size for v in fruit_base]
    _grow = [v * _fr_size for v in fruit_v]
    _ob = mesh_object('Fruit_' + _fr_key, _basis, fruit_f,
                      [M_FRUIT, M_FRUIT_BLUSH, M_LEAF_HIGH, M_STEM, M_CALYX],
                      face_mats=fruit_fm, smooth=True, origin=_loc, do_recalc=False)
    _ob['mr_attach'] = 'Branch_' + _fr_key
    _ob.shape_key_add(name='Basis')
    _sk = _ob.shape_key_add(name='Grow')
    for _ji, _co in enumerate(_grow):
        _sk.data[_ji].co = Vector(_co)
    _sk.value = 0.0
    _ob['mr_part'] = 'fruit'


# -----------------------------------------------------------------------------
# scene metadata + export
# -----------------------------------------------------------------------------
scene['micro_realm'] = 'angiosperm'
labels = {
    'Root': 'taproot + lateral roots',
    'Stem': 'herbaceous stem',
    'Leaves_Cotyl': 'cotyledons',
    'Leaves_Low': 'lower true leaves',
    'Leaves_Mid': 'middle leaves',
    'Leaves_High': 'upper leaves',
    'Leaves_Top': 'bract leaves',
    'Flower': 'five-petal bloom -> fruit',
    'Fruit': 'persimmon on branch B',
    'Fruit_C': 'smaller persimmon on branch C', 'Fruit_D': 'smallest persimmon on branch D',
    'Seed': 'seed coat',
    'Branch_A': 'secondary stem branch A', 'Branch_B': 'secondary stem branch B',
    'Branch_C': 'secondary stem branch C', 'Branch_D': 'secondary stem branch D',
    'BranchLeaves_A': 'branch leaves A', 'BranchLeaves_B': 'branch leaves B',
    'BranchLeaves_C': 'branch leaves C', 'BranchLeaves_D': 'branch leaves D',
}
for name, lab in labels.items():
    ob = bpy.data.objects.get(name)
    if ob:
        ob['mr_label'] = lab

# select only our meshes
for ob in list(bpy.data.objects):
    ob.select_set(False)
for ob in bpy.data.objects:
    if ob.type == 'MESH':
        ob.select_set(True)
        if bpy.context.view_layer.objects.active is None:
            bpy.context.view_layer.objects.active = ob
if bpy.context.view_layer.objects.active is None:
    for ob in bpy.data.objects:
        if ob.type == 'MESH':
            bpy.context.view_layer.objects.active = ob
            break

try:
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
except Exception as e:
    print('BLEND SAVE WARN', e)

kwargs = dict(
    filepath=OUT_GLB, export_format='GLB', use_selection=True,
    export_apply=False, export_yup=True, export_animations=False,
    export_morph=True, export_morph_normal=True, export_morph_tangent=False,
    export_materials='EXPORT', export_cameras=False, export_lights=False,
)
try:
    bpy.ops.export_scene.gltf(**kwargs)
except TypeError as e:
    print('GLTF OPTION WARN', e)
    # drop options that may not exist in this Blender build
    for key in ('export_morph', 'export_morph_normal', 'export_morph_tangent'):
        kwargs.pop(key, None)
    bpy.ops.export_scene.gltf(**kwargs)

print('EXPORTED', OUT_GLB)
print('OBJECTS', [(o.name, len(o.data.vertices) if o.type == 'MESH' else 0, [k.name for k in o.data.shape_keys.key_blocks] if o.type == 'MESH' and o.data.shape_keys else []) for o in bpy.data.objects if o.type == 'MESH'])
