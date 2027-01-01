# -*- coding: utf-8 -*-
"""Blender 5.3 hero study of the micro-realm fruit (juicy berry).

Run:
  blender --background --factory-startup --python tools/blender_fruit_hero.py

- UV Sphere -> broken silhouette, stem cavity (top), slight bottom dimple, lumps, asymmetry
- separate pedicel (fruit stalk)
- Principled BSDF + SSS (warm red radius), noise+ramp colour, voronoi pores, bump
- soft large key, low fill, strong back/rim light to light up translucency
- Cycles, denoise, 192 samples, 1920x1080 PNG
"""
import bpy
import math
import random

OUT = r'D:\AI输出\2027-01-01_微观世界果实\fruit_hero.png'
BLEND = r'D:\AI输出\2027-01-01_微观世界果实\fruit_hero.blend'

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
random.seed(7)

# ---------------------------------------------------------------- geometry ---
bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=80, radius=1.0)
fruit = bpy.context.active_object
fruit.name = 'Fruit'

for v in fruit.data.vertices:
    x, y, z = v.co
    # base ellipsoid (a bit wider than tall)
    x *= 0.97; y *= 0.94; z *= 1.01
    # slight asymmetry / lean
    x += 0.055 * math.sin(z * 1.9 + 0.4)
    y += 0.035 * math.cos(z * 1.6 + 0.9)
    # bottom dimple
    rr = math.hypot(x, y)
    if z < -0.55:
        z += 0.10 * math.exp(-(rr * rr) / 0.035 - max(0.0, (-z - 0.55)) * 1.2)
    # top stem cavity
    if z > 0.45:
        z -= 0.30 * math.exp(-(rr * rr) / 0.085)
    # surface lumps (deterministic noise look)
    lump = (0.020 * math.sin(x * 6.3 + 1.2) * math.sin(z * 5.1 + 0.4)
            + 0.016 * math.sin(y * 7.7 + 2.1) * math.sin((x + z) * 4.3)
            + 0.010 * math.sin((x + y) * 11.0))
    k = 1.0 + lump
    x *= k; y *= k; z *= k * 0.997
    v.co = (x, y, z)
fruit.data.update()
for p in fruit.data.polygons:
    p.use_smooth = True
sub = fruit.modifiers.new('Subdivision', 'SUBSURF'); sub.levels = 1; sub.render_levels = 1

# ---- fruit stalk (pedicel) -------------------------------------------------
bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.052, depth=0.55, location=(0, 0, 1.02))
stem = bpy.context.active_object
stem.name = 'Pedicel'
for v in stem.data.vertices:
    t = (v.co.z + 0.275) / 0.55          # 0 base .. 1 top
    v.co.x += 0.10 * t * t               # gentle bend
    v.co.y += 0.04 * t
    r = math.hypot(v.co.x, v.co.y)
    v.co.x *= 1.0 - 0.28 * t             # taper
    v.co.y *= 1.0 - 0.28 * t
stem.data.update()
bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=12, radius=0.065, location=(0.10, 0.04, 1.30))
knob = bpy.context.active_object
knob.scale = (1.0, 1.0, 0.55)
for p in stem.data.polygons: p.use_smooth = True

# --------------------------------------------------------------- materials ---
# fruit skin: Principled + SSS + procedural color spots / pores / bump
mat = bpy.data.materials.new('BerrySkin'); mat.use_nodes = True
nt = mat.node_tree; N = nt.nodes; L = nt.links
bsdf = N.get('Principled BSDF')

bsdf.inputs['Subsurface Weight'].default_value = 0.60
bsdf.inputs['Subsurface Radius'].default_value = (1.0, 0.28, 0.13)   # warm red
if 'Subsurface Scale' in bsdf.inputs: bsdf.inputs['Subsurface Scale'].default_value = 0.55
if 'Subsurface Anisotropy' in bsdf.inputs: bsdf.inputs['Subsurface Anisotropy'].default_value = 0.2

# base colour: noise -> ramp (natural un-even red / orange / dark plum)
tc = N.new('ShaderNodeTexCoord'); tc.location = (-1100, 200)
n1 = N.new('ShaderNodeTexNoise'); n1.location = (-900, 280)
n1.inputs['Scale'].default_value = 2.2
n1.inputs['Detail'].default_value = 6.0
n1.inputs['Roughness'].default_value = 0.62
L.new(tc.outputs['Generated'], n1.inputs['Vector'])
ramp = N.new('ShaderNodeValToRGB'); ramp.location = (-650, 280)
cr = ramp.color_ramp
cr.elements[0].position = 0.30; cr.elements[0].color = (0.085, 0.006, 0.012, 1)
cr.elements[1].position = 0.78; cr.elements[1].color = (0.72, 0.14, 0.025, 1)
e = cr.elements.new(0.55); e.color = (0.42, 0.022, 0.018, 1)
e2 = cr.elements.new(0.66); e2.color = (0.80, 0.30, 0.08, 1)
L.new(n1.outputs['Fac'], ramp.inputs['Fac'])

