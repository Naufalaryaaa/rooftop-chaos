import math
import os
import random
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

OUT_DIR = r"X:\SOLOPROJECT\rooftop-sumo\blender\out"
GLB_DIR = r"X:\SOLOPROJECT\rooftop-sumo\public\models"
SUMO_BLEND = os.path.join(OUT_DIR, "sumo_fighter.blend")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(GLB_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ensure_collection(name, parent=None):
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def link_to(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def hex_srgb(h):
    h = h.lstrip('#')
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def srgb_to_linear(c):
    def ch(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (ch(c[0]), ch(c[1]), ch(c[2]), 1.0)


def shade_smooth(obj):
    if obj.type != 'MESH':
        return
    m = obj.data
    m.polygons.foreach_set('use_smooth', [True] * len(m.polygons))
    m.update()


def add_bevel(obj, width=0.025, segments=2, smooth=True):
    bev = obj.modifiers.new("Bevel", 'BEVEL')
    bev.width = width
    bev.segments = segments
    bev.limit_method = 'ANGLE'
    bev.angle_limit = math.radians(32)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=bev.name)
    if smooth:
        shade_smooth(obj)
    return obj


def make_weathered_concrete_mat(name, base_hex="#8f8d88", grime_hex="#5b5954", rough_base=0.84, puddle_amt=0.0):
    """Multi-scale realistic weathered poured concrete with rain streaks, AO grime, grit bump & optional damp patches."""
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Specular IOR Level'].default_value = 0.45

    tc = nt.nodes.new('ShaderNodeTexCoord')

    # Large-scale weathering blotches
    n_big = nt.nodes.new('ShaderNodeTexNoise')
    n_big.inputs['Scale'].default_value = 0.24
    n_big.inputs['Detail'].default_value = 6.0
    n_big.inputs['Roughness'].default_value = 0.65

    # Medium aggregate & mottled plaster
    n_med = nt.nodes.new('ShaderNodeTexNoise')
    n_med.inputs['Scale'].default_value = 2.8
    n_med.inputs['Detail'].default_value = 7.0
    n_med.inputs['Roughness'].default_value = 0.72

    # Fine micro-grit bump
    n_fine = nt.nodes.new('ShaderNodeTexNoise')
    n_fine.inputs['Scale'].default_value = 26.0
    n_fine.inputs['Detail'].default_value = 6.0
    n_fine.inputs['Roughness'].default_value = 0.75

    # Blend weathering blotches into concrete tone
    mix_noise = nt.nodes.new('ShaderNodeMix')
    mix_noise.data_type = 'FLOAT'
    mix_noise.inputs['Factor'].default_value = 0.42

    col_mix = nt.nodes.new('ShaderNodeMix')
    col_mix.data_type = 'RGBA'
    col_mix.inputs[6].default_value = srgb_to_linear(hex_srgb(base_hex))
    col_mix.inputs[7].default_value = srgb_to_linear(hex_srgb(grime_hex))

    # Realistic corner/wall-base AO dirt!
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 0.85
    ao_ramp = nt.nodes.new('ShaderNodeValToRGB')
    ao_ramp.color_ramp.elements[0].position = 0.08
    ao_ramp.color_ramp.elements[0].color = (0.45, 0.44, 0.42, 1.0)
    ao_ramp.color_ramp.elements[1].position = 0.80
    ao_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    mix_ao = nt.nodes.new('ShaderNodeMix')
    mix_ao.data_type = 'RGBA'
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs['Factor'].default_value = 0.82

    # Roughness variation (and optional subtle damp rain patches on concrete floor!)
    r_ramp = nt.nodes.new('ShaderNodeValToRGB')
    if puddle_amt > 0.01:
        r_ramp.color_ramp.elements[0].position = 0.28
        r_ramp.color_ramp.elements[0].color = (0.28, 0.28, 0.28, 1.0)
        e_mid = r_ramp.color_ramp.elements.new(0.42)
        e_mid.color = (rough_base - 0.12, rough_base - 0.12, rough_base - 0.12, 1.0)
        r_ramp.color_ramp.elements[-1].position = 0.75
        r_ramp.color_ramp.elements[-1].color = (min(0.96, rough_base + 0.08), min(0.96, rough_base + 0.08), min(0.96, rough_base + 0.08), 1.0)
    else:
        r_ramp.color_ramp.elements[0].position = 0.25
        r_ramp.color_ramp.elements[0].color = (max(0.55, rough_base - 0.12), max(0.55, rough_base - 0.12), max(0.55, rough_base - 0.12), 1.0)
        r_ramp.color_ramp.elements[1].position = 0.80
        r_ramp.color_ramp.elements[1].color = (min(0.98, rough_base + 0.10), min(0.98, rough_base + 0.10), min(0.98, rough_base + 0.10), 1.0)

    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = 0.22
    bp.inputs['Distance'].default_value = 0.015

    nt.links.new(tc.outputs['Object'], n_big.inputs['Vector'])
    nt.links.new(tc.outputs['Object'], n_med.inputs['Vector'])
    nt.links.new(tc.outputs['Object'], n_fine.inputs['Vector'])
    nt.links.new(n_big.outputs['Fac'], mix_noise.inputs[2])
    nt.links.new(n_med.outputs['Fac'], mix_noise.inputs[3])
    nt.links.new(mix_noise.outputs[0], col_mix.inputs['Factor'])
    nt.links.new(col_mix.outputs[2], mix_ao.inputs[6])
    nt.links.new(ao.outputs['AO'], ao_ramp.inputs['Fac'])
    nt.links.new(ao_ramp.outputs['Color'], mix_ao.inputs[7])
    nt.links.new(mix_ao.outputs[2], bsdf.inputs['Base Color'])

    nt.links.new(n_big.outputs['Fac'], r_ramp.inputs['Fac'])
    nt.links.new(r_ramp.outputs['Color'], bsdf.inputs['Roughness'])

    nt.links.new(n_fine.outputs['Fac'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_metal_mat(name, hex_color, roughness=0.42, metallic=0.82, rust_hex=None):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = metallic

    tc = nt.nodes.new('ShaderNodeTexCoord')
    ns = nt.nodes.new('ShaderNodeTexNoise')
    ns.inputs['Scale'].default_value = 8.0
    ns.inputs['Detail'].default_value = 6.0

    col_base = srgb_to_linear(hex_srgb(hex_color))
    col_alt = srgb_to_linear(hex_srgb(rust_hex)) if rust_hex else (col_base[0] * 0.65, col_base[1] * 0.65, col_base[2] * 0.65, 1.0)

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.45
    ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp.color_ramp.elements[1].position = 0.78
    ramp.color_ramp.elements[1].color = (0.55 if rust_hex else 0.35, 0.55 if rust_hex else 0.35, 0.55 if rust_hex else 0.35, 1.0)

    cmix = nt.nodes.new('ShaderNodeMix')
    cmix.data_type = 'RGBA'
    cmix.inputs[6].default_value = col_base
    cmix.inputs[7].default_value = col_alt

    rmap = nt.nodes.new('ShaderNodeMapRange')
    rmap.inputs['To Min'].default_value = max(0.18, roughness - 0.12)
    rmap.inputs['To Max'].default_value = min(0.88, roughness + 0.18)

    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = 0.10
    bp.inputs['Distance'].default_value = 0.008

    nt.links.new(tc.outputs['Object'], ns.inputs['Vector'])
    nt.links.new(ns.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], cmix.inputs['Factor'])
    nt.links.new(cmix.outputs[2], bsdf.inputs['Base Color'])
    nt.links.new(ns.outputs['Fac'], rmap.inputs['Value'])
    nt.links.new(rmap.outputs['Result'], bsdf.inputs['Roughness'])
    nt.links.new(ns.outputs['Fac'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_building_window_mat(name, wall_hex, glass_hex="#273848", lit_hex="#ffd294"):
    """Realistic apartment facade with procedural brick-grid windows & reflective dark glass!"""
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')

    tc = nt.nodes.new('ShaderNodeTexCoord')
    # Map world XY+Z into crisp facade window grid
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    add_xy = nt.nodes.new('ShaderNodeMath')
    add_xy.operation = 'ADD'
    comb = nt.nodes.new('ShaderNodeCombineXYZ')

    brick = nt.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.0
    brick.inputs['Scale'].default_value = 0.34
    brick.inputs['Mortar Size'].default_value = 0.13
    brick.inputs['Mortar Smooth'].default_value = 0.02
    brick.inputs['Brick Width'].default_value = 0.65
    brick.inputs['Row Height'].default_value = 0.92
    # Brick = glass window pane, Mortar = concrete wall piers & floor slabs!
    brick.inputs['Color1'].default_value = srgb_to_linear(hex_srgb(glass_hex))
    brick.inputs['Color2'].default_value = srgb_to_linear(hex_srgb("#374d61"))
    brick.inputs['Mortar'].default_value = srgb_to_linear(hex_srgb(wall_hex))

    # Roughness: 0.08 on glass, 0.88 on concrete wall
    r_mix = nt.nodes.new('ShaderNodeMix')
    r_mix.data_type = 'FLOAT'
    r_mix.inputs[2].default_value = 0.08
    r_mix.inputs[3].default_value = 0.88

    # Subtle recessed window bump
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = 0.35
    bp.inputs['Distance'].default_value = 0.06

    nt.links.new(tc.outputs['Object'], sep.inputs['Vector'])
    nt.links.new(sep.outputs['X'], add_xy.inputs[0])
    nt.links.new(sep.outputs['Y'], add_xy.inputs[1])
    nt.links.new(add_xy.outputs['Value'], comb.inputs['X'])
    nt.links.new(sep.outputs['Z'], comb.inputs['Y'])
    nt.links.new(comb.outputs['Vector'], brick.inputs['Vector'])

    nt.links.new(brick.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(brick.outputs['Fac'], r_mix.inputs['Factor'])
    nt.links.new(r_mix.outputs[0], bsdf.inputs['Roughness'])
    nt.links.new(brick.outputs['Fac'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_simple_mat(name, hex_color, roughness=0.65, metallic=0.0, coat=0.0, emission=None, em_str=0.0, alpha=1.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = srgb_to_linear(hex_srgb(hex_color))
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Coat Weight'].default_value = coat
    if emission and em_str > 0:
        bsdf.inputs['Emission Color'].default_value = srgb_to_linear(hex_srgb(emission))
        bsdf.inputs['Emission Strength'].default_value = em_str
    if alpha < 1.0:
        bsdf.inputs['Alpha'].default_value = alpha
    return mat


def make_box(name, size, loc, mat, col, parent=None, rot=(0, 0, 0), bevel=0.02, bevel_segs=2):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = Vector(size)
    bpy.ops.object.transform_apply(scale=True)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=bevel_segs)
    obj.data.materials.append(mat)
    link_to(obj, col)
    if parent:
        bpy.context.view_layer.update()
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def make_cyl(name, radius, depth, loc, mat, col, parent=None, rot=(0, 0, 0), verts=22, bevel=0.008):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    else:
        shade_smooth(obj)
    obj.data.materials.append(mat)
    link_to(obj, col)
    if parent:
        bpy.context.view_layer.update()
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def make_lathe(name, profile_rz, segments, loc, mat, col, parent=None, rot=(0, 0, 0), close_bottom=True, close_top=True):
    bm = bmesh.new()
    rings = []
    for r, z in profile_rz:
        ring = []
        for s in range(segments):
            a = (s / segments) * math.pi * 2.0
            ring.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    if close_bottom and profile_rz[0][0] > 1e-4:
        cb = bm.verts.new((0, 0, profile_rz[0][1]))
        for s in range(segments):
            bm.faces.new((rings[0][(s + 1) % segments], rings[0][s], cb))
    if close_top and profile_rz[-1][0] > 1e-4:
        ct = bm.verts.new((0, 0, profile_rz[-1][1]))
        for s in range(segments):
            bm.faces.new((rings[-1][s], rings[-1][(s + 1) % segments], ct))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name + "_M")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    obj.rotation_euler = Euler(rot, 'XYZ')
    shade_smooth(obj)
    obj.data.materials.append(mat)
    col.objects.link(obj)
    if parent:
        bpy.context.view_layer.update()
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def make_tube(name, points, radius, mat, col, parent=None, bevel_res=5):
    cd = bpy.data.curves.new(name + "_C", type='CURVE')
    cd.dimensions = '3D'
    cd.bevel_depth = radius
    cd.bevel_resolution = bevel_res
    cd.use_fill_caps = True
    sp = cd.splines.new('POLY')
    sp.points.add(len(points) - 1)
    for i, p in enumerate(points):
        sp.points[i].co = (p[0], p[1], p[2], 1.0)
    obj = bpy.data.objects.new(name, cd)
    col.objects.link(obj)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target='MESH')
    obj = bpy.context.active_object
    obj.name = name
    shade_smooth(obj)
    obj.data.materials.append(mat)
    if parent:
        bpy.context.view_layer.update()
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def build_palette():
    return dict(
        roof_floor=make_weathered_concrete_mat("Mat_RoofFloor", "#93908a", "#5f5c57", rough_base=0.84, puddle_amt=0.35),
        concrete_wall=make_weathered_concrete_mat("Mat_ConcreteWall", "#b8b0a4", "#777066", rough_base=0.88),
        concrete_dark=make_weathered_concrete_mat("Mat_ConcreteDark", "#6e6b66", "#464440", rough_base=0.90),
        concrete_coping=make_weathered_concrete_mat("Mat_ConcreteCoping", "#c5beb4", "#8a847c", rough_base=0.82),
        gravel=make_weathered_concrete_mat("Mat_GravelStrip", "#6b6660", "#494540", rough_base=0.95),
        seam_tar=make_simple_mat("Mat_ExpansionSeam", "#3a3836", roughness=0.92),
        steel_galv=make_metal_mat("Mat_SteelGalv", "#9ea4aa", roughness=0.42, metallic=0.82, rust_hex="#73533d"),
        steel_dark=make_metal_mat("Mat_SteelDark", "#3a3f46", roughness=0.46, metallic=0.78, rust_hex="#5c3e2c"),
        duct_metal=make_metal_mat("Mat_DuctMetal", "#b4b9be", roughness=0.36, metallic=0.88),
        door_steel=make_metal_mat("Mat_DoorSteel", "#4d5963", roughness=0.48, metallic=0.55, rust_hex="#694a38"),
        tank_steel=make_metal_mat("Mat_TankBlueReal", "#3d6e8f", roughness=0.44, metallic=0.32, rust_hex="#4f5452"),
        hvac_paint=make_weathered_concrete_mat("Mat_HVACPaint", "#c7c4bc", "#85827a", rough_base=0.62),
        copper=make_metal_mat("Mat_Copper", "#9e6644", roughness=0.38, metallic=0.85),
        valve_red=make_metal_mat("Mat_ValveRed", "#a8332c", roughness=0.42, metallic=0.45),
        hazard_yellow=make_weathered_concrete_mat("Mat_HazardYellow", "#c99a2e", "#87651c", rough_base=0.78),
        wood_pallet=make_weathered_concrete_mat("Mat_WoodPallet", "#997652", "#634b33", rough_base=0.88),
        crate_blue=make_simple_mat("Mat_CrateBlue", "#3d5e7a", roughness=0.52),
        terracotta=make_weathered_concrete_mat("Mat_Terracotta", "#a85c43", "#733c2a", rough_base=0.82),
        foliage_dark=make_simple_mat("Mat_FoliageDark", "#3d5e37", roughness=0.62),
        foliage_mid=make_simple_mat("Mat_FoliageMid", "#557a46", roughness=0.58),
        skylight_glass=make_simple_mat("Mat_SkylightGlass", "#263c44", roughness=0.06, metallic=0.15, coat=1.0),
        bulb_warm=make_simple_mat("Mat_BulbWarm", "#ffefd0", roughness=0.12, emission="#ffbe63", em_str=8.0),
        cone_orange=make_simple_mat("Mat_ConeOrange", "#d95724", roughness=0.44, coat=0.2),
        cone_white=make_simple_mat("Mat_ConeWhite", "#e4e2dc", roughness=0.40),
        cloth_denim=make_weathered_concrete_mat("Mat_ClothDenim", "#46586e", "#2d3948", rough_base=0.90),
        cloth_olive=make_weathered_concrete_mat("Mat_ClothOlive", "#636b54", "#434938", rough_base=0.90),
        cloth_cream=make_weathered_concrete_mat("Mat_ClothCream", "#cfc8bc", "#9c958a", rough_base=0.90),
        # Apartment exterior facades (building beneath + realistic urban neighborhood!)
        apt_hero_facade=make_building_window_mat("Mat_HeroAptFacade", "#b2a799", "#243544"),
        apt_bldg_a=make_building_window_mat("Mat_UrbanBldgA", "#aba398", "#273746"),
        apt_bldg_b=make_building_window_mat("Mat_UrbanBldgB", "#8f7a70", "#222f3c"),
        apt_bldg_c=make_building_window_mat("Mat_UrbanBldgC", "#8e969c", "#243442"),
        apt_bldg_d=make_building_window_mat("Mat_UrbanBldgD", "#c4b6a4", "#283948"),
    )


def build_chainlink_section(name, p0, p1, height, pal, col, parent):
    """Realistic galvanized chain-link safety fence section with steel posts, rails & fine wire mesh."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    span = (v1 - v0).length
    mid = (v0 + v1) * 0.5
    yaw = math.atan2(v1.y - v0.y, v1.x - v0.x)

    # Posts & top/bottom rails
    num_posts = max(2, int(span / 2.6) + 1)
    for i in range(num_posts):
        t = i / (num_posts - 1)
        pp = v0.lerp(v1, t)
        make_cyl(f"{name}_Post_{i}", 0.032, height, (pp.x, pp.y, pp.z + height * 0.5), pal['steel_galv'], col, parent, verts=10, bevel=0.004)
    make_tube(f"{name}_TopRail", [(v0.x, v0.y, v0.z + height - 0.04), (v1.x, v1.y, v1.z + height - 0.04)], 0.024, pal['steel_galv'], col, parent, bevel_res=3)
    make_tube(f"{name}_MidRail", [(v0.x, v0.y, v0.z + height * 0.5), (v1.x, v1.y, v1.z + height * 0.5)], 0.014, pal['steel_galv'], col, parent, bevel_res=3)

    # Fine diagonal wire lattice (clean low-poly cross bars!)
    steps = max(4, int(span / 0.42))
    bm = bmesh.new()
    for i in range(steps):
        t0 = i / steps
        t1 = min(1.0, (i + 1.4) / steps)
        # Diagonal up-right & down-right wire strips
        for za, zb in [(0.08, height - 0.06), (height - 0.06, 0.08)]:
            a = v0.lerp(v1, t0) + Vector((0, 0, za))
            b = v0.lerp(v1, t1) + Vector((0, 0, zb))
            d = (b - a).normalized()
            side = d.cross(Vector((0, 0, 1)))
            if side.length < 0.01:
                side = Vector((1, 0, 0))
            side = side.normalized() * 0.007
            up_o = Vector((0, 0, 0.007))
            va = bm.verts.new(a - up_o)
            vb = bm.verts.new(a + up_o)
            vc = bm.verts.new(b + up_o)
            vd = bm.verts.new(b - up_o)
            bm.faces.new((va, vb, vc, vd))
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    wire = bpy.data.objects.new(name + "_Wire", mesh)
    wire.data.materials.append(pal['steel_dark'])
    col.objects.link(wire)
    bpy.context.view_layer.update()
    wire.parent = parent
    wire.matrix_parent_inverse = parent.matrix_world.inverted()


def build_realistic_shrub_planter(name, loc, size_xy, pal, col, parent):
    """Concrete rooftop planter trough with realistic layered urban foliage."""
    x, y, z = loc
    w, d = size_xy
    make_box(f"{name}_Box", (w, d, 0.56), (x, y, z + 0.28), pal['concrete_wall'], col, parent, bevel=0.025)
    make_box(f"{name}_Rim", (w + 0.08, d + 0.08, 0.08), (x, y, z + 0.58), pal['concrete_coping'], col, parent, bevel=0.018)
    make_box(f"{name}_Soil", (w - 0.14, d - 0.14, 0.08), (x, y, z + 0.53), pal['gravel'], col, parent, bevel=0.01)

    # Realistic sculpted architectural ornamental grass / agave blade rosettes (zero green balls!)
    rng = random.Random(int(abs(x * 13 + y * 7)) + 42)
    clumps = 3
    for ci in range(clumps):
        cy = y + (ci - 1) * (d * 0.30)
        cx = x + rng.uniform(-0.12, 0.12)
        for bi in range(11):
            ang = (bi / 11.0) * math.pi * 2.0 + rng.uniform(-0.2, 0.2)
            blen = rng.uniform(0.36, 0.62)
            bw = rng.uniform(0.065, 0.105)
            arch = rng.uniform(0.12, 0.24)
            bm = bmesh.new()
            bmesh.ops.create_grid(bm, x_segments=2, y_segments=5, size=0.5)
            for v in bm.verts:
                u = max(0.0, min(1.0, v.co.y + 0.5))
                s = max(-1.0, min(1.0, v.co.x * 2.0))
                wp = math.sin(u * math.pi) ** 0.55 * (1.0 - 0.5 * u)
                v.co = Vector((s * bw * 0.5 * wp, u * blen, math.sin(u * math.pi) * arch - (u ** 2.2) * arch * 0.65))
            bm_m = bpy.data.meshes.new(f"{name}_Blade_{ci}_{bi}")
            bm.to_mesh(bm_m)
            bm.free()
            bo = bpy.data.objects.new(f"{name}_Blade_{ci}_{bi}", bm_m)
            bo.location = (cx, cy, z + 0.56)
            bo.rotation_euler = Euler((math.radians(rng.uniform(28, 62)), 0, ang), 'XYZ')
            col.objects.link(bo)
            sol = bo.modifiers.new("Solidify", 'SOLIDIFY')
            sol.thickness = 0.012
            bpy.context.view_layer.objects.active = bo
            bpy.ops.object.modifier_apply(modifier=sol.name)
            shade_smooth(bo)
            bo.data.materials.append(pal['foliage_dark'] if bi % 2 == 0 else pal['foliage_mid'])
            bo.parent = parent
            bo.matrix_parent_inverse = parent.matrix_world.inverted()


def build_spacious_apartment_rooftop(col, pal):
    """
    Spacious 20m x 16m SOLID realistic apartment rooftop — ZERO falling grid tiles!
    Wide-open poured concrete fighting arena (~19m x 12.5m) with realistic architectural landmarks,
    low throw-over parapets, open drop-off edges, HVAC ducts, water tower, stairwell penthouse & urban skyline.
    """
    root = bpy.data.objects.new("ApartmentRooftop_Root", None)
    col.objects.link(root)

    # =========================================================================
    # 1. SOLID POURED-CONCRETE ROOFTOP SLAB (20m x 16m, top at z = 0.00!)
    # =========================================================================
    make_box("Roof_MainConcreteSlab", (20.0, 16.0, 0.80), (0.0, 0.0, -0.40), pal['roof_floor'], col, root, bevel=0.04, bevel_segs=3)
    # Subtle poured-concrete expansion control-joint seams (4m x 4m bays — realistic solid slab, NOT tiles!)
    for sx in (-6.0, -2.0, 2.0, 6.0):
        make_box(f"Roof_JointX_{sx}", (0.025, 15.6, 0.006), (sx, 0.0, 0.001), pal['seam_tar'], col, root, bevel=0.0)
    for sy in (-4.0, 0.0, 4.0):
        make_box(f"Roof_JointY_{sy}", (19.6, 0.025, 0.006), (0.0, sy, 0.001), pal['seam_tar'], col, root, bevel=0.0)

    # Perimeter gravel drainage strip along rear utility zone
    make_box("Roof_GravelBack", (19.2, 3.2, 0.04), (0.0, 6.2, 0.02), pal['gravel'], col, root, bevel=0.01)

    # 3 Cast-iron roof floor drain grates
    for dx, dy in [(-4.0, -2.0), (0.0, 2.2), (5.0, -2.0)]:
        make_box(f"Drain_{dx}", (0.34, 0.34, 0.012), (dx, dy, 0.004), pal['steel_dark'], col, root, bevel=0.004)

    # =========================================================================
    # 2. HERO APARTMENT BUILDING TOWER DIRECTLY BENEATH THE ROOFTOP!
    # =========================================================================
    make_box("HeroApt_BuildingShaft", (19.6, 15.6, 36.0), (0.0, 0.0, -18.8), pal['apt_hero_facade'], col, root, bevel=0.08)
    # Concrete floor-slab overhang ledges + front apartment balconies visible below drop edge!
    for fl in range(4):
        fz = -3.4 - fl * 3.3
        make_box(f"HeroApt_FloorBand_{fl}", (20.1, 16.1, 0.24), (0.0, 0.0, fz), pal['concrete_wall'], col, root, bevel=0.03)
        for bx in (-6.2, -1.8, 2.6, 6.8):
            make_box(f"HeroApt_Balc_{fl}_{bx}", (3.0, 1.15, 0.18), (bx, -8.35, fz - 0.1), pal['concrete_coping'], col, root, bevel=0.025)
            make_box(f"HeroApt_BalcRail_{fl}_{bx}", (2.92, 0.06, 0.92), (bx, -8.85, fz + 0.45), pal['steel_dark'], col, root, bevel=0.01)

    # =========================================================================
    # 3. REALISTIC PARAPET WALLS + OPEN DROP-OFF ZONES FOR THROW/KO GAMEPLAY!
    # =========================================================================
    # Back parapet (1.0m tall) + galvanized chain-link security fence
    make_box("Parapet_Back", (20.0, 0.42, 0.98), (0.0, 7.79, 0.49), pal['concrete_wall'], col, root, bevel=0.03)
    make_box("Parapet_BackCap", (20.16, 0.52, 0.10), (0.0, 7.79, 1.02), pal['concrete_coping'], col, root, bevel=0.02)
    build_chainlink_section("Fence_Back", (-9.75, 7.79, 1.06), (9.75, 7.79, 1.06), 1.65, pal, col, root)

    # Left parapet: low knee-high wall (0.50m) with a 4m open gap near front-left
    make_box("Parapet_LeftBack", (0.42, 10.6, 0.52), (-9.79, 2.4, 0.26), pal['concrete_wall'], col, root, bevel=0.025)
    make_box("Parapet_LeftBackCap", (0.50, 10.7, 0.08), (-9.79, 2.4, 0.55), pal['concrete_coping'], col, root, bevel=0.018)
    build_chainlink_section("Fence_LeftCorner", (-9.79, 3.8, 0.58), (-9.79, 7.79, 0.58), 1.75, pal, col, root)

    # Right parapet: low knee-high wall on back half, OPEN 5.5m drop-off on front-right with worn hazard curb!
    make_box("Parapet_RightBack", (0.42, 8.8, 0.52), (9.79, 3.3, 0.26), pal['concrete_wall'], col, root, bevel=0.025)
    make_box("Parapet_RightBackCap", (0.50, 8.9, 0.08), (9.79, 3.3, 0.55), pal['concrete_coping'], col, root, bevel=0.018)
    build_chainlink_section("Fence_RightCorner", (9.79, 4.0, 0.58), (9.79, 7.79, 0.58), 1.75, pal, col, root)

    # Low front corner curbs + wide open dramatic drop-off edge with faded yellow warning strips!
    make_box("Curb_FrontLeft", (3.6, 0.38, 0.24), (-8.2, -7.81, 0.12), pal['concrete_dark'], col, root, bevel=0.025)
    make_box("Curb_FrontRight", (3.6, 0.38, 0.24), (8.2, -7.81, 0.12), pal['concrete_dark'], col, root, bevel=0.025)
    # Faded yellow caution curb line along open front & right drop zones!
    for i in range(11):
        wx = -5.5 + i * 1.1
        make_box(f"WarnStripF_{i}", (0.62, 0.18, 0.01), (wx, -7.75, 0.006),
                 pal['hazard_yellow'] if i % 2 == 0 else pal['concrete_dark'], col, root, bevel=0.0)
    for i in range(5):
        wy = -6.6 + i * 1.1
        make_box(f"WarnStripR_{i}", (0.18, 0.62, 0.01), (9.75, wy, 0.006),
                 pal['hazard_yellow'] if i % 2 == 0 else pal['concrete_dark'], col, root, bevel=0.0)

    # =========================================================================
    # 4. STAIRWELL & ELEVATOR PENTHOUSE (Left-Rear, x=-5.6, y=+5.4)
    # =========================================================================
    px, py = -5.6, 5.4
    make_box("Pent_Plinth", (5.1, 3.8, 0.28), (px, py, 0.14), pal['concrete_dark'], col, root, bevel=0.025)
    make_box("Pent_Body", (4.9, 3.6, 3.25), (px, py, 1.82), pal['concrete_wall'], col, root, bevel=0.05, bevel_segs=3)
    make_box("Pent_RoofSlab", (5.32, 4.02, 0.26), (px, py, 3.56), pal['concrete_coping'], col, root, bevel=0.04)
    make_box("Pent_RoofCap", (5.16, 3.86, 0.14), (px, py, 3.74), pal['concrete_dark'], col, root, bevel=0.025)

    # Steel Fire-Exit Door (-Y front face) + concrete step + metal rain drip hood + push bar
    dy = py - 1.80
    make_box("Pent_Step", (1.65, 0.65, 0.16), (px - 0.85, dy - 0.30, 0.08), pal['concrete_dark'], col, root, bevel=0.02)
    make_box("Pent_DoorFrame", (1.34, 0.16, 2.30), (px - 0.85, dy + 0.01, 1.30), pal['steel_dark'], col, root, bevel=0.018)
    make_box("Pent_DoorLeaf", (1.16, 0.10, 2.16), (px - 0.85, dy - 0.04, 1.28), pal['door_steel'], col, root, bevel=0.014)
    make_cyl("Pent_PushBar", 0.024, 0.86, (px - 0.85, dy - 0.13, 1.20), pal['steel_galv'], col, root, rot=(0, math.pi / 2, 0), verts=12, bevel=0.006)
    make_box("Pent_DoorHood", (1.62, 0.68, 0.07), (px - 0.85, dy - 0.30, 2.58), pal['steel_dark'], col, root, rot=(math.radians(-12), 0, 0), bevel=0.012)

    # Warm Caged Industrial Bulkhead Lamp
    lx, ly, lz = px + 0.25, dy - 0.05, 2.18
    make_cyl("Pent_LampBase", 0.12, 0.06, (lx, ly + 0.02, lz), pal['steel_dark'], col, root, rot=(math.pi / 2, 0, 0), verts=16)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.085, location=(lx, ly - 0.05, lz))
    lb = bpy.context.active_object
    shade_smooth(lb)
    lb.data.materials.append(pal['bulb_warm'])
    link_to(lb, col)
    lb.parent = root
    lb.matrix_parent_inverse = root.matrix_world.inverted()

    # Large Louvered Ventilation Grille on right side of Penthouse front wall!
    make_box("Pent_VentFrame", (1.42, 0.10, 0.92), (px + 1.18, dy - 0.02, 1.56), pal['steel_dark'], col, root, bevel=0.015)
    for li in range(7):
        make_box(f"Pent_Louver_{li}", (1.28, 0.08, 0.06), (px + 1.18, dy - 0.05, 1.20 + li * 0.12),
                 pal['steel_galv'], col, root, rot=(math.radians(32), 0, 0), bevel=0.006)

    # Industrial Electrical Breaker Box & Conduit Pipes on right wall
    make_box("Pent_Breaker", (0.18, 0.56, 0.72), (px + 2.52, py - 0.35, 1.48), pal['steel_galv'], col, root, bevel=0.015)
    make_tube("Pent_Conduit1", [(px + 2.50, py - 0.35, 0.10), (px + 2.50, py - 0.35, 2.95), (px + 2.50, py + 0.9, 2.95)], 0.032, pal['steel_dark'], col, root)

    # Rooftop TV Aerial + Satellite Dish on top of Penthouse!
    make_cyl("Pent_Mast", 0.04, 2.15, (px - 1.5, py + 0.8, 4.85), pal['steel_galv'], col, root, verts=12)
    for ai in range(4):
        make_cyl(f"Pent_Aerial_{ai}", 0.012, 1.25 - ai * 0.18, (px - 1.5, py + 0.8 - 0.25 + ai * 0.22, 5.75 - ai * 0.10),
                 pal['steel_galv'], col, root, rot=(0, math.pi / 2, 0), verts=8, bevel=0.0)
    dish_prof = [(0.02, 0.0), (0.20, 0.02), (0.38, 0.09), (0.55, 0.20), (0.58, 0.23), (0.55, 0.25), (0.36, 0.12), (0.02, 0.035)]
    make_lathe("Pent_SatDish", dish_prof, 26, (px + 1.35, py - 0.35, 4.35), pal['hvac_paint'], col, root,
               rot=(math.radians(56), 0, math.radians(-22)), close_bottom=True, close_top=False)
    make_cyl("Pent_SatMast", 0.045, 0.65, (px + 1.35, py - 0.15, 4.08), pal['steel_dark'], col, root, verts=12)

    # =========================================================================
    # 5. INDUSTRIAL HVAC CHILLER + GALVANIZED AIR DUCTING (Center-Rear, x=+0.4, y=+5.8)
    # =========================================================================
    hx, hy = 0.4, 5.85
    # Concrete vibration sleeper blocks
    for ox in (-1.35, 0.0, 1.35):
        make_box(f"HVAC_Sleeper_{ox}", (0.32, 1.85, 0.18), (hx + ox, hy, 0.09), pal['concrete_dark'], col, root, bevel=0.015)
    # Main industrial HVAC box
    make_box("HVAC_MainBox", (3.2, 1.58, 1.48), (hx, hy, 0.92), pal['hvac_paint'], col, root, bevel=0.035)
    make_box("HVAC_TopFrame", (3.28, 1.66, 0.10), (hx, hy, 1.68), pal['steel_dark'], col, root, bevel=0.018)

    # Twin recessed front condenser fan grilles
    for fx in (hx - 0.85, hx + 0.45):
        make_cyl(f"HVAC_FanRim_{fx:.1f}", 0.48, 0.08, (fx, hy - 0.78, 0.92), pal['steel_dark'], col, root, rot=(math.pi / 2, 0, 0), verts=26)
        make_cyl(f"HVAC_FanInner_{fx:.1f}", 0.43, 0.09, (fx, hy - 0.77, 0.92), pal['seam_tar'], col, root, rot=(math.pi / 2, 0, 0), verts=24, bevel=0.0)
        for r in (0.14, 0.28, 0.40):
            bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=0.011, major_segments=24, minor_segments=6,
                                             location=(fx, hy - 0.83, 0.92), rotation=(math.pi / 2, 0, 0))
            gr = bpy.context.active_object
            shade_smooth(gr)
            gr.data.materials.append(pal['steel_galv'])
            link_to(gr, col)
            gr.parent = root
            gr.matrix_parent_inverse = root.matrix_world.inverted()

    # Large Flanged Galvanized Sheet-Metal Air Duct connecting HVAC to Penthouse!
    make_box("Duct_Seg1", (1.95, 0.62, 0.56), (hx - 2.45, hy + 0.15, 0.82), pal['duct_metal'], col, root, bevel=0.02)
    for fx in (hx - 1.75, hx - 2.45, hx - 3.15):
        make_box(f"Duct_Flange_{fx:.1f}", (0.06, 0.70, 0.64), (fx, hy + 0.15, 0.82), pal['steel_dark'], col, root, bevel=0.008)
    make_box("Duct_Support", (0.24, 0.76, 0.52), (hx - 2.45, hy + 0.15, 0.26), pal['steel_dark'], col, root, bevel=0.01)

    # =========================================================================
    # 6. HEAVY WATER TANK TOWER + ROOFTOP PIPE MANIFOLD (Right-Rear, x=+6.0, y=+5.5)
    # =========================================================================
    tx, ty = 6.0, 5.5
    sh = 1.55
    lo = 0.82
    for sx in (-lo, lo):
        for sy in (-lo, lo):
            make_box(f"WT_Leg_{sx:.1f}_{sy:.1f}", (0.12, 0.12, sh), (tx + sx, ty + sy, sh * 0.5), pal['steel_dark'], col, root, bevel=0.014)
            make_box(f"WT_Pad_{sx:.1f}_{sy:.1f}", (0.30, 0.30, 0.10), (tx + sx, ty + sy, 0.05), pal['concrete_dark'], col, root, bevel=0.01)
    make_box("WT_Deck", (2.05, 2.05, 0.14), (tx, ty, sh + 0.06), pal['steel_dark'], col, root, bevel=0.02)
    for fy in (-lo, lo):
        make_tube(f"WT_XF1_{fy:.1f}", [(tx - lo, ty + fy, 0.18), (tx + lo, ty + fy, sh - 0.08)], 0.028, pal['steel_galv'], col, root)
        make_tube(f"WT_XF2_{fy:.1f}", [(tx + lo, ty + fy, 0.18), (tx - lo, ty + fy, sh - 0.08)], 0.028, pal['steel_galv'], col, root)
    for fx in (-lo, lo):
        make_tube(f"WT_XS1_{fx:.1f}", [(tx + fx, ty - lo, 0.18), (tx + fx, ty + lo, sh - 0.08)], 0.028, pal['steel_galv'], col, root)
        make_tube(f"WT_XS2_{fx:.1f}", [(tx + fx, ty + lo, 0.18), (tx + fx, ty - lo, sh - 0.08)], 0.028, pal['steel_galv'], col, root)

    # Steel Access Ladder up front-left side of water tank stand!
    for lrx in (tx - lo - 0.24, tx - lo + 0.16):
        make_cyl(f"WT_LadRail_{lrx:.2f}", 0.022, 3.25, (lrx, ty - lo - 0.14, 1.68), pal['steel_galv'], col, root, verts=10, bevel=0.004)
    for rung in range(9):
        make_cyl(f"WT_Rung_{rung}", 0.016, 0.40, (tx - lo - 0.04, ty - lo - 0.14, 0.32 + rung * 0.34), pal['steel_galv'], col, root, rot=(0, math.pi / 2, 0), verts=8, bevel=0.003)

    # Realistic Ribbed Industrial Water Tank Cistern
    tbase = sh + 0.13
    wt_prof = [
        (0.76, 0.00), (0.90, 0.10), (0.92, 0.25),
        (0.96, 0.34), (0.92, 0.43),
        (0.92, 0.72), (0.96, 0.81), (0.92, 0.90),
        (0.92, 1.18), (0.96, 1.27), (0.92, 1.36),
        (0.86, 1.62), (0.68, 1.84), (0.42, 1.98), (0.36, 2.08),
    ]
    make_lathe("WT_Cistern", wt_prof, 32, (tx, ty, tbase), pal['tank_steel'], col, root)
    make_lathe("WT_Hatch", [(0.38, 0.0), (0.40, 0.06), (0.38, 0.14), (0.04, 0.16)], 24, (tx, ty, tbase + 2.06), pal['steel_dark'], col, root)

    # Rooftop Pipe Manifold running cleanly along floor sleeper blocks + red gate valve!
    make_tube("WT_PipeMain", [
        (tx - 0.88, ty - 0.20, tbase + 0.26),
        (tx - 1.35, ty - 0.20, tbase + 0.26),
        (tx - 1.35, ty - 0.20, 0.22),
        (tx - 4.0, ty - 0.20, 0.22),
    ], 0.062, pal['steel_galv'], col, root)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.14, minor_radius=0.025, major_segments=20, minor_segments=8,
                                     location=(tx - 1.35, ty - 0.36, 0.92), rotation=(math.pi / 2, 0, 0))
    vw = bpy.context.active_object
    shade_smooth(vw)
    vw.data.materials.append(pal['valve_red'])
    link_to(vw, col)
    vw.parent = root
    vw.matrix_parent_inverse = root.matrix_world.inverted()

    # =========================================================================
    # 7. ROOFTOP SKYLIGHT CURB + URBAN EDGE CLUTTER (Leaves huge center arena!)
    # =========================================================================
    # Walkable low industrial skylight curb on left mid-edge
    sx, sy = -7.2, -0.4
    make_box("Skylight_Curb", (2.6, 1.7, 0.34), (sx, sy, 0.17), pal['concrete_dark'], col, root, bevel=0.025)
    make_box("Skylight_Frame", (2.72, 1.82, 0.10), (sx, sy, 0.37), pal['steel_dark'], col, root, bevel=0.015)
    make_box("Skylight_Glass", (2.48, 1.58, 0.06), (sx, sy, 0.38), pal['skylight_glass'], col, root, bevel=0.008)
    for mx in (-0.62, 0.0, 0.62):
        make_box(f"Skylight_Mull_{mx}", (0.055, 1.66, 0.11), (sx + mx, sy, 0.39), pal['steel_dark'], col, root, bevel=0.008)

    # Stacked weathered wooden shipping pallets + plastic milk crates near stairwell
    for pi in range(2):
        pz = 0.075 + pi * 0.155
        rot_p = (0, 0, math.radians(8 if pi == 0 else -4))
        make_box(f"Pallet_{pi}", (1.22, 1.02, 0.14), (-7.8, 3.0, pz), pal['wood_pallet'], col, root, rot=rot_p, bevel=0.014)
    make_box("Crate_1", (0.52, 0.40, 0.36), (-7.9, 2.9, 0.50), pal['crate_blue'], col, root, rot=(0, 0, math.radians(14)), bevel=0.018)
    make_box("Crate_2", (0.52, 0.40, 0.36), (-7.2, 2.75, 0.18), pal['crate_blue'], col, root, rot=(0, 0, math.radians(-22)), bevel=0.018)

    # Concrete rooftop planter troughs with realistic shrubs near side walls
    build_realistic_shrub_planter("Planter_Left", (-8.8, -3.8, 0.0), (1.05, 2.2), pal, col, root)
    build_realistic_shrub_planter("Planter_Right", (8.7, 1.2, 0.0), (1.05, 2.2), pal, col, root)

    # Gooseneck metal exhaust vent pipes along rear edge
    for vx in (-2.5, 2.8, 8.4):
        make_tube(f"VentStack_{vx:.1f}", [
            (vx, 6.9, 0.0), (vx, 6.9, 1.05), (vx, 6.72, 1.22), (vx, 6.54, 1.10)
        ], 0.085, pal['steel_galv'], col, root)

    # 2 realistic scuffed traffic cones near the open front-right drop-off edge!
    for cx, cy in [(7.8, -5.2), (6.2, -6.7)]:
        make_box(f"ConeBase_{cx}", (0.42, 0.42, 0.05), (cx, cy, 0.025), pal['seam_tar'], col, root, bevel=0.012)
        make_lathe(f"ConeBody_{cx}", [(0.17, 0.04), (0.055, 0.62), (0.035, 0.62)], 20, (cx, cy, 0.0), pal['cone_orange'], col, root)
        make_lathe(f"ConeBand_{cx}", [(0.135, 0.24), (0.105, 0.38)], 20, (cx, cy, 0.0), pal['cone_white'], col, root, close_bottom=False, close_top=False)

    return root


def build_realistic_urban_skyline(col, pal):
    """26 realistic multi-story urban apartment & office buildings surrounding the hero roof."""
    rng = random.Random(2026)
    bldg_mats = [pal['apt_bldg_a'], pal['apt_bldg_b'], pal['apt_bldg_c'], pal['apt_bldg_d']]

    # Arrange realistic dense urban city blocks in rings around our rooftop (clear of [-11..11, -9..9])
    ring_specs = [
        # Near-mid city blocks
        (-21, 16, 11, 9, 26), (-7, 23, 12, 10, 31), (8, 22, 11, 9, 28), (22, 15, 10, 10, 25),
        (-22, 1, 10, 11, 24), (23, 0, 11, 10, 27),
        (-20, -14, 10, 9, 21), (21, -13, 10, 9, 22),
        # Tall distant urban downtown skyline
        (-34, 34, 13, 12, 42), (-16, 40, 14, 12, 48), (2, 42, 13, 13, 52),
        (19, 38, 14, 11, 44), (36, 30, 12, 12, 38),
        (-38, 14, 12, 11, 35), (39, 12, 13, 12, 39),
        (-36, -6, 11, 11, 30), (37, -8, 12, 11, 32),
        (-26, 29, 10, 10, 36), (11, 32, 10, 10, 37), (28, 24, 10, 9, 33),
    ]
    for idx, (bx, by, bw, bd, bh) in enumerate(ring_specs):
        # Vary top elevation relative to our rooftop (some slightly below, some taller!)
        top_z = rng.uniform(-3.0, 14.0) if abs(by) < 25 else rng.uniform(4.0, 26.0)
        cz = top_z - bh * 0.5
        bmat = bldg_mats[idx % len(bldg_mats)]
        make_box(f"CityBldg_{idx}", (bw, bd, bh), (bx, by, cz), bmat, col, bevel=0.12)
        make_box(f"CityCap_{idx}", (bw + 0.35, bd + 0.35, 0.55), (bx, by, top_z + 0.25), pal['concrete_dark'], col, bevel=0.05)
        # Mini rooftop penthouse on neighbor buildings for real urban silhouette!
        if idx % 2 == 0:
            pw, pd, ph = bw * 0.34, bd * 0.32, rng.uniform(2.2, 3.8)
            make_box(f"CityPent_{idx}", (pw, pd, ph), (bx + rng.uniform(-1.5, 1.5), by + rng.uniform(-1.0, 1.0), top_z + ph * 0.5 + 0.4),
                     pal['concrete_wall'], col, bevel=0.06)


def setup_physical_golden_sky(env_col):
    """Blender 5.3 MULTIPLE_SCATTERING physical atmosphere (real late-afternoon sun & sky!)."""
    world = bpy.data.worlds.new("UrbanSkyWorld")
    bpy.context.scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Strength'].default_value = 0.52

    sky = nt.nodes.new('ShaderNodeTexSky')
    sky.sky_type = 'MULTIPLE_SCATTERING'
    sky.sun_disc = True
    sky.sun_size = math.radians(1.6)
    sky.sun_intensity = 1.0
    sky.sun_elevation = math.radians(15.5)   # Real warm golden late-afternoon sun!
    sky.sun_rotation = math.radians(138.0)   # Raking side-front sunlight across rooftop!
    sky.air_density = 1.45

    nt.links.new(sky.outputs['Color'], bg.inputs['Color'])
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])


def setup_cycles_cuda(samples=42, res_x=1360, res_y=780):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.025
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 5
    sc.cycles.diffuse_bounces = 3
    sc.cycles.glossy_bounces = 3

    prefs = bpy.context.preferences.addons.get('cycles')
    if prefs:
        cp = prefs.preferences
        try:
            cp.compute_device_type = 'CUDA'
            cp.get_devices()
            used_gpu = False
            for d in cp.devices:
                if d.type == 'CUDA':
                    d.use = True
                    used_gpu = True
                else:
                    d.use = False
            if used_gpu:
                sc.cycles.device = 'GPU'
        except Exception:
            sc.cycles.device = 'CPU'

    sc.render.resolution_x = res_x
    sc.render.resolution_y = res_y
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.exposure = -0.34


def rotate_bone_char(arm_obj, bone_name, rx_deg=0.0, ry_deg=0.0, rz_deg=0.0):
    """Roll-independent rotation in character space (+X right, -Y forward, +Z up)."""
    pb = arm_obj.pose.bones.get(bone_name)
    if not pb:
        return
    pb.rotation_mode = 'QUATERNION'
    bpy.context.view_layer.update()
    r_curr = pb.matrix.to_3x3()
    r_char = Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), 'XYZ').to_matrix()
    r_local = r_curr.transposed() @ r_char @ r_curr
    pb.rotation_quaternion = r_local.to_quaternion()


def append_sumo_brawler(target_col, loc, rot_z_deg, mawashi_hex=None, pose_style="ready"):
    if not os.path.exists(SUMO_BLEND):
        return None
    with bpy.data.libraries.load(SUMO_BLEND, link=False) as (df, dt):
        dt.collections = [c for c in df.collections if c == "SumoFighter"]
    if not dt.collections:
        return None
    scol = dt.collections[0]
    target_col.children.link(scol)

    arm = None
    for o in scol.objects:
        if o.type == 'ARMATURE':
            arm = o
        if mawashi_hex and o.type == 'MESH' and o.name.startswith("Sumo_Mawashi"):
            for idx, m in enumerate(o.data.materials):
                if m and m.name.startswith("Mat_Mawashi"):
                    mcopy = m.copy()
                    for n in mcopy.node_tree.nodes:
                        if n.type == 'MIX' and n.data_type == 'RGBA':
                            n.inputs[6].default_value = srgb_to_linear(hex_srgb(mawashi_hex))
                    o.data.materials[idx] = mcopy

    if arm:
        arm.location = Vector(loc)
        arm.rotation_euler = Euler((0, 0, math.radians(rot_z_deg)), 'XYZ')
        arm.scale = Vector((1.06, 1.06, 1.06))
        bpy.ops.object.select_all(action='DESELECT')
        arm.select_set(True)
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode='POSE')

        for b in arm.pose.bones:
            b.rotation_mode = 'QUATERNION'
            b.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)

        if pose_style == "slap":
            # Dynamic comedic open-palm Sumo Harite slap lunge!
            rotate_bone_char(arm, "Spine", rx_deg=10, rz_deg=12)
            rotate_bone_char(arm, "Chest", rx_deg=6, rz_deg=14)
            rotate_bone_char(arm, "Head", rx_deg=-10, rz_deg=-18)
            rotate_bone_char(arm, "UpperArm_R", rx_deg=-58, ry_deg=-22, rz_deg=-26)
            rotate_bone_char(arm, "LowerArm_R", rx_deg=-16, ry_deg=4, rz_deg=-8)
            rotate_bone_char(arm, "UpperArm_L", rx_deg=-28, ry_deg=14, rz_deg=24)
            rotate_bone_char(arm, "LowerArm_L", rx_deg=-36, ry_deg=-4, rz_deg=12)
            rotate_bone_char(arm, "Thigh_L", rx_deg=-18, ry_deg=10, rz_deg=0)
            rotate_bone_char(arm, "Shin_L", rx_deg=22, ry_deg=-6, rz_deg=0)
            rotate_bone_char(arm, "Thigh_R", rx_deg=10, ry_deg=-10, rz_deg=0)
            rotate_bone_char(arm, "Shin_R", rx_deg=10, ry_deg=6, rz_deg=0)
        elif pose_style == "hug":
            # Enthusiastic wide-open comedic bear-hug charge!
            rotate_bone_char(arm, "Spine", rx_deg=12, rz_deg=0)
            rotate_bone_char(arm, "Chest", rx_deg=6, rz_deg=0)
            rotate_bone_char(arm, "Head", rx_deg=-12, rz_deg=4)
            rotate_bone_char(arm, "UpperArm_L", rx_deg=-48, ry_deg=22, rz_deg=32)
            rotate_bone_char(arm, "LowerArm_L", rx_deg=-22, ry_deg=0, rz_deg=16)
            rotate_bone_char(arm, "UpperArm_R", rx_deg=-48, ry_deg=-22, rz_deg=-32)
            rotate_bone_char(arm, "LowerArm_R", rx_deg=-22, ry_deg=0, rz_deg=-16)
            rotate_bone_char(arm, "Thigh_L", rx_deg=-20, ry_deg=10, rz_deg=0)
            rotate_bone_char(arm, "Shin_L", rx_deg=24, ry_deg=-6, rz_deg=0)
            rotate_bone_char(arm, "Thigh_R", rx_deg=12, ry_deg=-10, rz_deg=0)
            rotate_bone_char(arm, "Shin_R", rx_deg=12, ry_deg=6, rz_deg=0)
        else:
            # Sturdy wide defensive Sumo brace squat!
            rotate_bone_char(arm, "Spine", rx_deg=8, rz_deg=-8)
            rotate_bone_char(arm, "Chest", rx_deg=4, rz_deg=-8)
            rotate_bone_char(arm, "Head", rx_deg=-8, rz_deg=12)
            rotate_bone_char(arm, "UpperArm_L", rx_deg=-36, ry_deg=14, rz_deg=28)
            rotate_bone_char(arm, "LowerArm_L", rx_deg=-30, ry_deg=-4, rz_deg=14)
            rotate_bone_char(arm, "UpperArm_R", rx_deg=-32, ry_deg=-14, rz_deg=-26)
            rotate_bone_char(arm, "LowerArm_R", rx_deg=-34, ry_deg=4, rz_deg=-14)
            rotate_bone_char(arm, "Thigh_L", rx_deg=-16, ry_deg=12, rz_deg=0)
            rotate_bone_char(arm, "Shin_L", rx_deg=20, ry_deg=-8, rz_deg=0)
            rotate_bone_char(arm, "Thigh_R", rx_deg=-14, ry_deg=-12, rz_deg=0)
            rotate_bone_char(arm, "Shin_R", rx_deg=18, ry_deg=8, rz_deg=0)

        bpy.ops.object.mode_set(mode='OBJECT')
    return arm


def main():
    clear_scene()
    pal = build_palette()

    # 1. Build Clean Game-Ready Spacious Apartment Rooftop & Save .blend + .glb!
    roof_col = ensure_collection("ApartmentRooftop")
    build_spacious_apartment_rooftop(roof_col, pal)

    blend_path = os.path.join(OUT_DIR, "apartment_rooftop.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    glb_path = os.path.join(GLB_DIR, "apartment_rooftop.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
    )
    total_polys = sum(len(o.data.polygons) for o in roof_col.objects if o.type == 'MESH')
    print(f"ROOFTOP_REALISTIC_EXPORTED: {glb_path} (polygons={total_polys})")

    # 2. Add Surrounding Realistic Urban Skyline + Physical Sky + 3 Color-Coded Sumo Wrestlers!
    env_col = ensure_collection("PreviewEnvironment")
    setup_physical_golden_sky(env_col)
    build_realistic_urban_skyline(env_col, pal)

    # Face-to-face funny Sumo clash + Bear-Hug charger on spacious solid rooftop!
    append_sumo_brawler(env_col, (-1.25, 0.10, 0.0), 62, mawashi_hex="#b8292f", pose_style="slap")
    append_sumo_brawler(env_col, (1.15, 0.05, 0.0), -62, mawashi_hex="#1f5ca8", pose_style="ready")
    append_sumo_brawler(env_col, (3.25, 2.25, 0.0), -38, mawashi_hex="#238252", pose_style="hug")

    setup_cycles_cuda(samples=42, res_x=1360, res_y=780)

    cam_d = bpy.data.cameras.new("GameplayCam")
    cam_d.lens = 30
    cam = bpy.data.objects.new("GameplayCam", cam_d)
    cam.location = (0.8, -16.2, 9.2)
    cam.rotation_euler = (Vector((0.2, 1.0, 1.0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    env_col.objects.link(cam)
    bpy.context.scene.camera = cam

    wide_path = os.path.join(OUT_DIR, "realistic_rooftop_sumo_wide.png")
    bpy.context.scene.render.filepath = wide_path
    bpy.ops.render.render(write_still=True)
    print(f"WIDE_PREVIEW_RENDERED: {wide_path}")

    cam.data.lens = 38
    cam.location = (-0.4, -6.1, 2.35)
    cam.rotation_euler = (Vector((0.45, 0.55, 0.98)) - cam.location).to_track_quat('-Z', 'Y').to_euler()

    action_path = os.path.join(OUT_DIR, "realistic_rooftop_sumo_action.png")
    bpy.context.scene.render.filepath = action_path
    bpy.ops.render.render(write_still=True)
    print(f"ACTION_PREVIEW_RENDERED: {action_path}")


if __name__ == "__main__":
    main()
