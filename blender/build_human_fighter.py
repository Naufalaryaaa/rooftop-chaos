import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

OUT_DIR = r"X:\SOLOPROJECT\rooftop-sumo\blender\out"
GLB_DIR = r"X:\SOLOPROJECT\rooftop-sumo\public\models"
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


def smoothstep(e0, e1, x):
    if e1 == e0:
        return 0.0 if x < e0 else 1.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def lerp_col(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return (
        c1[0] + (c2[0] - c1[0]) * t,
        c1[1] + (c2[1] - c1[1]) * t,
        c1[2] + (c2[2] - c1[2]) * t,
    )


def shade_smooth(obj):
    if obj.type != 'MESH':
        return
    m = obj.data
    m.polygons.foreach_set('use_smooth', [True] * len(m.polygons))
    m.update()


def apply_subsurf(obj, levels=2):
    sub = obj.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = levels
    sub.render_levels = levels
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sub.name)
    shade_smooth(obj)


def paint_vertex_colors(obj, color_fn, attr_name="Col"):
    mesh = obj.data
    if attr_name in mesh.color_attributes:
        attr = mesh.color_attributes[attr_name]
    else:
        attr = mesh.color_attributes.new(name=attr_name, type='FLOAT_COLOR', domain='POINT')
    mesh.color_attributes.active_color = attr
    mw = obj.matrix_world
    rot_m = mw.to_3x3()
    for i, v in enumerate(mesh.vertices):
        wco = mw @ v.co
        wn = (rot_m @ v.normal).normalized()
        attr.data[i].color = srgb_to_linear(color_fn(v.co, wco, wn))
    mesh.update()


