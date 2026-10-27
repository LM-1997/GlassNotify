# GlassNotify「琉璃通知」应用图标 — Blender 无头渲染脚本
# 概念：琉璃封装——玻璃圆角方砖内嵌白色铃铛，背后深蓝辉光，真实折射
import bpy
import bmesh
import math
import os

OUT = os.environ.get('ICON_OUT', 'D:/AI相关/GlassNotify/resources/icon-512.png')

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------- 玻璃圆角方砖 ----------
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0))
tile = bpy.context.object
tile.name = 'tile'
tile.scale = (1.0, 0.24, 1.0)
bpy.ops.object.transform_apply(scale=True)
bev = tile.modifiers.new('bevel', 'BEVEL')
bev.width = 0.14
bev.segments = 7
sub = tile.modifiers.new('smooth', 'SUBSURF')
sub.levels = 2
for p in tile.data.polygons:
    p.use_smooth = True

# ---------- 铃铛（轮廓旋转成型） ----------
profile = [
    (0.00, 0.64),
    (0.10, 0.62),
    (0.13, 0.54),
    (0.21, 0.42),
    (0.31, 0.26),
    (0.37, 0.10),
    (0.39, 0.00),
    (0.35, -0.03),
    (0.31, 0.01),
    (0.27, 0.07),
    (0.00, 0.09),
]
mesh = bpy.data.meshes.new('bell_profile')
bm = bmesh.new()
verts = [bm.verts.new((x, 0.0, y)) for (x, y) in profile]
for i in range(len(verts) - 1):
    bm.edges.new((verts[i], verts[i + 1]))
bm.to_mesh(mesh)
bm.free()
bell = bpy.data.objects.new('bell', mesh)
bpy.context.collection.objects.link(bell)
scr = bell.modifiers.new('screw', 'SCREW')
scr.angle = math.radians(360)
scr.steps = 56
scr.axis = 'Z'
bell.scale = (1.15, 1.15, 1.15)
bpy.ops.object.transform_apply(object=bell, scale=True) if False else None
# smooth shading（通过 subsurf）
bsub = bell.modifiers.new('smooth', 'SUBSURF')
bsub.levels = 2

# 铃锤
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.10, location=(0, 0, -0.10))
clapper = bpy.context.object
clapper.name = 'clapper'

# ---------- 背景辉光板 ----------
bpy.ops.mesh.primitive_plane_add(size=1.34, location=(0, 0.62, 0))
bg = bpy.context.object
bg.name = 'backdrop'

# ---------- 材质 ----------
def make_mat(name, base, rough, transmission=0.0, emission=0.0, ior=1.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bs = m.node_tree.nodes['Principled BSDF']
    bs.inputs['Base Color'].default_value = (*base, 1.0)
    bs.inputs['Roughness'].default_value = rough
    if 'Transmission Weight' in bs.inputs:
        bs.inputs['Transmission Weight'].default_value = transmission
    bs.inputs['IOR'].default_value = ior
    if emission > 0:
        bs.inputs['Emission Color'].default_value = (*base, 1.0)
        bs.inputs['Emission Strength'].default_value = emission
    return m

glass = make_mat('glass', (0.80, 0.89, 1.0), 0.06, transmission=1.0)
bell_mat = make_mat('bell', (0.96, 0.98, 1.0), 0.35, emission=0.30)
bg_mat = make_mat('bg', (0.07, 0.20, 0.52), 1.0, emission=1.8)

tile.data.materials.append(glass)
bell.data.materials.append(bell_mat)
clapper.data.materials.append(bell_mat)
bg.data.materials.append(bg_mat)

# ---------- 灯光 ----------
def area_light(name, loc, size, energy, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.size = size
    ld.energy = energy
    ld.color = color
    ob = bpy.data.objects.new(name, ld)
    bpy.context.collection.objects.link(ob)
    ob.location = loc
    return ob

area_light('key', (-2.6, -3.2, 2.6), 3.0, 320)
area_light('fill', (2.6, -2.4, -1.2), 2.0, 90, (0.62, 0.72, 1.0))
area_light('rim', (0.4, 2.8, 2.2), 2.0, 260)

# 世界环境（微弱深蓝）
world = bpy.data.worlds.new('world')
scene.world = world
world.use_nodes = True
bg_node = world.node_tree.nodes['Background']
bg_node.inputs['Color'].default_value = (0.02, 0.04, 0.10, 1.0)
bg_node.inputs['Strength'].default_value = 0.35

# ---------- 相机（正交正视） ----------
cam_data = bpy.data.cameras.new('cam')
cam_data.type = 'ORTHO'
cam_data.ortho_scale = 1.62
cam = bpy.data.objects.new('cam', cam_data)
bpy.context.collection.objects.link(cam)
cam.location = (0, -4.2, 0.02)
cam.rotation_euler = (math.radians(90), 0, 0)
scene.camera = cam

# ---------- 渲染设置 ----------
scene.render.engine = 'CYCLES'
scene.cycles.samples = 128
scene.cycles.use_denoising = True
scene.render.resolution_x = 512
scene.render.resolution_y = 512
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = OUT

bpy.ops.render.render(write_still=True)
print('ICON_RENDERED:', OUT)
