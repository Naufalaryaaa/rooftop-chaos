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


def set_origin_world(obj, world_pos):
    mw = obj.matrix_world.copy()
    new_origin = Vector(world_pos)
    inv_new = Matrix.Translation(-new_origin)
    obj.data.transform(inv_new @ mw)
    obj.matrix_world = Matrix.Translation(new_origin)


def shade_smooth(obj):
    if obj.type != 'MESH':
        return
    mesh = obj.data
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.update()


def smoothstep(edge0, edge1, x):
    if edge1 == edge0:
        return 0.0 if x < edge0 else 1.0
    t = max(0.0, min(1.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def gauss(d, sigma):
    return math.exp(-(d * d) / (2.0 * sigma * sigma))


def lerp_col(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return (
        c1[0] + (c2[0] - c1[0]) * t,
        c1[1] + (c2[1] - c1[1]) * t,
        c1[2] + (c2[2] - c1[2]) * t,
    )


def hex_srgb(h):
    h = h.lstrip('#')
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def srgb_to_linear(c):
    def ch(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (ch(c[0]), ch(c[1]), ch(c[2]), 1.0)


def create_quad_sphere(name, col, cuts=4):
    """Creates a clean uniform quad-sphere of unit radius centered at origin."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True)
    for v in bm.verts:
        v.co = v.co.normalized()
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    return obj


def apply_subsurf(obj, levels=2):
    sub = obj.modifiers.new("Subsurf", 'SUBSURF')
    sub.levels = levels
    sub.render_levels = levels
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
        srgb = color_fn(v.co, wco, wn)
        attr.data[i].color = srgb_to_linear(srgb)
    mesh.update()


def make_plush_material(name="Mat_ShibaPlush"):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.88
    bsdf.inputs['Metallic'].default_value = 0.0
    bsdf.inputs['Specular IOR Level'].default_value = 0.22
    bsdf.inputs['Sheen Weight'].default_value = 1.0
    bsdf.inputs['Sheen Roughness'].default_value = 0.42
    bsdf.inputs['Sheen Tint'].default_value = (1.0, 0.96, 0.90, 1.0)
    bsdf.inputs['Subsurface Weight'].default_value = 0.07
    bsdf.inputs['Subsurface Scale'].default_value = 0.02

    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = "Col"

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 0.24

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.12
    ramp.color_ramp.elements[0].color = (0.68, 0.60, 0.56, 1.0)
    ramp.color_ramp.elements[1].position = 0.82
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    mix_ao = nt.nodes.new('ShaderNodeMix')
    mix_ao.data_type = 'RGBA'
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs['Factor'].default_value = 0.50

    # Soft fine micro-plush fleece bump
    tc = nt.nodes.new('ShaderNodeTexCoord')
    n1 = nt.nodes.new('ShaderNodeTexNoise')
    n1.inputs['Scale'].default_value = 135.0
    n1.inputs['Detail'].default_value = 5.0
    n1.inputs['Roughness'].default_value = 0.68

    n2 = nt.nodes.new('ShaderNodeTexNoise')
    n2.inputs['Scale'].default_value = 42.0
    n2.inputs['Detail'].default_value = 3.0

    mix_n = nt.nodes.new('ShaderNodeMix')
    mix_n.data_type = 'FLOAT'
    mix_n.inputs['Factor'].default_value = 0.28

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.20
    bump.inputs['Distance'].default_value = 0.007

    nt.links.new(vcol.outputs['Color'], mix_ao.inputs[6])
    nt.links.new(ao.outputs['AO'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], mix_ao.inputs[7])
    nt.links.new(mix_ao.outputs[2], bsdf.inputs['Base Color'])

    nt.links.new(tc.outputs['Object'], n1.inputs['Vector'])
    nt.links.new(tc.outputs['Object'], n2.inputs['Vector'])
    nt.links.new(n1.outputs['Fac'], mix_n.inputs[2])
    nt.links.new(n2.outputs['Fac'], mix_n.inputs[3])
    nt.links.new(mix_n.outputs[0], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_solid_material(name, hex_color, roughness=0.45, metallic=0.0, coat=0.0, coat_rough=0.05, sheen=0.0, bump_scale=0.0, bump_strength=0.0):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = srgb_to_linear(hex_srgb(hex_color))
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Coat Roughness'].default_value = coat_rough
    bsdf.inputs['Sheen Weight'].default_value = sheen
    bsdf.inputs['Sheen Roughness'].default_value = 0.48

    if bump_scale > 0 and bump_strength > 0:
        tc = nt.nodes.new('ShaderNodeTexCoord')
        ns = nt.nodes.new('ShaderNodeTexNoise')
        ns.inputs['Scale'].default_value = bump_scale
        ns.inputs['Detail'].default_value = 5.0
        bp = nt.nodes.new('ShaderNodeBump')
        bp.inputs['Strength'].default_value = bump_strength
        bp.inputs['Distance'].default_value = 0.008
        nt.links.new(tc.outputs['Object'], ns.inputs['Vector'])
        nt.links.new(ns.outputs['Fac'], bp.inputs['Height'])
        nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def build_shiba_head(col, plush_mat, mats):
    """
    Precision-sculpted Party-Animals chubby dumpling Shiba head (no gaps, no lumps!).
    Origin at (0, 0, 1.58), spanning z ~ [1.26, 1.88] so it seats snugly on the red collar.
    """
    head = create_quad_sphere("PART_HEAD", col, cuts=5)
    head_center = Vector((0.0, 0.0, 1.57))

    for v in head.data.vertices:
        # Unit sphere coords u = (ux, uy, uz), front is uy = -1, up is uz = +1
        ux, uy, uz = v.co.x, v.co.y, v.co.z

        # Base chubby plush dumpling head proportions
        x = ux * 0.345
        y = uy * 0.315
        z = uz * 0.305

        # Gentle pear fullness: slightly wider lower half (cute Shiba cheeks!) & rounder dome top
        cheek_band = gauss(uz + 0.22, 0.34)
        x *= 1.0 + 0.13 * cheek_band * (1.0 - 0.35 * max(0.0, uy))

        # Plump soft cheek puffs on front-lower sides
        d_cheek = math.hypot((abs(ux) - 0.62) / 0.38, (uy + 0.48) / 0.42) + ((uz + 0.25) / 0.38) ** 2
        cheek_puff = math.exp(-d_cheek * 1.4)
        x += math.copysign(0.038 * cheek_puff, ux)
        y -= 0.022 * cheek_puff

        # Smooth integrated tapered Shiba muzzle projecting forward (-Y)
        if uy < 0.0:
            d_muz = math.hypot(ux / 0.44, (uz + 0.18) / 0.38)
            muz_mask = math.exp(-(d_muz * d_muz) * 1.35) * smoothstep(0.0, -0.55, uy)
            y -= 0.125 * muz_mask
            # Soft rounded chin cushion just below muzzle
            d_chin = math.hypot(ux / 0.35, (uz + 0.46) / 0.26)
            chin_mask = math.exp(-(d_chin * d_chin) * 1.5) * smoothstep(-0.1, -0.65, uy)
            y -= 0.045 * chin_mask
            z -= 0.015 * chin_mask

            # Soft brow pads above eyes for warm Pixar expression
            d_brow = math.hypot((abs(ux) - 0.34) / 0.24, (uz - 0.34) / 0.20)
            brow_mask = math.exp(-(d_brow * d_brow) * 1.6) * smoothstep(-0.2, -0.7, uy)
            y -= 0.022 * brow_mask

            # Tiny shallow plush eye-socket dimples so glossy eyes sit cozy inside the fur
            d_eye = math.hypot((abs(ux) - 0.42) / 0.17, (uz - 0.10) / 0.17)
            eye_indent = math.exp(-(d_eye * d_eye) * 2.2) * smoothstep(-0.35, -0.78, uy)
            y += 0.024 * eye_indent

        # Slightly flatten very bottom neck seat
        if uz < -0.75:
            z = z * 0.92

        v.co = Vector((x, y, z))

    head.location = head_center
    apply_subsurf(head, levels=1)
    bpy.context.view_layer.update()

    # Paint iconic Shiba Inu Urajiro cream mask + toasted cinnamon crown + maro dots + rosy cheeks!
    c_shiba = hex_srgb('#e48836')
    c_shiba_deep = hex_srgb('#c5651e')
    c_cream = hex_srgb('#fff5e4')
    c_blush = hex_srgb('#f28179')

    def head_col(lco, wco, wn):
        x, y, z = lco.x, lco.y, lco.z
        # Micro organic wobble along fur color edge
        fuzz = math.sin(x * 46.0 + z * 34.0) * math.cos(y * 40.0) * 0.008

        # Toasted cinnamon crown & upper ears/back
        crown = smoothstep(0.06, 0.26, z) * smoothstep(-0.32, 0.12, y)
        base = lerp_col(c_shiba, c_shiba_deep, crown * 0.50)

        # Classic Shiba Urajiro cream mask on front lower face, cheeks, chin & muzzle sides
        front = smoothstep(0.10, -0.10, y + fuzz)
        # Signature W-arch: cream curves up on outer cheeks, dips down around center nose bridge!
        arch_z = -0.055 + 0.135 * smoothstep(0.07, 0.24, abs(x))
        urajiro_cheeks = smoothstep(arch_z + 0.042, arch_z - 0.042, z + fuzz) * front
        # Cream around entire muzzle front & lower jaw
        muzzle_cream = smoothstep(-0.005, -0.075, z + fuzz) * smoothstep(-0.18, -0.32, y)
        urajiro = max(urajiro_cheeks, muzzle_cream)

        # Keep warm toasted orange stripe down top bridge of nose!
        bridge = smoothstep(0.088, 0.032, abs(x)) * smoothstep(-0.055, 0.015, z) * smoothstep(-0.05, -0.30, y)
        urajiro = max(0.0, urajiro - bridge * 0.90)
        col_val = lerp_col(base, c_cream, urajiro)

        # Iconic cute cream Shiba "maro" eyebrow dots!
        maro_d = math.hypot((abs(x) - 0.115) / 0.044, (z - 0.132) / 0.030)
        maro = smoothstep(1.15, 0.45, maro_d) * smoothstep(-0.14, -0.26, y)
        col_val = lerp_col(col_val, c_cream, maro * 0.94)

        # Soft coral-peach rosy cheek blush below outer eye corners
        blush_d = math.hypot((abs(x) - 0.215) / 0.065, (z + 0.045) / 0.042)
        blush = smoothstep(1.1, 0.15, blush_d) * smoothstep(-0.12, -0.24, y)
        col_val = lerp_col(col_val, c_blush, blush * 0.36)

        return col_val

    paint_vertex_colors(head, head_col)
    head.data.materials.append(plush_mat)

    # Helper to snap facial parts cleanly onto the exact sculpted head mesh surface!
    def surface_pt(local_hint):
        ok, loc, norm, _ = head.closest_point_on_mesh(Vector(local_hint))
        return (head.matrix_world @ loc, (head.matrix_world.to_3x3() @ norm).normalized())

    # 1. Glossy Glass-Bead Plush Eyes + White Sparkle Catchlights!
    for side, tag in [(-1, "L"), (1, "R")]:
        ep, en = surface_pt((side * 0.142, -0.31, 0.038))
        eye_pos = ep - en * 0.014  # Nestle snugly inside plush socket!
        bpy.ops.mesh.primitive_uv_sphere_add(segments=22, ring_count=14, radius=0.054, location=eye_pos)
        eye = bpy.context.active_object
        eye.name = f"Shiba_Eye_{tag}"
        eye.scale = (0.94, 0.78, 1.04)
        eye.rotation_euler = Euler((0, 0, side * math.radians(-16)), 'XYZ')
        bpy.ops.object.transform_apply(scale=True)
        shade_smooth(eye)
        eye.data.materials.append(mats['eye'])
        link_to(eye, col)
        eye.parent = head
        eye.matrix_parent_inverse = head.matrix_world.inverted()

        # Primary + secondary Pixar sparkle catchlights!
        glint_pos = eye_pos + Vector((side * -0.014, -0.038, 0.020))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.0145, location=glint_pos)
        g1 = bpy.context.active_object
        g1.name = f"Shiba_Glint1_{tag}"
        shade_smooth(g1)
        g1.data.materials.append(mats['catchlight'])
        link_to(g1, col)
        g1.parent = head
        g1.matrix_parent_inverse = head.matrix_world.inverted()

        glint2_pos = eye_pos + Vector((side * 0.014, -0.039, -0.016))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.007, location=glint2_pos)
        g2 = bpy.context.active_object
        g2.name = f"Shiba_Glint2_{tag}"
        shade_smooth(g2)
        g2.data.materials.append(mats['catchlight'])
        link_to(g2, col)
        g2.parent = head
        g2.matrix_parent_inverse = head.matrix_world.inverted()

    # 2. Adorable Soft Rounded-Heart Dog Nose (smooth quad-sphere sculpted, NOT a grey box!)
    np_pos, np_norm = surface_pt((0.0, -0.45, -0.025))
    nose = create_quad_sphere("Shiba_Nose", col, cuts=3)
    for v in nose.data.vertices:
        ux, uy, uz = v.co.x, v.co.y, v.co.z
        # Rounded triangle/heart dog nose: plush wide top, cute gentle taper at bottom
        taper = 1.0 - 0.34 * smoothstep(0.1, -0.85, uz)
        x = ux * 0.058 * taper
        y = uy * 0.036
        z = uz * 0.042
        # Soft center dimple at top edge
        if uz > 0.25:
            z -= 0.005 * math.exp(-(ux * ux) / 0.14)
        v.co = Vector((x, y, z))
    nose.location = np_pos + np_norm * 0.010
    apply_subsurf(nose, levels=1)
    nose.data.materials.append(mats['nose'])
    nose.parent = head
    nose.matrix_parent_inverse = head.matrix_world.inverted()

    # 3. Happy Shiba ":3" Smile snapped snugly onto muzzle front!
    smile_curve = bpy.data.curves.new("Shiba_Smile_C", type='CURVE')
    smile_curve.dimensions = '3D'
    smile_curve.bevel_depth = 0.0085
    smile_curve.bevel_resolution = 4
    smile_curve.use_fill_caps = True
    sp = smile_curve.splines.new('NURBS')
    raw_smile = [
        (-0.082, -0.42, -0.088),
        (-0.050, -0.44, -0.106),
        (-0.018, -0.45, -0.095),
        (0.000, -0.45, -0.068),
        (0.018, -0.45, -0.095),
        (0.050, -0.44, -0.106),
        (0.082, -0.42, -0.088),
    ]
    sp.points.add(len(raw_smile) - 1)
    for i, hint in enumerate(raw_smile):
        p_surf, n_surf = surface_pt(hint)
        p_out = p_surf + n_surf * 0.004
        sp.points[i].co = (p_out.x, p_out.y, p_out.z, 1.0)
    sp.use_endpoint_u = True
    sp.order_u = 3
    smile_obj = bpy.data.objects.new("Shiba_Smile", smile_curve)
    col.objects.link(smile_obj)
    bpy.ops.object.select_all(action='DESELECT')
    smile_obj.select_set(True)
    bpy.context.view_layer.objects.active = smile_obj
    bpy.ops.object.convert(target='MESH')
    smile_obj = bpy.context.active_object
    smile_obj.name = "Shiba_Smile"
    smile_obj.data.materials.append(mats['mouth'])
    shade_smooth(smile_obj)
    smile_obj.parent = head
    smile_obj.matrix_parent_inverse = head.matrix_world.inverted()

    # 4. Cute Tiny Pink Tongue peeking out!
    tp, tn = surface_pt((0.0, -0.44, -0.118))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=12, radius=0.036, location=tp + tn * 0.008)
    tongue = bpy.context.active_object
    tongue.name = "Shiba_Tongue"
    tongue.scale = (0.95, 0.52, 1.12)
    tongue.rotation_euler = Euler((math.radians(-18), 0, 0), 'XYZ')
    bpy.ops.object.transform_apply(scale=True)
    shade_smooth(tongue)
    tongue.data.materials.append(mats['tongue'])
    link_to(tongue, col)
    tongue.parent = head
    tongue.matrix_parent_inverse = head.matrix_world.inverted()

    # 5. Plump Cute Rounded-Triangle Shiba Ears (seated DEEP into cranium — zero float!)
    for side, tag in [(-1, "L"), (1, "R")]:
        ear = build_shiba_ear(f"PART_EAR_{tag}", side, col, plush_mat, head_center)
        ear.parent = head
        ear.matrix_parent_inverse = head.matrix_world.inverted()

    return head


def build_shiba_ear(name, side, col, plush_mat, head_center):
    """Compact, plump, adorable rounded-triangular Shiba ear seated snugly in cranium."""
    ear = create_quad_sphere(name, col, cuts=3)
    for v in ear.data.vertices:
        # Map unit sphere uz in [-1, 1] -> h in [0, 1] (0 at root inside head, 1 at soft rounded ear tip!)
        h = (v.co.z + 1.0) * 0.5
        ux, uy = v.co.x, v.co.y

        # Smooth triangular plush taper: plump wide base -> cute rounded tip
        width = 0.115 * (1.0 - 0.68 * (h ** 1.15)) + 0.022
        depth = 0.058 * (1.0 - 0.50 * (h ** 1.15)) + 0.015
        height = 0.245

        nx = ux * width
        ny = uy * depth
        nz = h * height

        # Gently cup the front face (-Y) for realistic plush ear cavity
        if uy < -0.1:
            cup = math.sin(max(0.0, min(1.0, h)) * math.pi) * max(0.0, 1.0 - (ux * ux) * 1.4)
            ny += cup * 0.026 * abs(uy)

        # Slight cozy forward perk near tip
        ny -= (h ** 1.7) * 0.022
        v.co = Vector((nx, ny, nz))

    apply_subsurf(ear, levels=1)

    # Plant ear root ~0.05m INSIDE upper cranium so zero gap ever appears!
    ear.location = head_center + Vector((side * 0.205, 0.015, 0.215))
    ear.rotation_euler = Euler((math.radians(10), side * math.radians(28), side * math.radians(-16)), 'XYZ')
    bpy.context.view_layer.update()

    c_orange = hex_srgb('#dc7b2c')
    c_tip = hex_srgb('#b8591c')
    c_inner = hex_srgb('#f7c3b2')
    c_cream = hex_srgb('#fff2df')

    def ear_col(lco, wco, wn):
        h = max(0.0, min(1.0, lco.z / 0.245))
        max_w = 0.115 * (1.0 - 0.68 * (h ** 1.15)) + 0.022
        inner_x = smoothstep(max_w * 0.72, max_w * 0.22, abs(lco.x))
        inner_z = smoothstep(0.04, 0.11, lco.z) * smoothstep(0.22, 0.15, lco.z)
        inner_y = smoothstep(0.008, -0.018, lco.y)
        inner_m = inner_x * inner_z * inner_y

        outer = lerp_col(c_orange, c_tip, smoothstep(0.55, 0.96, h))
        col_val = lerp_col(outer, c_inner, inner_m)
        fluff = smoothstep(0.075, 0.02, lco.z) * smoothstep(0.005, -0.025, lco.y)
        return lerp_col(col_val, c_cream, fluff * 0.7)

    paint_vertex_colors(ear, ear_col)
    ear.data.materials.append(plush_mat)
    return ear


def build_shiba_torso(col, plush_mat, mats):
    """Plump cozy pear-shaped teddy/plush torso + snugly fitted red knitted bandana & brass bell."""
    torso = create_quad_sphere("PART_TORSO", col, cuts=4)
    torso_center = Vector((0.0, 0.0, 1.00))

    for v in torso.data.vertices:
        ux, uy, uz = v.co.x, v.co.y, v.co.z
        # Cozy pear silhouette: wider plump tummy at bottom (uz < 0), softer narrower shoulders at top (uz > 0)
        pear = 1.0 - 0.18 * smoothstep(-0.35, 0.85, uz)
        x = ux * 0.365 * pear
        y = uy * 0.325 * pear
        z = uz * 0.345
        # Extra cute cozy belly protrusion in front (-Y)
        belly_puff = math.exp(-((ux / 0.65) ** 2 + ((uz + 0.28) / 0.52) ** 2)) * smoothstep(0.1, -0.65, uy)
        y -= 0.055 * belly_puff
        v.co = Vector((x, y, z))

    torso.location = torso_center
    apply_subsurf(torso, levels=1)
    bpy.context.view_layer.update()

    c_shiba = hex_srgb('#e48836')
    c_deep = hex_srgb('#c5651e')
    c_cream = hex_srgb('#fff5e4')

    def torso_col(lco, wco, wn):
        belly_x = smoothstep(0.24, 0.12, abs(lco.x))
        belly_y = smoothstep(-0.05, -0.22, lco.y)
        belly_z = smoothstep(0.26, 0.12, lco.z)
        base = lerp_col(c_shiba, c_deep, smoothstep(0.04, 0.26, lco.y) * 0.45)
        return lerp_col(base, c_cream, belly_x * belly_y * belly_z)

    paint_vertex_colors(torso, torso_col)
    torso.data.materials.append(plush_mat)

    # Snugly Fitted Red Knitted Collar (hugs neck at z = 1.29 right between torso top 1.34 & head bottom 1.26!)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.225, minor_radius=0.068,
        major_segments=36, minor_segments=16,
        location=(0.0, -0.01, 1.29)
    )
    collar = bpy.context.active_object
    collar.name = "Shiba_Collar"
    collar.scale = (1.06, 1.00, 0.86)
    bpy.ops.object.transform_apply(scale=True)
    shade_smooth(collar)
    collar.data.materials.append(mats['bandana'])
    link_to(collar, col)
    collar.parent = torso
    collar.matrix_parent_inverse = torso.matrix_world.inverted()

    # Cream stitched trim piping on top edge of collar
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.232, minor_radius=0.016,
        major_segments=36, minor_segments=10,
        location=(0.0, -0.01, 1.322)
    )
    trim = bpy.context.active_object
    trim.name = "Shiba_CollarTrim"
    trim.scale = (1.06, 1.00, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    shade_smooth(trim)
    trim.data.materials.append(mats['bandana_trim'])
    link_to(trim, col)
    trim.parent = torso
    trim.matrix_parent_inverse = torso.matrix_world.inverted()

    # Curved Triangular Knitted Bandana Bib draped flush over Shiba chest!
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=4, use_grid_fill=True)
    for v in bm.verts:
        u = 0.5 - v.co.z  # 0 at top collar, 1 at bottom point
        w = 0.34 * (1.0 - 0.84 * (u ** 1.15)) + 0.032
        nx = v.co.x * w
        nz = -u * 0.255
        # Hugging the exact chest surface curve!
        ny = v.co.y * 0.030 - math.sin(u * 1.45) * 0.068 + (nx * nx) * 1.75
        v.co = Vector((nx, ny, nz))
    bib_mesh = bpy.data.meshes.new("Shiba_BandanaBib_Mesh")
    bm.to_mesh(bib_mesh)
    bm.free()
    bib = bpy.data.objects.new("Shiba_BandanaBib", bib_mesh)
    bib.location = (0.0, -0.268, 1.268)
    col.objects.link(bib)
    apply_subsurf(bib, levels=2)
    bib.data.materials.append(mats['bandana'])
    bib.parent = torso
    bib.matrix_parent_inverse = torso.matrix_world.inverted()

    # Shiny Gold Jingle Bell tucked cleanly at the bandana knot!
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=14, radius=0.062, location=(0.0, -0.312, 1.215))
    bell = bpy.context.active_object
    bell.name = "Shiba_Bell"
    shade_smooth(bell)
    bell.data.materials.append(mats['bell'])
    link_to(bell, col)
    bell.parent = torso
    bell.matrix_parent_inverse = torso.matrix_world.inverted()

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.062, minor_radius=0.011,
        major_segments=22, minor_segments=8,
        location=(0.0, -0.312, 1.215)
    )
    bell_rim = bpy.context.active_object
    bell_rim.name = "Shiba_BellRim"
    shade_smooth(bell_rim)
    bell_rim.data.materials.append(mats['bell'])
    link_to(bell_rim, col)
    bell_rim.parent = torso
    bell_rim.matrix_parent_inverse = torso.matrix_world.inverted()

    return torso


def build_shiba_pelvis_legs_tail(col, plush_mat, mats):
    """Fitted sporty blue plush shorts + stubby chubby plush legs + tightly curled Shiba cinnamon-roll tail!"""
    pelvis = create_quad_sphere("PART_PELVIS", col, cuts=4)
    pelvis_center = Vector((0.0, 0.0, 0.56))

    for v in pelvis.data.vertices:
        ux, uy, uz = v.co.x, v.co.y, v.co.z
        # Matches lower torso width (0.365) seamlessly — ZERO gap, ZERO hula hoop!
        x = ux * 0.372
        y = uy * 0.342
        z = uz * 0.245
        # Soft leg-cuff flare at bottom sides so shorts hug the thighs naturally
        if uz < -0.15:
            leg_flare = math.exp(-((abs(ux) - 0.48) / 0.35) ** 2) * smoothstep(-0.15, -0.85, uz)
            z -= 0.075 * leg_flare
            x *= 1.0 + 0.04 * leg_flare
        v.co = Vector((x, y, z))

    pelvis.location = pelvis_center
    apply_subsurf(pelvis, levels=1)
    pelvis.data.materials.append(mats['shorts'])

    # Fitted cream athletic waistband hugging exact waist seamlessly (no swim-ring overhang!)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.285, minor_radius=0.042,
        major_segments=36, minor_segments=14,
        location=(0.0, -0.008, 0.728)
    )
    wb = bpy.context.active_object
    wb.name = "Shiba_Waistband"
    wb.scale = (1.07, 1.00, 0.85)
    bpy.ops.object.transform_apply(scale=True)
    shade_smooth(wb)
    wb.data.materials.append(mats['shorts_trim'])
    link_to(wb, col)
    wb.parent = pelvis
    wb.matrix_parent_inverse = pelvis.matrix_world.inverted()

    # Cute athletic shorts drawstring bow in front!
    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.020, location=(side * 0.026, -0.328, 0.708))
        knot = bpy.context.active_object
        knot.name = f"Shiba_Drawstring_{side}"
        knot.scale = (0.7, 0.7, 2.2)
        knot.rotation_euler = Euler((math.radians(15), side * math.radians(-18), 0), 'XYZ')
        bpy.ops.object.transform_apply(scale=True)
        shade_smooth(knot)
        knot.data.materials.append(mats['shorts_trim'])
        link_to(knot, col)
        knot.parent = pelvis
        knot.matrix_parent_inverse = pelvis.matrix_world.inverted()

    # Stubby Chubby Teddy-Plush Legs + Rounded Dog Paws (planted flat at z = 0!)
    c_shiba = hex_srgb('#e48836')
    c_cream = hex_srgb('#fff5e4')

    for side, tag in [(-1, "L"), (1, "R")]:
        leg = create_quad_sphere(f"PART_LEG_{tag}", col, cuts=4)
        for v in leg.data.vertices:
            ux, uy, uz = v.co.x, v.co.y, v.co.z
            # Height maps uz in [-1, 1] -> z in [0.0, 0.44]
            h = (uz + 1.0) * 0.5
            # Plump stubby leg cylinder tapering slightly to soft ankle
            r_x = 0.132 * (1.0 - 0.10 * (1.0 - h))
            r_y = 0.132 * (1.0 - 0.08 * (1.0 - h))
            nx = ux * r_x
            ny = uy * r_y
            nz = h * 0.44

            # Cute rounded paw projecting forward (-Y) near bottom (h < 0.42)
            paw_h = smoothstep(0.42, 0.10, h)
            if uy < 0.0:
                ny -= 0.105 * paw_h * ((-uy) ** 0.75)
                # Subtle 3-toe scallops on front edge of paw!
                toe_wave = (math.cos(ux * math.pi * 2.6) * 0.5 + 0.5) * smoothstep(-0.3, -0.85, uy) * paw_h
                ny -= 0.015 * toe_wave
            nx *= 1.0 + 0.14 * paw_h

            # Plant flat sole cleanly on ground z = 0
            if nz < 0.024:
                nz *= 0.25

            v.co = Vector((nx, ny, nz))

        leg.location = Vector((side * 0.185, 0.0, 0.0))
        apply_subsurf(leg, levels=1)
        set_origin_world(leg, (side * 0.185, 0.0, 0.34))

        def leg_col(lco, wco, wn):
            sock = smoothstep(0.19, 0.11, wco.z)
            return lerp_col(c_shiba, c_cream, sock)

        paint_vertex_colors(leg, leg_col)
        leg.data.materials.append(plush_mat)
        leg.parent = pelvis
        leg.matrix_parent_inverse = pelvis.matrix_world.inverted()

    # Signature Tightly Curled Shiba Cinnamon-Roll Tail!
    tail_curve = bpy.data.curves.new("PART_TAIL_C", type='CURVE')
    tail_curve.dimensions = '3D'
    tail_curve.bevel_depth = 0.070
    tail_curve.bevel_resolution = 6
    tail_curve.use_fill_caps = True
    sp = tail_curve.splines.new('NURBS')
    # Distinct cozy upward Shiba cinnamon-roll curl resting on lower back!
    tail_pts = [
        (0.00, 0.29, 0.65, 0.70),  # Base emerging at back of shorts
        (0.00, 0.46, 0.72, 1.02),  # Sweeps out & up
        (0.02, 0.52, 0.88, 1.18),  # Fluffy outer curl
        (0.04, 0.43, 1.01, 1.14),  # High top curl
        (0.06, 0.30, 0.95, 0.96),  # Curls forward & inward
        (0.06, 0.34, 0.84, 0.74),  # Cute tucked cinnamon-roll tip!
    ]
    sp.points.add(len(tail_pts) - 1)
    for i, (tx, ty, tz, rad) in enumerate(tail_pts):
        sp.points[i].co = (tx, ty, tz, 1.0)
        sp.points[i].radius = rad
    sp.use_endpoint_u = True
    sp.order_u = 3

    tail = bpy.data.objects.new("PART_TAIL", tail_curve)
    col.objects.link(tail)
    bpy.ops.object.select_all(action='DESELECT')
    tail.select_set(True)
    bpy.context.view_layer.objects.active = tail
    bpy.ops.object.convert(target='MESH')
    tail = bpy.context.active_object
    tail.name = "PART_TAIL"
    apply_subsurf(tail, levels=1)
    set_origin_world(tail, (0.0, 0.30, 0.66))

    c_deep = hex_srgb('#c5651e')
    def tail_col(lco, wco, wn):
        # Fluffy cream inner curl & tip, warm Shiba orange along outer top arch!
        tip = smoothstep(0.18, 0.34, lco.z) * smoothstep(0.16, 0.02, lco.y)
        under = smoothstep(0.05, -0.55, wn.z)
        base = lerp_col(c_shiba, c_deep, smoothstep(0.1, 0.65, wn.y) * 0.45)
        return lerp_col(base, c_cream, max(tip * 0.90, under * 0.68))

    paint_vertex_colors(tail, tail_col)
    tail.data.materials.append(plush_mat)
    tail.parent = pelvis
    tail.matrix_parent_inverse = pelvis.matrix_world.inverted()

    return pelvis


def build_shiba_arms(col, plush_mat, mats):
    """Smooth chubby stuffed-toy arms (ZERO knobby lumps!) with rounded mitten paws & pink pads."""
    c_shiba = hex_srgb('#e48836')
    c_cream = hex_srgb('#fff5e4')
    arms = []

    for side, tag in [(-1, "L"), (1, "R")]:
        arm = create_quad_sphere(f"PART_ARM_{tag}", col, cuts=4)
        for v in arm.data.vertices:
            ux, uy, uz = v.co.x, v.co.y, v.co.z
            # h = 0 at top shoulder, h = 1 at bottom plush paw tip
            h = (1.0 - uz) * 0.5
            # Smooth chubby teddy arm: plump shoulder (0.125), slightly fuller rounded paw (0.145)
            rad = 0.118 + 0.026 * smoothstep(0.55, 0.92, h)
            nx = ux * rad
            ny = uy * rad
            nz = (0.5 - h) * 0.48  # total length ~0.48m

            # Gentle natural downward-and-forward plush arm curve!
            nx += side * math.sin(h * math.pi * 0.65) * 0.045
            ny -= (h ** 1.4) * 0.055

            # Cute subtle paw mitten thumb & soft finger rounding at bottom (h > 0.72)
            paw_m = smoothstep(0.70, 0.95, h)
            if ux * side < 0.0:  # inner side thumb bump
                thumb = math.exp(-(((h - 0.78) / 0.12) ** 2)) * smoothstep(0.0, -0.7, ux * side) * smoothstep(0.2, -0.6, uy)
                nx -= side * 0.032 * thumb
                ny -= 0.022 * thumb
            ny -= 0.015 * paw_m * max(0.0, -uy)

            v.co = Vector((nx, ny, nz))

        # Seat shoulder smoothly tucked into the upper torso (zero gap!)
        arm.location = Vector((side * 0.365, -0.01, 0.98))
        arm.rotation_euler = Euler((math.radians(-6), side * math.radians(-26), 0), 'XYZ')
        bpy.context.view_layer.update()
        apply_subsurf(arm, levels=1)

        # Keep clean aligned origin at Rapier shoulder-body center
        set_origin_world(arm, (side * 0.44, 0.0, 0.96))

        c_pad_col = hex_srgb('#f29fa0')
        def arm_col(lco, wco, wn):
            paw = smoothstep(-0.07, -0.16, lco.z)
            col_val = lerp_col(c_shiba, c_cream, paw)
            # Soft rosy plush palm pad painted directly onto inner palm (zero poking geometry!)
            palm = smoothstep(-0.10, -0.19, lco.z) * smoothstep(-0.25, -0.75, wn.x * side)
            return lerp_col(col_val, c_pad_col, palm * 0.55)

        paint_vertex_colors(arm, arm_col)
        arm.data.materials.append(plush_mat)

        arms.append(arm)

    return arms[0], arms[1]


def build_shiba_hero():
    hero_col = ensure_collection("ShibaHero")
    plush_mat = make_plush_material("Mat_ShibaPlush")
    mats = dict(
        eye=make_solid_material("Mat_ButtonEye", "#0c0a10", roughness=0.025, coat=1.0, coat_rough=0.01),
        catchlight=make_solid_material("Mat_EyeCatchlight", "#ffffff", roughness=0.05),
        nose=make_solid_material("Mat_ShibaNose", "#2a1b18", roughness=0.22, coat=0.60, coat_rough=0.14),
        mouth=make_solid_material("Mat_MouthLine", "#38211b", roughness=0.55),
        tongue=make_solid_material("Mat_PinkTongue", "#f28196", roughness=0.36, coat=0.35, coat_rough=0.18),
        bandana=make_solid_material("Mat_RedBandana", "#db3d3d", roughness=0.84, sheen=0.82, bump_scale=110.0, bump_strength=0.22),
        bandana_trim=make_solid_material("Mat_BandanaTrim", "#fff4de", roughness=0.86, sheen=0.65),
        bell=make_solid_material("Mat_GoldBell", "#f4c23e", roughness=0.16, metallic=0.92, coat=0.4),
        shorts=make_solid_material("Mat_SportShorts", "#2f74bd", roughness=0.82, sheen=0.70, bump_scale=95.0, bump_strength=0.18),
        shorts_trim=make_solid_material("Mat_ShortsTrim", "#fff5e2", roughness=0.84, sheen=0.60),
        pad=make_solid_material("Mat_PawPad", "#f29fa0", roughness=0.72, sheen=0.45),
    )

    head = build_shiba_head(hero_col, plush_mat, mats)
    torso = build_shiba_torso(hero_col, plush_mat, mats)
    pelvis = build_shiba_pelvis_legs_tail(hero_col, plush_mat, mats)
    arm_l, arm_r = build_shiba_arms(hero_col, plush_mat, mats)

    return hero_col, [pelvis, torso, head, arm_l, arm_r]


def setup_cycles_cuda(samples=38, res_x=1360, res_y=780):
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
    sc.view_settings.exposure = 0.14


def setup_studio_world_and_lights(studio_col):
    world = bpy.data.worlds.new("StudioWorld")
    bpy.context.scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Strength'].default_value = 0.88

    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = srgb_to_linear(hex_srgb('#f5ded0'))
    ramp.color_ramp.elements[1].position = 0.65
    ramp.color_ramp.elements[1].color = srgb_to_linear(hex_srgb('#bddaf2'))

    nt.links.new(tc.outputs['Generated'], sep.inputs['Vector'])
    nt.links.new(sep.outputs['Z'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bg.inputs['Color'])
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

    key_data = bpy.data.lights.new("KeyLight", type='AREA')
    key_data.energy = 280
    key_data.size = 3.4
    key_data.color = (1.0, 0.94, 0.84)
    key = bpy.data.objects.new("KeyLight", key_data)
    key.location = (3.6, -4.0, 4.0)
    key.rotation_euler = Euler((math.radians(50), 0, math.radians(40)), 'XYZ')
    studio_col.objects.link(key)

    fill_data = bpy.data.lights.new("FillLight", type='AREA')
    fill_data.energy = 105
    fill_data.size = 4.6
    fill_data.color = (0.76, 0.90, 1.0)
    fill = bpy.data.objects.new("FillLight", fill_data)
    fill.location = (-4.2, -2.8, 2.5)
    fill.rotation_euler = Euler((math.radians(64), 0, math.radians(-56)), 'XYZ')
    studio_col.objects.link(fill)

    rim_data = bpy.data.lights.new("RimLight", type='AREA')
    rim_data.energy = 230
    rim_data.size = 2.8
    rim_data.color = (1.0, 0.86, 0.66)
    rim = bpy.data.objects.new("RimLight", rim_data)
    rim.location = (-0.4, 4.0, 3.4)
    rim.rotation_euler = Euler((math.radians(-52), 0, math.radians(172)), 'XYZ')
    studio_col.objects.link(rim)

    bpy.ops.mesh.primitive_plane_add(size=28, location=(0, 0, -0.002))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    floor.data.materials.append(make_solid_material("Mat_StudioFloor", "#ece2d8", roughness=0.84))
    link_to(floor, studio_col)


def duplicate_hierarchy(roots, offset_vec, rot_z_deg, target_col):
    mapping = {}
    all_src = []
    def collect(o):
        all_src.append(o)
        for ch in o.children:
            collect(ch)
    for r in roots:
        collect(r)

    pivot = bpy.data.objects.new(f"TurnPivot_{rot_z_deg}", None)
    pivot.location = Vector(offset_vec)
    pivot.rotation_euler = Euler((0, 0, math.radians(rot_z_deg)), 'XYZ')
    target_col.objects.link(pivot)

    for src in all_src:
        dup = src.copy()
        dup.data = src.data
        target_col.objects.link(dup)
        mapping[src] = dup

    for src, dup in mapping.items():
        if src.parent in mapping:
            dup.parent = mapping[src.parent]
            dup.matrix_parent_inverse = src.matrix_parent_inverse.copy()
        else:
            dup.parent = pivot
            dup.matrix_parent_inverse = Matrix.Identity(4)
        dup.matrix_basis = src.matrix_basis.copy()
    return pivot


def main():
    clear_scene()
    hero_col, roots = build_shiba_hero()

    blend_path = os.path.join(OUT_DIR, "shiba_hero.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    glb_path = os.path.join(GLB_DIR, "shiba_hero.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
        export_vertex_color='ACTIVE',
        export_attributes=True,
    )

    total_polys = sum(len(o.data.polygons) for o in hero_col.objects if o.type == 'MESH')
    print(f"SHIBA_EXPORTED: {glb_path} (polygons={total_polys})")

    # 3-angle turnaround stage with generous camera framing!
    studio_col = ensure_collection("StudioPreview")
    setup_studio_world_and_lights(studio_col)
    setup_cycles_cuda(samples=38, res_x=1360, res_y=780)

    plinth_mat = make_solid_material("Mat_Plinth", "#dfd5ca", roughness=0.72)
    for px in (-1.62, 0.0, 1.62):
        bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.60, depth=0.07, location=(px, 0.0, -0.035))
        pl = bpy.context.active_object
        bev = pl.modifiers.new("Bevel", 'BEVEL')
        bev.width = 0.018
        bev.segments = 3
        bpy.ops.object.modifier_apply(modifier=bev.name)
        shade_smooth(pl)
        pl.data.materials.append(plinth_mat)
        link_to(pl, studio_col)

    center_pivot = bpy.data.objects.new("CenterPivot", None)
    studio_col.objects.link(center_pivot)
    center_pivot.rotation_euler = Euler((0, 0, math.radians(-18)), 'XYZ')
    for r in roots:
        r.parent = center_pivot
        r.matrix_parent_inverse = Matrix.Identity(4)

    duplicate_hierarchy(roots, (-1.62, 0.12, 0.0), 32, studio_col)
    duplicate_hierarchy(roots, (1.62, 0.12, 0.0), 146, studio_col)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 50
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    cam.location = (0.0, -6.75, 1.55)
    direction = Vector((0.0, 0.0, 1.02)) - cam.location
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    studio_col.objects.link(cam)
    bpy.context.scene.camera = cam

    render_path = os.path.join(OUT_DIR, "shiba_turnaround_preview.png")
    bpy.context.scene.render.filepath = render_path
    bpy.ops.render.render(write_still=True)
    print(f"SHIBA_PREVIEW_RENDERED: {render_path}")


if __name__ == "__main__":
    main()