# tiny dark spots (voronoi F1) mix into colour
vor = N.new('ShaderNodeTexVoronoi'); vor.location = (-900, -20)
vor.feature = 'F1'; vor.inputs['Scale'].default_value = 34.0
L.new(tc.outputs['Generated'], vor.inputs['Vector'])
spot = N.new('ShaderNodeMapRange'); spot.location = (-650, -20)
spot.inputs['From Min'].default_value = 0.06; spot.inputs['From Max'].default_value = 0.19
spot.inputs['To Min'].default_value = 0.0; spot.inputs['To Max'].default_value = 1.0
L.new(vor.outputs['Distance'], spot.inputs['Value'])
mix = N.new('ShaderNodeMixRGB'); mix.blend_type = 'MIX'; mix.location = (-400, 200)
mix.inputs['Color1'].default_value = (1, 1, 1, 1)
mix.inputs['Color2'].default_value = (0.22, 0.02, 0.02, 1)
L.new(ramp.outputs['Color'], mix.inputs['Color1'])
L.new(spot.outputs['Result'], mix.inputs['Fac'])
L.new(mix.outputs['Color'], bsdf.inputs['Base Color'])

# roughness: 0.45 - 0.60 by another noise
n2 = N.new('ShaderNodeTexNoise'); n2.location = (-900, -320)
n2.inputs['Scale'].default_value = 11.0; n2.inputs['Detail'].default_value = 3.0
L.new(tc.outputs['Generated'], n2.inputs['Vector'])
rmap = N.new('ShaderNodeMapRange'); rmap.location = (-650, -320)
rmap.inputs['From Min'].default_value = 0.2; rmap.inputs['From Max'].default_value = 0.8
rmap.inputs['To Min'].default_value = 0.45; rmap.inputs['To Max'].default_value = 0.60
L.new(n2.outputs['Fac'], rmap.inputs['Value'])
L.new(rmap.outputs['Result'], bsdf.inputs['Roughness'])

# micro bump: voronoi pores + noise -> bump
v2 = N.new('ShaderNodeTexVoronoi'); v2.location = (-900, -620)
v2.feature = 'F1'; v2.inputs['Scale'].default_value = 90.0
L.new(tc.outputs['Generated'], v2.inputs['Vector'])
mixh = N.new('ShaderNodeMixRGB'); mixh.blend_type = 'ADD'; mixh.inputs['Fac'].default_value = 0.35
mixh.location = (-650, -620)
L.new(v2.outputs['Distance'], mixh.inputs['Color1'])
L.new(n1.outputs['Fac'], mixh.inputs['Color2'])
bump = N.new('ShaderNodeBump'); bump.location = (-420, -620)
bump.inputs['Strength'].default_value = 0.22
bump.inputs['Distance'].default_value = 0.02
L.new(mixh.outputs['Color'], bump.inputs['Height'])
L.new(bump.outputs['Normal'], bsdf.inputs['Normal'])

fruit.data.materials.append(mat)

# stem material: dry brown-green
sm = bpy.data.materials.new('Stem'); sm.use_nodes = True
sb = sm.node_tree.nodes.get('Principled BSDF')
sb.inputs['Base Color'].default_value = (0.20, 0.14, 0.05, 1)
sb.inputs['Roughness'].default_value = 0.8
stem.data.materials.append(sm); knob.data.materials.append(sm)

# ------------------------------------------------------------------ lights ---
def area(name, loc, rot, size, energy, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, 'AREA'); ld.shape = 'DISK'; ld.size = size
    ld.energy = energy; ld.color = color
    ob = bpy.data.objects.new(name, ld); ob.location = loc; ob.rotation_euler = rot
    scene.collection.objects.link(ob); return ob

key = area('Key', (-3.4, -3.0, 4.2), (math.radians(48), 0, math.radians(-48)), 4.5, 900, (1.0, 0.96, 0.90))
fill = area('Fill', (4.0, -2.0, 1.5), (math.radians(75), 0, math.radians(60)), 4.0, 60, (0.8, 0.9, 1.0))
rim = area('Rim', (1.0, 3.6, 2.6), (math.radians(-65), 0, math.radians(10)), 1.6, 1200, (1.0, 0.55, 0.35))
top = area('Top', (0.0, 0.6, 5.0), (0, 0, 0), 2.5, 200, (1.0, 0.9, 0.8))

# world dark warm
world = bpy.data.worlds.new('World'); world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.015, 0.012, 0.014, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.35
scene.world = world

# ground plane (soft shadow catcher, dark)
bpy.ops.mesh.primitive_plane_add(size=30, location=(0, 0, -1.06))
ground = bpy.context.active_object
gm = bpy.data.materials.new('Ground'); gm.use_nodes = True
gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.03, 0.026, 0.03, 1)
gm.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.5
ground.data.materials.append(gm)

# ------------------------------------------------------------------ camera ---
cam_d = bpy.data.cameras.new('Cam'); cam_d.lens = 55
cam = bpy.data.objects.new('Cam', cam_d); scene.collection.objects.link(cam)
cam.location = (0.35, -5.9, 1.55)
target = bpy.data.objects.new('Target', None); target.location = (0.02, 0.0, 0.05)
scene.collection.objects.link(target)
tc = cam.constraints.new('TRACK_TO'); tc.target = target; tc.track_axis = 'TRACK_NEGATIVE_Z'; tc.up_axis = 'UP_Y'
scene.camera = cam

# ------------------------------------------------------------------ render ---
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 192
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
scene.render.film_transparent = False
scene.render.filepath = OUT
scene.view_settings.view_transform = 'Filmic' if 'Filmic' in [i.identifier for i in bpy.types.ColorManagedViewSettings.bl_rna.properties['view_transform'].enum_items] else 'AgX'
try: scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception: pass

import os
os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.render.render(write_still=True)
print('RENDERED', OUT)