def make_skin_material(name="Mat_HumanSkin"):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.56
    bsdf.inputs['Specular IOR Level'].default_value = 0.42
    bsdf.inputs['Subsurface Weight'].default_value = 0.22
    bsdf.inputs['Subsurface Scale'].default_value = 0.018

    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = "Col"

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 0.16
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.15
    ramp.color_ramp.elements[0].color = (0.74, 0.58, 0.52, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    mix_ao = nt.nodes.new('ShaderNodeMix')
    mix_ao.data_type = 'RGBA'
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs['Factor'].default_value = 0.48

    tc = nt.nodes.new('ShaderNodeTexCoord')
    ns = nt.nodes.new('ShaderNodeTexNoise')
    ns.inputs['Scale'].default_value = 180.0
    ns.inputs['Detail'].default_value = 4.0
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = 0.04
    bp.inputs['Distance'].default_value = 0.003

    nt.links.new(vcol.outputs['Color'], mix_ao.inputs[6])
    nt.links.new(ao.outputs['AO'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], mix_ao.inputs[7])
    nt.links.new(mix_ao.outputs[2], bsdf.inputs['Base Color'])
    nt.links.new(tc.outputs['Object'], ns.inputs['Vector'])
    nt.links.new(ns.outputs['Fac'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_fabric_material(name, hex_color, roughness=0.86, sheen=0.55, bump_scale=95.0, bump_strength=0.14, ao_dark=0.32):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Sheen Weight'].default_value = sheen
    bsdf.inputs['Sheen Roughness'].default_value = 0.55

    base_col = srgb_to_linear(hex_srgb(hex_color))

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 0.25
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.10
    ramp.color_ramp.elements[0].color = (1.0 - ao_dark, 1.0 - ao_dark * 1.05, 1.0 - ao_dark * 1.1, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    tc = nt.nodes.new('ShaderNodeTexCoord')
    ns_tone = nt.nodes.new('ShaderNodeTexNoise')
    ns_tone.inputs['Scale'].default_value = 14.0
    ns_tone.inputs['Detail'].default_value = 4.0

    mix_t = nt.nodes.new('ShaderNodeMix')
    mix_t.data_type = 'RGBA'
    mix_t.inputs[6].default_value = base_col
    mix_t.inputs[7].default_value = (base_col[0] * 0.82, base_col[1] * 0.82, base_col[2] * 0.84, 1.0)

    mix_ao = nt.nodes.new('ShaderNodeMix')
    mix_ao.data_type = 'RGBA'
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs['Factor'].default_value = 0.75

    ns_bump = nt.nodes.new('ShaderNodeTexNoise')
    ns_bump.inputs['Scale'].default_value = bump_scale
    ns_bump.inputs['Detail'].default_value = 5.0
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = bump_strength
    bp.inputs['Distance'].default_value = 0.005

    nt.links.new(tc.outputs['Object'], ns_tone.inputs['Vector'])
    nt.links.new(ns_tone.outputs['Fac'], mix_t.inputs['Factor'])
    nt.links.new(mix_t.outputs[2], mix_ao.inputs[6])
    nt.links.new(ao.outputs['AO'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], mix_ao.inputs[7])
    nt.links.new(mix_ao.outputs[2], bsdf.inputs['Base Color'])

    nt.links.new(tc.outputs['Object'], ns_bump.inputs['Vector'])
    nt.links.new(ns_bump.outputs['Fac'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_solid_mat(name, hex_color, roughness=0.4, metallic=0.0, coat=0.0, coat_rough=0.05):
    mat = bpy.data.materials.new(name)
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = srgb_to_linear(hex_srgb(hex_color))
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Coat Roughness'].default_value = coat_rough
    return mat


def create_skin_mesh(name, verts_radii, edges, col, root_idx=0, subsurf=2, smooth_iters=4):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata([(v[0], v[1], v[2]) for v in verts_radii], edges, [])
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    skin = obj.modifiers.new("Skin", 'SKIN')
    skin.use_smooth_shade = True
    skin.branch_smoothing = 0.45

    skin_verts = obj.data.skin_vertices[0].data
    for i, vdef in enumerate(verts_radii):
        skin_verts[i].radius = (vdef[3], vdef[4])
        skin_verts[i].use_root = (i == root_idx)

    bpy.ops.object.modifier_apply(modifier=skin.name)

    if subsurf > 0:
        sub = obj.modifiers.new("Subsurf", 'SUBSURF')
        sub.levels = subsurf
        sub.render_levels = subsurf
        bpy.ops.object.modifier_apply(modifier=sub.name)

    if smooth_iters > 0:
        sm = obj.modifiers.new("Smooth", 'SMOOTH')
        sm.factor = 0.45
        sm.iterations = smooth_iters
        bpy.ops.object.modifier_apply(modifier=sm.name)

    shade_smooth(obj)
    return obj


def build_seamless_head_and_neck(col, skin_mat, mats):
    """Natural human head + proportionate neck seated cleanly inside hoodie collar (hc.z = 1.545)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=5, use_grid_fill=True)
    for v in bm.verts:
        v.co = v.co.normalized()
    mesh = bpy.data.meshes.new("Human_HeadNeck_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    head = bpy.data.objects.new("Human_HeadNeck", mesh)
    col.objects.link(head)

    hc = Vector((0.0, -0.008, 1.545))
    for v in head.data.vertices:
        ux, uy, uz = v.co.x, v.co.y, v.co.z
        jaw_taper = 1.0 - 0.24 * smoothstep(0.05, -0.88, uz)
        x = ux * 0.095 * jaw_taper
        y = uy * 0.108 * (1.0 - 0.14 * smoothstep(-0.1, -0.92, uz))
        z = uz * 0.128

        if uy < 0.0:
            chin_m = math.exp(-((ux / 0.34) ** 2 + ((uz + 0.78) / 0.26) ** 2)) * smoothstep(0.0, -0.55, uy)
            y -= 0.018 * chin_m
            z -= 0.012 * chin_m

            cheek_m = math.exp(-(((abs(ux) - 0.56) / 0.28) ** 2 + ((uz + 0.14) / 0.26) ** 2)) * smoothstep(-0.1, -0.65, uy)
            x += math.copysign(0.008 * cheek_m, ux)
            y -= 0.008 * cheek_m

            brow_m = math.exp(-((ux / 0.65) ** 2 + ((uz - 0.24) / 0.13) ** 2)) * smoothstep(-0.35, -0.80, uy)
            y -= 0.009 * brow_m

            eye_s = math.exp(-(((abs(ux) - 0.34) / 0.17) ** 2 + ((uz - 0.05) / 0.14) ** 2)) * smoothstep(-0.45, -0.85, uy)
            y += 0.013 * eye_s

            nose_bridge = math.exp(-((ux / 0.11) ** 2 + ((uz + 0.02) / 0.24) ** 2)) * smoothstep(-0.55, -0.92, uy)
            nose_tip = math.exp(-((ux / 0.13) ** 2 + ((uz + 0.20) / 0.11) ** 2)) * smoothstep(-0.60, -0.94, uy)
            y -= 0.014 * nose_bridge + 0.016 * nose_tip

            lip_m = math.exp(-((ux / 0.24) ** 2 + ((uz + 0.48) / 0.11) ** 2)) * smoothstep(-0.55, -0.92, uy)
            y -= 0.008 * lip_m

        if uy > 0.2:
            occ = math.exp(-((ux / 0.65) ** 2 + ((uz - 0.10) / 0.50) ** 2)) * smoothstep(0.2, 0.85, uy)
            y += 0.012 * occ

        v.co = hc + Vector((x, y, z))

    # Proportionate sturdy neck connecting jaw cleanly into hoodie collar
    neck = create_skin_mesh(
        "Human_Neck_Tmp",
        [
            (0.0, 0.010, 1.30, 0.075, 0.070),
            (0.0, 0.008, 1.38, 0.055, 0.054),
            (0.0, 0.002, 1.45, 0.058, 0.058),
        ],
        [(0, 1), (1, 2)],
        col,
        root_idx=0,
        subsurf=2,
        smooth_iters=3,
    )

    ear_objs = []
    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.028, location=(side * 0.092, 0.006, 1.532))
        e = bpy.context.active_object
        e.scale = (0.45, 0.78, 1.25)
        e.rotation_euler = Euler((math.radians(-8), side * math.radians(-14), side * math.radians(16)), 'XYZ')
        bpy.ops.object.transform_apply(scale=True, rotation=True)
        link_to(e, col)
        ear_objs.append(e)

    bpy.ops.object.select_all(action='DESELECT')
    for o in [head, neck] + ear_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = head
    bpy.ops.object.join()

    rem = head.modifiers.new("Remesh", 'REMESH')
    rem.mode = 'VOXEL'
    rem.voxel_size = 0.0065
    rem.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rem.name)

    sm = head.modifiers.new("Smooth", 'SMOOTH')
    sm.factor = 0.45
    sm.iterations = 4
    bpy.ops.object.modifier_apply(modifier=sm.name)

    dec = head.modifiers.new("Decimate", 'DECIMATE')
    dec.ratio = 0.30
    bpy.ops.object.modifier_apply(modifier=dec.name)
    shade_smooth(head)

    c_skin = hex_srgb('#ebb998')
    c_warm = hex_srgb('#e3957c')
    c_neck = hex_srgb('#d9a382')

    def skin_col(lco, wco, wn):
        rel = wco - hc
        cheek_w = math.exp(-(((abs(rel.x) - 0.048) / 0.032) ** 2 + ((rel.z + 0.015) / 0.024) ** 2)) * smoothstep(-0.02, -0.09, rel.y)
        nose_w = math.exp(-((rel.x / 0.020) ** 2 + ((rel.z + 0.020) / 0.020) ** 2)) * smoothstep(-0.07, -0.11, rel.y)
        ear_w = smoothstep(0.075, 0.10, abs(rel.x))
        col_val = lerp_col(c_skin, c_warm, min(0.55, cheek_w * 0.36 + nose_w * 0.32 + ear_w * 0.25))
        neck_t = smoothstep(-0.085, -0.155, rel.z)
        return lerp_col(col_val, c_neck, neck_t * 0.55)

    paint_vertex_colors(head, skin_col)
    head.data.materials.append(skin_mat)

    def surf(pt):
        ok, loc, norm, _ = head.closest_point_on_mesh(Vector(pt))
        return loc, norm.normalized()

    face_extras = []
    for side, tag in [(-1, "L"), (1, "R")]:
        ep, en = surf((side * 0.035, -0.112, 1.552))
        eyep = ep - en * 0.005

        bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=0.0145, location=eyep)
        sclera = bpy.context.active_object
        sclera.name = f"Eye_Sclera_{tag}"
        sclera.scale = (1.05, 0.72, 0.92)
        bpy.ops.object.transform_apply(scale=True)
        shade_smooth(sclera)
        sclera.data.materials.append(mats['sclera'])
        link_to(sclera, col)
        face_extras.append(sclera)

        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.0096, location=eyep + Vector((0, -0.007, 0.0)))
        iris = bpy.context.active_object
        iris.name = f"Eye_Iris_{tag}"
        iris.scale = (1.0, 0.55, 1.05)
        bpy.ops.object.transform_apply(scale=True)
        shade_smooth(iris)
        iris.data.materials.append(mats['iris'])
        link_to(iris, col)
        face_extras.append(iris)

        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.0028, location=eyep + Vector((side * -0.003, -0.012, 0.004)))
        gl = bpy.context.active_object
        gl.name = f"Eye_Glint_{tag}"
        shade_smooth(gl)
        gl.data.materials.append(mats['sclera'])
        link_to(gl, col)
        face_extras.append(gl)

        lid_c = bpy.data.curves.new(f"Lid_{tag}_C", type='CURVE')
        lid_c.dimensions = '3D'
        lid_c.bevel_depth = 0.0034
        lid_c.bevel_resolution = 3
        lid_c.use_fill_caps = True
        sp = lid_c.splines.new('NURBS')
        pts = [
            (side * 0.018, -0.110, 1.554),
            (side * 0.035, -0.115, 1.563),
            (side * 0.052, -0.102, 1.553),
        ]
        sp.points.add(len(pts) - 1)
        for i, p in enumerate(pts):
            ps, ns = surf(p)
            po = ps + ns * 0.003
            sp.points[i].co = (po.x, po.y, po.z, 1.0)
        sp.use_endpoint_u = True
        sp.order_u = 3
        lid_o = bpy.data.objects.new(f"Eye_Lid_{tag}", lid_c)
        col.objects.link(lid_o)
        bpy.ops.object.select_all(action='DESELECT')
        lid_o.select_set(True)
        bpy.context.view_layer.objects.active = lid_o
        bpy.ops.object.convert(target='MESH')
        lid_o = bpy.context.active_object
        lid_o.data.materials.append(mats['hair'])
        shade_smooth(lid_o)
        face_extras.append(lid_o)

        br_c = bpy.data.curves.new(f"Brow_{tag}_C", type='CURVE')
        br_c.dimensions = '3D'
        br_c.bevel_depth = 0.0052
        br_c.bevel_resolution = 3
        br_c.use_fill_caps = True
        spb = br_c.splines.new('NURBS')
        bpts = [
            (side * 0.015, -0.112, 1.572),
            (side * 0.036, -0.111, 1.580),
            (side * 0.056, -0.098, 1.574),
        ]
        spb.points.add(len(bpts) - 1)
        for i, p in enumerate(bpts):
            ps, ns = surf(p)
            po = ps + ns * 0.004
            spb.points[i].co = (po.x, po.y, po.z, 1.0)
        spb.use_endpoint_u = True
        spb.order_u = 3
        br_o = bpy.data.objects.new(f"Brow_{tag}", br_c)
        col.objects.link(br_o)
        bpy.ops.object.select_all(action='DESELECT')
        br_o.select_set(True)
        bpy.context.view_layer.objects.active = br_o
        bpy.ops.object.convert(target='MESH')
        br_o = bpy.context.active_object
        br_o.data.materials.append(mats['hair'])
        shade_smooth(br_o)
        face_extras.append(br_o)

    m_c = bpy.data.curves.new("Mouth_C", type='CURVE')
    m_c.dimensions = '3D'
    m_c.bevel_depth = 0.0032
    m_c.bevel_resolution = 3
    m_c.use_fill_caps = True
    spm = m_c.splines.new('NURBS')
    mpts = [
        (-0.022, -0.110, 1.490),
        (0.000, -0.116, 1.486),
        (0.024, -0.109, 1.494),
    ]
    spm.points.add(len(mpts) - 1)
    for i, p in enumerate(mpts):
        ps, ns = surf(p)
        po = ps + ns * 0.0025
        spm.points[i].co = (po.x, po.y, po.z, 1.0)
    spm.use_endpoint_u = True
    spm.order_u = 3
    mouth_o = bpy.data.objects.new("Human_Mouth", m_c)
    col.objects.link(mouth_o)
    bpy.ops.object.select_all(action='DESELECT')
    mouth_o.select_set(True)
    bpy.context.view_layer.objects.active = mouth_o
    bpy.ops.object.convert(target='MESH')
    mouth_o = bpy.context.active_object
    mouth_o.data.materials.append(mats['mouth'])
    shade_smooth(mouth_o)
    face_extras.append(mouth_o)

    return head, face_extras


def build_stylized_hair(col, hair_mat):
    """Full natural layered hair covering back of skull cleanly down to nape + swept bangs."""
    hair_parts = []
    hc = Vector((0.0, -0.006, 1.556))

    # Full cozy base hair volume covering top, sides & full back nape (no bald patches!)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=4, use_grid_fill=True)
    for v in bm.verts:
        u = v.co.normalized()
        x = u.x * 0.103
        y = u.y * 0.118
        z = u.z * 0.128
        # Front hairline tucked cleanly above forehead, back extends fully down to nape!
        if u.y < -0.20:
            z = max(z, 0.026)
            y = max(y, -0.095)
        elif u.y > 0.10:
            # Back of hair curves cleanly down to nape
            z = max(z, -0.095)
            y += 0.008 * smoothstep(-0.2, 0.8, u.y)
        else:
            z = max(z, -0.045)
        v.co = hc + Vector((x, y, z))
    cap_m = bpy.data.meshes.new("Hair_Cap_Mesh")
    bm.to_mesh(cap_m)
    bm.free()
    cap = bpy.data.objects.new("Human_Hair", cap_m)
    col.objects.link(cap)
    apply_subsurf(cap, levels=1)
    cap.data.materials.append(hair_mat)
    hair_parts.append(cap)

    dz = -0.050  # Match lowered natural head height!
    lock_defs = [
        ([(-0.072, -0.072, 1.68 + dz), (-0.030, -0.112, 1.668 + dz), (0.032, -0.120, 1.646 + dz), (0.072, -0.102, 1.622 + dz)], [0.024, 0.028, 0.022, 0.009]),
        ([(-0.088, -0.042, 1.67 + dz), (-0.068, -0.098, 1.655 + dz), (-0.022, -0.118, 1.635 + dz), (0.016, -0.114, 1.615 + dz)], [0.022, 0.026, 0.019, 0.008]),
        ([(-0.010, -0.050, 1.71 + dz), (0.046, -0.096, 1.696 + dz), (0.090, -0.078, 1.656 + dz), (0.100, -0.046, 1.618 + dz)], [0.025, 0.026, 0.020, 0.008]),
        ([(-0.042, 0.020, 1.72 + dz), (-0.010, -0.042, 1.744 + dz), (0.036, -0.086, 1.724 + dz), (0.064, -0.106, 1.690 + dz)], [0.027, 0.029, 0.023, 0.010]),
        ([(0.020, 0.052, 1.715 + dz), (0.052, 0.000, 1.734 + dz), (0.088, -0.042, 1.704 + dz), (0.106, -0.062, 1.664 + dz)], [0.025, 0.027, 0.021, 0.009]),
        ([(-0.062, 0.042, 1.70 + dz), (-0.088, -0.012, 1.704 + dz), (-0.104, -0.056, 1.664 + dz), (-0.098, -0.082, 1.624 + dz)], [0.024, 0.025, 0.019, 0.008]),
        # Sideburns & smooth overlapping back volume
        ([(-0.090, 0.015, 1.64 + dz), (-0.104, 0.008, 1.595 + dz), (-0.096, -0.012, 1.550 + dz)], [0.024, 0.020, 0.009]),
        ([(0.090, 0.015, 1.64 + dz), (0.104, 0.008, 1.595 + dz), (0.096, -0.012, 1.550 + dz)], [0.024, 0.020, 0.009]),
        ([(-0.065, 0.088, 1.65 + dz), (-0.065, 0.112, 1.585 + dz), (-0.050, 0.098, 1.522 + dz)], [0.032, 0.028, 0.012]),
        ([(0.000, 0.095, 1.66 + dz), (0.000, 0.120, 1.585 + dz), (0.000, 0.102, 1.518 + dz)], [0.036, 0.032, 0.014]),
        ([(0.065, 0.088, 1.65 + dz), (0.065, 0.112, 1.585 + dz), (0.050, 0.098, 1.522 + dz)], [0.032, 0.028, 0.012]),
    ]

    for idx, (pts, rads) in enumerate(lock_defs):
        cd = bpy.data.curves.new(f"HairLock_{idx}_C", type='CURVE')
        cd.dimensions = '3D'
        cd.bevel_depth = 1.0
        cd.bevel_resolution = 4
        cd.use_fill_caps = True
        sp = cd.splines.new('NURBS')
        sp.points.add(len(pts) - 1)
        for i, p in enumerate(pts):
            sp.points[i].co = (p[0], p[1], p[2], 1.0)
            sp.points[i].radius = rads[i]
        sp.use_endpoint_u = True
        sp.order_u = min(3, len(pts))
        lo = bpy.data.objects.new(f"HairLock_{idx}", cd)
        col.objects.link(lo)
        bpy.ops.object.select_all(action='DESELECT')
        lo.select_set(True)
        bpy.context.view_layer.objects.active = lo
        bpy.ops.object.convert(target='MESH')
        lo = bpy.context.active_object
        shade_smooth(lo)
        lo.data.materials.append(hair_mat)
        hair_parts.append(lo)

    bpy.ops.object.select_all(action='DESELECT')
    for o in hair_parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = cap
    bpy.ops.object.join()
    cap.name = "Human_Hair"
    return cap


def build_seamless_hoodie(col, hoodie_mat, rib_mat, lace_mat):
    """
    ONE continuous seamless streetwear hoodie extending cleanly over the hips (z = 0.78..1.38)
    with relaxed natural downward A-pose arms — ZERO waist gap, ZERO floating rings!
    """
    verts = [
        # Spine: 0=ribbed hem (overlaps pants!), 1=waist, 2=chest, 3=neckbase
        (0.0, -0.004, 0.79, 0.184, 0.130),
        (0.0, -0.006, 0.98, 0.175, 0.125),
        (0.0, -0.008, 1.22, 0.192, 0.132),
        (0.0, 0.006, 1.36, 0.115, 0.105),
        # Left arm (relaxed natural ~55 deg A-pose!)
        (-0.20, 0.00, 1.32, 0.092, 0.090),
        (-0.26, 0.01, 1.19, 0.075, 0.075),
        (-0.31, 0.02, 1.06, 0.066, 0.066),
        (-0.34, -0.01, 0.94, 0.058, 0.058),
        (-0.36, -0.04, 0.84, 0.045, 0.044),
        # Right arm
        (0.20, 0.00, 1.32, 0.092, 0.090),
        (0.26, 0.01, 1.19, 0.075, 0.075),
        (0.31, 0.02, 1.06, 0.066, 0.066),
        (0.34, -0.01, 0.94, 0.058, 0.058),
        (0.36, -0.04, 0.84, 0.045, 0.044),
    ]
    edges = [
        (0, 1), (1, 2), (2, 3),
        (2, 4), (4, 5), (5, 6), (6, 7), (7, 8),
        (2, 9), (9, 10), (10, 11), (11, 12), (12, 13),
    ]
    hoodie = create_skin_mesh("Outfit_Hoodie", verts, edges, col, root_idx=1, subsurf=2, smooth_iters=5)

    hoodie.data.materials.append(hoodie_mat)

    # Clean smooth hoodie bottom hem (no jagged polygon seam!) overlapping cleanly over joggers
    for v in hoodie.data.vertices:
        if abs(v.co.x) < 0.21 and 0.82 < v.co.z < 1.30:
            v.co.y += math.sin(v.co.z * 26.0 + v.co.x * 8.0) * 0.004 * (1.0 if v.co.y < 0 else -1.0)
        if abs(v.co.x) < 0.24 and v.co.z < 0.83:
            v.co.z = 0.79 + (v.co.z - 0.79) * 0.25
            v.co.x *= 1.03
            v.co.y *= 1.04
    hoodie.data.update()

    # Smooth fitted ribbed cuffs around wrists (tucked tightly around forearm end)
    extras = []
    for side in (-1, 1):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=18, radius=0.044, depth=0.048,
            location=(side * 0.356, -0.036, 0.855),
            rotation=Euler((math.radians(-14), side * math.radians(15), 0), 'XYZ')
        )
        cuff = bpy.context.active_object
        shade_smooth(cuff)
        cuff.data.materials.append(rib_mat)
        link_to(cuff, col)
        extras.append(cuff)

    # Draped Relaxed Hood hugging neck smoothly at z ~ 1.34..1.38
    hood_c = bpy.data.curves.new("Hood_Collar_C", type='CURVE')
    hood_c.dimensions = '3D'
    hood_c.bevel_depth = 0.048
    hood_c.bevel_resolution = 5
    hood_c.use_fill_caps = True
    sph = hood_c.splines.new('NURBS')
    hpts = [
        (-0.046, -0.088, 1.340, 0.72),
        (-0.098, -0.032, 1.362, 0.92),
        (-0.102, 0.065, 1.378, 1.15),
        (0.000, 0.128, 1.358, 1.36),
        (0.102, 0.065, 1.378, 1.15),
        (0.098, -0.032, 1.362, 0.92),
        (0.046, -0.088, 1.340, 0.72),
    ]
    sph.points.add(len(hpts) - 1)
    for i, (hx, hy, hz, hr) in enumerate(hpts):
        sph.points[i].co = (hx, hy, hz, 1.0)
        sph.points[i].radius = hr
    sph.use_endpoint_u = True
    sph.order_u = 3
    hood_o = bpy.data.objects.new("Hoodie_Hood", hood_c)
    col.objects.link(hood_o)
    bpy.ops.object.select_all(action='DESELECT')
    hood_o.select_set(True)
    bpy.context.view_layer.objects.active = hood_o
    bpy.ops.object.convert(target='MESH')
    hood_o = bpy.context.active_object
    shade_smooth(hood_o)
    hood_o.data.materials.append(hoodie_mat)
    extras.append(hood_o)

    # Flush-draped Kangaroo Pocket blending smoothly into hoodie front
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)
    for v in bm.verts:
        u = v.co.x
        t = v.co.z + 0.5
        w = 0.24 * (1.0 - 0.30 * (t ** 1.1))
        nx = u * w
        nz = 0.865 + t * 0.145
        # Curve flush into chest/belly & taper top edge inward so no boxy shelf!
        thickness = 0.018 * (1.0 - 0.65 * (t ** 1.6))
        ny = -0.128 + (nx * nx) * 2.1 + v.co.y * thickness
        v.co = Vector((nx, ny, nz))
    pk_m = bpy.data.meshes.new("Hoodie_Pocket_Mesh")
    bm.to_mesh(pk_m)
    bm.free()
    pocket = bpy.data.objects.new("Hoodie_Pocket", pk_m)
    col.objects.link(pocket)
    apply_subsurf(pocket, levels=1)
    pocket.data.materials.append(hoodie_mat)
    extras.append(pocket)

    # White Hood Drawstrings
    for side in (-1, 1):
        dc = bpy.data.curves.new(f"String_{side}_C", type='CURVE')
        dc.dimensions = '3D'
        dc.bevel_depth = 0.0052
        dc.bevel_resolution = 3
        dc.use_fill_caps = True
        spd = dc.splines.new('NURBS')
        dpts = [
            (side * 0.032, -0.105, 1.325),
            (side * 0.038, -0.132, 1.245),
            (side * 0.044, -0.140, 1.165),
            (side * 0.040, -0.138, 1.115),
        ]
        spd.points.add(len(dpts) - 1)
        for i, p in enumerate(dpts):
            spd.points[i].co = (p[0], p[1], p[2], 1.0)
        spd.use_endpoint_u = True
        spd.order_u = 3
        do = bpy.data.objects.new(f"Hoodie_String_{side}", dc)
        col.objects.link(do)
        bpy.ops.object.select_all(action='DESELECT')
        do.select_set(True)
        bpy.context.view_layer.objects.active = do
        bpy.ops.object.convert(target='MESH')
        do = bpy.context.active_object
        shade_smooth(do)
        do.data.materials.append(lace_mat)
        extras.append(do)

    bpy.ops.object.select_all(action='DESELECT')
    for o in [hoodie] + extras:
        o.select_set(True)
    bpy.context.view_layer.objects.active = hoodie
    bpy.ops.object.join()
    hoodie.name = "Outfit_Hoodie"
    hoodie.data.validate()
    return hoodie


def build_seamless_hands(col, skin_mat):
    """Proportionate sculpted human hands emerging cleanly from the ribbed cuffs at z ~ 0.84."""
    hand_objs = []
    c_skin = hex_srgb('#ebb998')
    c_knuckle = hex_srgb('#de9e82')

    for side, tag in [(-1, "L"), (1, "R")]:
        # Start wrist firmly inside ribbed cuff at z = 0.875 so zero gap!
        w_pos = Vector((side * 0.355, -0.036, 0.872))
        dir_v = Vector((side * 0.20, -0.22, -0.95)).normalized()
        p1 = w_pos + dir_v * 0.065
        p2 = w_pos + dir_v * 0.132
        t1 = p1 + Vector((-side * 0.025, -0.036, -0.012))
        t2 = t1 + Vector((-side * 0.012, -0.026, -0.030))

        verts = [
            (w_pos.x, w_pos.y, w_pos.z, 0.036, 0.032),
            (p1.x, p1.y, p1.z, 0.044, 0.032),
            (p2.x, p2.y, p2.z, 0.040, 0.025),
            (t1.x, t1.y, t1.z, 0.020, 0.018),
            (t2.x, t2.y, t2.z, 0.015, 0.014),
        ]
        edges = [(0, 1), (1, 2), (1, 3), (3, 4)]
        h = create_skin_mesh(f"Human_Hand_{tag}", verts, edges, col, root_idx=0, subsurf=2, smooth_iters=3)
        paint_vertex_colors(h, lambda lco, wco, wn: lerp_col(c_skin, c_knuckle, smoothstep(0.83, 0.72, wco.z) * 0.35))
        h.data.materials.append(skin_mat)
        hand_objs.append(h)

    return hand_objs


def build_seamless_joggers(col, pants_mat, rib_mat):
    """ONE continuous seamless pair of joggers rising cleanly up into hoodie (z = 0.96 -> 0.11), ZERO floating pockets!"""
    verts = [
        # Pelvis waist tucked cleanly INSIDE hoodie hem!
        (0.0, 0.00, 0.90, 0.142, 0.104),
        (0.0, 0.00, 0.78, 0.148, 0.112),
        (0.0, 0.00, 0.72, 0.130, 0.108),
        # Left leg extending right into sneaker collar (z = 0.065, zero gap!)
        (-0.105, 0.00, 0.72, 0.098, 0.098),
        (-0.110, -0.005, 0.57, 0.088, 0.090),
        (-0.112, -0.008, 0.43, 0.074, 0.076),
        (-0.112, 0.004, 0.25, 0.065, 0.068),
        (-0.112, 0.004, 0.068, 0.047, 0.049),
        # Right leg extending right into sneaker collar (z = 0.065, zero gap!)
        (0.105, 0.00, 0.72, 0.098, 0.098),
        (0.110, -0.005, 0.57, 0.088, 0.090),
        (0.112, -0.008, 0.43, 0.074, 0.076),
        (0.112, 0.004, 0.25, 0.065, 0.068),
        (0.112, 0.004, 0.068, 0.047, 0.049),
    ]
    edges = [
        (0, 1), (1, 2),
        (2, 3), (3, 4), (4, 5), (5, 6), (6, 7),
        (2, 8), (8, 9), (9, 10), (10, 11), (11, 12),
    ]
    joggers = create_skin_mesh("Outfit_Joggers", verts, edges, col, root_idx=1, subsurf=2, smooth_iters=4)

    # Subtle sculpted cargo-pocket fullness & natural knee fabric folds directly on the joggers mesh (ZERO floating boxes!)
    for v in joggers.data.vertices:
        if 0.15 < v.co.z < 0.70:
            v.co.y += math.sin(v.co.z * 32.0) * 0.003
        # Smooth sculpted side cargo pocket contour on outer thighs
        if 0.50 < v.co.z < 0.64 and abs(v.co.x) > 0.155 and abs(v.co.y) < 0.055:
            pk = math.sin(((v.co.z - 0.50) / 0.14) * math.pi) * math.cos((v.co.y / 0.055) * math.pi * 0.5)
            v.co.x += math.copysign(0.014 * pk, v.co.x)
    joggers.data.update()

    joggers.data.materials.append(pants_mat)
    joggers.data.validate()
    return joggers


def build_sneakers(col, mats):
    """Crisp proportioned streetwear sneakers planted flat at z = 0."""
    shoes = []
    for side, tag in [(-1, "L"), (1, "R")]:
        sx = side * 0.112
        parts = []

        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, -0.036, 0.022))
        sole = bpy.context.active_object
        sole.scale = (0.094, 0.222, 0.038)
        bpy.ops.object.transform_apply(scale=True)
        bev = sole.modifiers.new("Bevel", 'BEVEL')
        bev.width = 0.015
        bev.segments = 3
        bpy.ops.object.modifier_apply(modifier=bev.name)
        shade_smooth(sole)
        sole.data.materials.append(mats['sole'])
        link_to(sole, col)
        parts.append(sole)

        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=2.0)
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=3, use_grid_fill=True)
        for v in bm.verts:
            u = v.co.normalized()
            h = (u.z + 1.0) * 0.5
            x = u.x * 0.048
            y = u.y * 0.106 - 0.034
            top_h = 0.060 + 0.058 * smoothstep(-0.4, 0.55, u.y)
            z = 0.032 + h * top_h
            v.co = Vector((sx + x, y, z))
        um = bpy.data.meshes.new(f"ShoeUpper_{tag}_M")
        bm.to_mesh(um)
        bm.free()
        upper = bpy.data.objects.new(f"ShoeUpper_{tag}", um)
        col.objects.link(upper)
        apply_subsurf(upper, levels=1)
        upper.data.materials.append(mats['shoe_upper'])
        parts.append(upper)

        for li in range(3):
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=10, radius=0.0055, depth=0.054,
                location=(sx, -0.062 - li * 0.020, 0.086 - li * 0.010),
                rotation=(0, math.pi / 2, 0)
            )
            lc = bpy.context.active_object
            shade_smooth(lc)
            lc.data.materials.append(mats['sole'])
            link_to(lc, col)
            parts.append(lc)

        bpy.ops.object.select_all(action='DESELECT')
        for o in parts:
            o.select_set(True)
        bpy.context.view_layer.objects.active = upper
        bpy.ops.object.join()
        upper.name = f"Outfit_Sneaker_{tag}"
        upper.data.validate()
        shoes.append(upper)

    return shoes


def build_armature_and_bind(col, meshes):
    arm_data = bpy.data.armatures.new("HumanRig_Data")
    arm_obj = bpy.data.objects.new("HumanRig", arm_data)
    col.objects.link(arm_obj)

    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    eb = arm_data.edit_bones
    def add_bone(name, head, tail, parent=None, connect=False):
        b = eb.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        if parent:
            b.parent = parent
            b.use_connect = connect
        return b

    hips = add_bone("Hips", (0, 0, 0.82), (0, 0, 0.98))
    spine = add_bone("Spine", (0, 0, 0.98), (0, 0, 1.16), hips, True)
    chest = add_bone("Chest", (0, 0, 1.16), (0, 0, 1.35), spine, True)
    neck = add_bone("Neck", (0, 0.008, 1.35), (0, 0.002, 1.44), chest, True)
    add_bone("Head", (0, 0.002, 1.44), (0, -0.008, 1.68), neck, True)

    for side, tag in [(-1, "L"), (1, "R")]:
        sh = add_bone(f"Shoulder_{tag}", (side * 0.05, 0.0, 1.32), (side * 0.20, 0.0, 1.32), chest, False)
        ua = add_bone(f"UpperArm_{tag}", (side * 0.20, 0.0, 1.32), (side * 0.31, 0.02, 1.06), sh, True)
        la = add_bone(f"LowerArm_{tag}", (side * 0.31, 0.02, 1.06), (side * 0.36, -0.04, 0.84), ua, True)
        add_bone(f"Hand_{tag}", (side * 0.36, -0.04, 0.84), (side * 0.39, -0.07, 0.72), la, True)

        th = add_bone(f"Thigh_{tag}", (side * 0.105, 0.0, 0.76), (side * 0.112, -0.008, 0.44), hips, False)
        shn = add_bone(f"Shin_{tag}", (side * 0.112, -0.008, 0.44), (side * 0.112, 0.004, 0.115), th, True)
        add_bone(f"Foot_{tag}", (side * 0.112, 0.004, 0.115), (side * 0.112, -0.10, 0.025), shn, True)

    bpy.ops.object.mode_set(mode='OBJECT')

    for m in meshes:
        m.data.validate()
        if m.name.startswith(("Eye_", "Brow_", "Human_Mouth", "Human_Hair")):
            m.parent = arm_obj
            m.parent_type = 'BONE'
            m.parent_bone = "Head"
            bpy.context.view_layer.update()
            b = arm_obj.pose.bones["Head"]
            m.matrix_parent_inverse = (arm_obj.matrix_world @ b.matrix @ Matrix.Translation((0, b.length, 0))).inverted()
        else:
            bpy.ops.object.select_all(action='DESELECT')
            m.select_set(True)
            arm_obj.select_set(True)
            bpy.context.view_layer.objects.active = arm_obj
            try:
                bpy.ops.object.parent_set(type='ARMATURE_AUTO')
            except Exception:
                bpy.ops.object.parent_set(type='ARMATURE_ENVELOPE')

    return arm_obj


def pose_relaxed_brawler_stance(arm_obj):
    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')

    pb = arm_obj.pose.bones
    def rot(name, rx, ry, rz):
        b = pb.get(name)
        if b:
            b.rotation_mode = 'XYZ'
            b.rotation_euler = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), 'XYZ')

    rot("Spine", 2, 2, 0)
    rot("Chest", 2, -5, 0)
    rot("Head", -2, 8, 1)
    rot("UpperArm_L", 6, 0, -4)
    rot("LowerArm_L", 16, 0, 6)
    rot("UpperArm_R", 8, 0, 4)
    rot("LowerArm_R", 14, 0, -6)
    rot("Thigh_L", -5, 0, 2)
    rot("Shin_L", 7, 0, 0)
    rot("Thigh_R", 4, 0, -2)
    rot("Shin_R", 5, 0, 0)

    bpy.ops.object.mode_set(mode='OBJECT')


def setup_cycles_cuda(samples=40, res_x=1360, res_y=800):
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
    sc.view_settings.exposure = 0.08


def setup_physical_studio_lighting(studio_col):
    world = bpy.data.worlds.new("HumanStudioWorld")
    bpy.context.scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Strength'].default_value = 0.45
    bg.inputs['Color'].default_value = srgb_to_linear(hex_srgb('#c9d5e2'))
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

    key_d = bpy.data.lights.new("KeyArea", type='AREA')
    key_d.energy = 320
    key_d.size = 2.8
    key_d.color = (1.0, 0.94, 0.86)
    key = bpy.data.objects.new("KeyArea", key_d)
    key.location = (3.4, -3.6, 3.6)
    key.rotation_euler = Euler((math.radians(52), 0, math.radians(42)), 'XYZ')
    studio_col.objects.link(key)

    fill_d = bpy.data.lights.new("FillArea", type='AREA')
    fill_d.energy = 115
    fill_d.size = 4.2
    fill_d.color = (0.74, 0.86, 1.0)
    fill = bpy.data.objects.new("FillArea", fill_d)
    fill.location = (-3.8, -2.6, 2.4)
    fill.rotation_euler = Euler((math.radians(66), 0, math.radians(-55)), 'XYZ')
    studio_col.objects.link(fill)

    rim_d = bpy.data.lights.new("RimArea", type='AREA')
    rim_d.energy = 260
    rim_d.size = 2.4
    rim_d.color = (1.0, 0.88, 0.72)
    rim = bpy.data.objects.new("RimArea", rim_d)
    rim.location = (-0.8, 3.6, 3.2)
    rim.rotation_euler = Euler((math.radians(-50), 0, math.radians(168)), 'XYZ')
    studio_col.objects.link(rim)

    bpy.ops.mesh.primitive_plane_add(size=24, location=(0, 0, -0.002))
    fl = bpy.context.active_object
    fl.data.materials.append(make_solid_mat("Mat_Floor", "#d8d4ce", roughness=0.88))
    link_to(fl, studio_col)


def duplicate_rig_instance(arm_obj, offset, rot_z_deg, target_col):
    all_objs = [arm_obj] + list(arm_obj.children)
    mapping = {}
    for src in all_objs:
        dup = src.copy()
        dup.data = src.data
        target_col.objects.link(dup)
        mapping[src] = dup

    dup_arm = mapping[arm_obj]
    dup_arm.location = Vector(offset)
    dup_arm.rotation_euler = Euler((0, 0, math.radians(rot_z_deg)), 'XYZ')

    for src, dup in mapping.items():
        if src == arm_obj:
            continue
        dup.parent = dup_arm
        dup.parent_type = src.parent_type
        if src.parent_type == 'BONE':
            dup.parent_bone = src.parent_bone
        dup.matrix_parent_inverse = src.matrix_parent_inverse.copy()
        dup.matrix_basis = src.matrix_basis.copy()
        for mod in dup.modifiers:
            if mod.type == 'ARMATURE':
                mod.object = dup_arm
    return dup_arm


def main():
    clear_scene()
    hero_col = ensure_collection("HumanFighter")

    skin_mat = make_skin_material("Mat_HumanSkin")
    mats = dict(
        sclera=make_solid_mat("Mat_EyeSclera", "#f7f5f2", roughness=0.12, coat=0.8),
        iris=make_solid_mat("Mat_EyeIris", "#1f1816", roughness=0.05, coat=1.0, coat_rough=0.01),
        mouth=make_solid_mat("Mat_Mouth", "#6b3d35", roughness=0.55),
        hair=make_fabric_material("Mat_Hair", "#262120", roughness=0.62, sheen=0.25, bump_scale=130.0, bump_strength=0.10, ao_dark=0.35),
        hoodie=make_fabric_material("Mat_Hoodie", "#b84438", roughness=0.88, sheen=0.55, bump_scale=110.0, bump_strength=0.15, ao_dark=0.34),
        rib=make_fabric_material("Mat_HoodieRib", "#2b2e36", roughness=0.86, sheen=0.35, bump_scale=140.0, bump_strength=0.14, ao_dark=0.30),
        lace=make_solid_mat("Mat_Drawstring", "#efeae0", roughness=0.75),
        pants=make_fabric_material("Mat_Joggers", "#333942", roughness=0.86, sheen=0.35, bump_scale=95.0, bump_strength=0.14, ao_dark=0.35),
        sole=make_solid_mat("Mat_SneakerSole", "#ebe7df", roughness=0.58),
        shoe_upper=make_fabric_material("Mat_SneakerUpper", "#2e333c", roughness=0.68, sheen=0.25, bump_scale=85.0, bump_strength=0.10, ao_dark=0.28),
    )

    head_neck, face_extras = build_seamless_head_and_neck(hero_col, skin_mat, mats)
    hair = build_stylized_hair(hero_col, mats['hair'])
    hoodie = build_seamless_hoodie(hero_col, mats['hoodie'], mats['rib'], mats['lace'])
    hands = build_seamless_hands(hero_col, skin_mat)
    joggers = build_seamless_joggers(hero_col, mats['pants'], mats['rib'])
    shoes = build_sneakers(hero_col, mats)

    all_meshes = [head_neck, hoodie, joggers, hair] + hands + shoes + face_extras
    arm_obj = build_armature_and_bind(hero_col, all_meshes)

    blend_path = os.path.join(OUT_DIR, "human_fighter.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    glb_path = os.path.join(GLB_DIR, "human_fighter.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        export_yup=True,
        export_apply=False,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_attributes=True,
        export_skins=True,
    )

    total_polys = sum(len(o.data.polygons) for o in hero_col.objects if o.type == 'MESH')
    print(f"HUMAN_EXPORTED: {glb_path} (polygons={total_polys})")

    pose_relaxed_brawler_stance(arm_obj)

    studio_col = ensure_collection("HumanStudio")
    setup_physical_studio_lighting(studio_col)
    setup_cycles_cuda(samples=40, res_x=1360, res_y=800)

    arm_obj.rotation_euler = Euler((0, 0, math.radians(-16)), 'XYZ')
    duplicate_rig_instance(arm_obj, (-1.12, 0.12, 0.0), 34, studio_col)
    duplicate_rig_instance(arm_obj, (1.12, 0.12, 0.0), 152, studio_col)

    cam_d = bpy.data.cameras.new("HumanCam")
    cam_d.lens = 58
    cam = bpy.data.objects.new("HumanCam", cam_d)
    cam.location = (0.0, -5.2, 1.06)
    cam.rotation_euler = (Vector((0.0, 0.0, 0.88)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    studio_col.objects.link(cam)
    bpy.context.scene.camera = cam

    render_path = os.path.join(OUT_DIR, "human_turnaround_preview.png")
    bpy.context.scene.render.filepath = render_path
    bpy.ops.render.render(write_still=True)
    print(f"HUMAN_PREVIEW_RENDERED: {render_path}")


if __name__ == "__main__":
    main()
