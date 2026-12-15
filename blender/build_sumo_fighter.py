import math
import os
import sys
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


def clean_mesh_geometry(obj, merge_dist=0.0004):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=merge_dist)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges[:], dist=merge_dist)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.validate(clean_customdata=True)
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


def make_sumo_skin_mat(name="Mat_SumoSkin"):
    """Realistic warm athletic Japanese wrestler skin shader with muscle-crease AO & soft specular sheen."""
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.48
    bsdf.inputs['Specular IOR Level'].default_value = 0.45
    bsdf.inputs['Subsurface Weight'].default_value = 0.22
    bsdf.inputs['Subsurface Scale'].default_value = 0.015

    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = "Col"

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 6
    ao.inputs['Distance'].default_value = 0.22
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.15
    ramp.color_ramp.elements[0].color = (0.68, 0.46, 0.39, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    mix_ao = nt.nodes.new('ShaderNodeMix')
    mix_ao.data_type = 'RGBA'
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs['Factor'].default_value = 0.55

    nt.links.new(vcol.outputs['Color'], mix_ao.inputs[6])
    nt.links.new(ao.outputs['AO'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], mix_ao.inputs[7])
    nt.links.new(mix_ao.outputs[2], bsdf.inputs['Base Color'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_silk_mawashi_mat(name="Mat_Mawashi", hex_color="#a6242a"):
    """Heavy folded woven Japanese silk sumo mawashi material."""
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.52
    bsdf.inputs['Sheen Weight'].default_value = 0.78
    bsdf.inputs['Sheen Roughness'].default_value = 0.38

    vcol = nt.nodes.new('ShaderNodeVertexColor')
    vcol.layer_name = "Col"
    base_col = srgb_to_linear(hex_srgb(hex_color))

    mix_col = nt.nodes.new('ShaderNodeMix')
    mix_col.data_type = 'RGBA'
    mix_col.blend_type = 'MULTIPLY'
    mix_col.inputs['Factor'].default_value = 1.0
    mix_col.inputs[6].default_value = base_col

    nt.links.new(vcol.outputs['Color'], mix_col.inputs[7])
    nt.links.new(mix_col.outputs[2], bsdf.inputs['Base Color'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return mat


def make_solid_mat(name, hex_color, roughness=0.32, metallic=0.0, coat=0.0, coat_rough=0.05):
    mat = bpy.data.materials.new(name)
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = srgb_to_linear(hex_srgb(hex_color))
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Coat Roughness'].default_value = coat_rough
    return mat


def add_ellipsoid(col, loc, scale, rot=(0, 0, 0), segs=20, rings=14):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=1.0, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = Vector(scale)
    bpy.ops.object.transform_apply(scale=True, rotation=True)
    link_to(o, col)
    return o


def add_tapered_limb(col, pts_rads, bevel_res=6):
    cd = bpy.data.curves.new("Limb_C", type='CURVE')
    cd.dimensions = '3D'
    cd.bevel_depth = 1.0
    cd.bevel_resolution = bevel_res
    cd.use_fill_caps = True
    sp = cd.splines.new('NURBS')
    sp.points.add(len(pts_rads) - 1)
    for i, (x, y, z, r) in enumerate(pts_rads):
        sp.points[i].co = (x, y, z, 1.0)
        sp.points[i].radius = r
    sp.use_endpoint_u = True
    sp.order_u = min(3, len(pts_rads))
    o = bpy.data.objects.new("Limb_Tmp", cd)
    col.objects.link(o)
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.convert(target='MESH')
    return bpy.context.active_object


def build_realistic_sumo_body(col, skin_mat):
    """
    Sculpts an authentic, powerful, realistic-athletic human Sumo wrestler (rikishi) —
    ZERO balloon/sphere-doll look!
    Features:
    - Real heavyweight anatomical proportions (1.72m tall, broad muscular trapezius & shoulders,
      sculpted chest/pecs, sturdy heavy core resting naturally into the mawashi rather than a balloon ball)
    - Real sculpted human head: cranium, brow ridge, cheekbones, strong jaw, sculpted nose & ears, thick neck
    - Muscular arms: deltoid cap -> bicep/tricep mass -> elbow contour -> tapered forearm -> wrist ->
      sculpted open slapping palm with thumb & 4 natural fingers
    - Tree-trunk sumo legs: muscular quads/hamstrings -> defined knee cap -> diamond calves ->
      solid ankles -> realistic planted bare human feet with arch, heel & 5 toes!
    - Baked anatomical skin coloration & subtle muscle/crease shading directly in vertex colors!
    """
    parts = []

    # =========================================================================
    # 1. REALISTIC HUMAN HEAD, STRONG JAW, CHEEKBONES, BROW & THICK RIKISHI NECK
    #    (Head center ~ z=1.55, crown ~ 1.71; face looks toward -Y in Blender -> +Z in Three.js)
    # =========================================================================
    # Cranium & strong athletic Japanese sumo face (slightly fuller masculine jaw/cheeks!)
    parts.append(add_ellipsoid(col, (0.0, 0.008, 1.565), (0.124, 0.136, 0.144)))
    # Forehead & strong brow ridge
    parts.append(add_ellipsoid(col, (0.0, -0.090, 1.592), (0.098, 0.050, 0.048)))
    # Sculpted cheekbones (zygomatic arches)
    for side in (-1, 1):
        parts.append(add_ellipsoid(col, (side * 0.072, -0.074, 1.534), (0.062, 0.058, 0.046)))
    # Strong broad heavyweight sumo jaw & square chin
    parts.append(add_ellipsoid(col, (0.0, -0.044, 1.462), (0.105, 0.098, 0.068)))
    parts.append(add_ellipsoid(col, (0.0, -0.098, 1.448), (0.054, 0.052, 0.042)))
    # Full realistic jowl-to-neck transition (subtle double-chin cushion, authentic rikishi build)
    parts.append(add_ellipsoid(col, (0.0, -0.048, 1.412), (0.092, 0.085, 0.044)))
    # Thick powerful wrestler neck (cylindrical taper into sternocleidomastoid & trapezius)
    parts.append(add_tapered_limb(col, [
        (0.0, 0.005, 1.485, 0.094),
        (0.0, 0.008, 1.385, 0.106),
        (0.0, 0.015, 1.295, 0.132),
    ]))
    # Sculpted ears with upper helix + lower lobe contour
    for side in (-1, 1):
        parts.append(add_ellipsoid(
            col,
            (side * 0.122, 0.006, 1.545),
            (0.024, 0.032, 0.046),
            rot=(math.radians(8), side * math.radians(-10), side * math.radians(-14)),
        ))

    # =========================================================================
    # 2. POWERFUL ATHLETIC SUMO TORSO (TRAPEZIUS, CLAVICLES, PECS, LATS, HEAVY CORE)
    #    Built from real anatomical muscle masses — broad chest, natural heavy belly, solid hips!
    # =========================================================================
    # Massive sloping trapezius yoke connecting neck into broad shoulders
    parts.append(add_ellipsoid(col, (0.0, 0.032, 1.285), (0.285, 0.145, 0.105)))
    for side in (-1, 1):
        parts.append(add_ellipsoid(
            col,
            (side * 0.165, 0.018, 1.275),
            (0.145, 0.115, 0.088),
            rot=(0, side * math.radians(24), 0),
        ))
        # Subtle clavicle / upper-chest shelf
        parts.append(add_ellipsoid(
            col,
            (side * 0.135, -0.105, 1.258),
            (0.125, 0.068, 0.052),
            rot=(0, side * math.radians(10), side * math.radians(-12)),
        ))

    # Broad heavy ribcage & upper back (lats flare!)
    parts.append(add_ellipsoid(col, (0.0, 0.015, 1.155), (0.295, 0.215, 0.215)))
    for side in (-1, 1):
        # Broad latissimus dorsi back sweep (creates authentic powerful V-to-heavyweight silhouette!)
        parts.append(add_ellipsoid(
            col,
            (side * 0.185, 0.075, 1.125),
            (0.135, 0.125, 0.185),
            rot=(0, side * math.radians(-10), 0),
        ))
        # Heavy athletic sumo pectoral pads (distinct chest shelf over ribcage!)
        parts.append(add_ellipsoid(
            col,
            (side * 0.128, -0.155, 1.158),
            (0.132, 0.108, 0.095),
            rot=(math.radians(10), side * math.radians(-8), side * math.radians(10)),
        ))

    # Authentic heavy rikishi midsection & lower belly (gravity-weighted pear shape, NOT a round balloon!)
    # Upper abdomen tapering out from under pecs
    parts.append(add_ellipsoid(col, (0.0, -0.058, 0.965), (0.315, 0.268, 0.195)))
    # Heavy lower belly sitting solidly over the mawashi waist (flattened slightly in front, heavy below!)
    parts.append(add_ellipsoid(col, (0.0, -0.095, 0.825), (0.328, 0.285, 0.175)))
    # Oblique love-handle flank rolls wrapping smoothly into back
    for side in (-1, 1):
        parts.append(add_ellipsoid(col, (side * 0.245, -0.005, 0.875), (0.118, 0.165, 0.145)))

    # Sturdy lower back, pelvis & powerful glutes
    parts.append(add_ellipsoid(col, (0.0, 0.058, 0.745), (0.298, 0.228, 0.185)))
    for side in (-1, 1):
        parts.append(add_ellipsoid(col, (side * 0.128, 0.125, 0.715), (0.158, 0.148, 0.158)))

    # =========================================================================
    # 3. MUSCULAR ARMS (DELTOID, BICEP/TRICEP, ELBOW, FOREARM, WRIST & SLAP HAND)
    #    Aligned cleanly with Shoulder/UpperArm/LowerArm/Hand bones!
    # =========================================================================
    for side in (-1, 1):
        # Sculpted rounded deltoid shoulder cap
        parts.append(add_ellipsoid(
            col,
            (side * 0.295, 0.005, 1.225),
            (0.118, 0.115, 0.125),
            rot=(0, side * math.radians(-18), 0),
        ))
        # Muscular upper arm (bicep bulge + tricep mass -> tapers slightly toward elbow)
        parts.append(add_tapered_limb(col, [
            (side * 0.275, 0.005, 1.220, 0.108),
            (side * 0.375, 0.008, 1.115, 0.104),   # Bicep/tricep peak
            (side * 0.468, 0.015, 0.995, 0.086),   # Defined elbow joint
            (side * 0.525, -0.018, 0.905, 0.088),  # Thick brachioradialis upper forearm
            (side * 0.568, -0.052, 0.790, 0.058),  # Solid tapered athletic wrist!
        ]))
        # Bicep front contour + tricep rear contour
        parts.append(add_ellipsoid(
            col,
            (side * 0.382, -0.025, 1.105),
            (0.068, 0.062, 0.095),
            rot=(0, side * math.radians(-38), 0),
        ))

        # Sculpted open-palm Sumo slapping hand (realistic palm heel + thumb + 4 distinct fingers!)
        hx, hy, hz = side * 0.592, -0.074, 0.722
        parts.append(add_ellipsoid(
            col,
            (hx, hy, hz),
            (0.056, 0.042, 0.072),
            rot=(math.radians(-14), side * math.radians(-18), 0),
        ))
        # Meaty palm heel (thenar eminence)
        parts.append(add_ellipsoid(col, (hx - side * 0.028, hy - 0.024, hz + 0.022), (0.034, 0.032, 0.042)))
        # Articulated thumb angling forward-inward
        parts.append(add_tapered_limb(col, [
            (hx - side * 0.032, hy - 0.022, hz + 0.024, 0.026),
            (hx - side * 0.062, hy - 0.056, hz - 0.002, 0.021),
            (hx - side * 0.074, hy - 0.078, hz - 0.028, 0.016),
        ], bevel_res=4))
        # 4 sculpted fingers (slight natural curve, realistic length taper)
        finger_specs = [(-0.036, 0.062, 0.0155), (-0.012, 0.072, 0.016), (0.012, 0.068, 0.0155), (0.034, 0.054, 0.014)]
        for f_yoff, f_len, f_rad in finger_specs:
            parts.append(add_tapered_limb(col, [
                (hx + side * 0.010, hy - 0.010 + f_yoff, hz - 0.048, f_rad),
                (hx + side * 0.016, hy - 0.024 + f_yoff, hz - 0.048 - f_len * 0.55, f_rad * 0.90),
                (hx + side * 0.014, hy - 0.034 + f_yoff, hz - 0.048 - f_len, f_rad * 0.74),
            ], bevel_res=4))

    # =========================================================================
    # 4. TREE-TRUNK SUMO LEGS (QUADS, KNEECAP, DIAMOND CALVES, ANKLES & BARE FEET)
    # =========================================================================
    for side in (-1, 1):
        # Continuous anatomical leg contour (thick sumo thigh -> defined knee -> strong calf -> solid ankle!)
        parts.append(add_tapered_limb(col, [
            (side * 0.162, 0.012, 0.695, 0.158),   # Hip root
            (side * 0.190, -0.006, 0.515, 0.136),  # Thick muscular thigh
            (side * 0.198, -0.012, 0.360, 0.098),  # Defined knee joint
            (side * 0.198, 0.016, 0.235, 0.104),   # Bulging diamond sumo calf!
            (side * 0.196, 0.008, 0.105, 0.064),   # Narrowed solid ankle
        ]))
        # Front quadriceps teardrop & kneecap (patella) definition
        parts.append(add_ellipsoid(col, (side * 0.192, -0.055, 0.495), (0.092, 0.088, 0.135)))
        parts.append(add_ellipsoid(col, (side * 0.198, -0.072, 0.362), (0.056, 0.048, 0.054)))
        # Rear gastrocnemius calf muscle bulge
        parts.append(add_ellipsoid(col, (side * 0.198, 0.062, 0.245), (0.078, 0.072, 0.098)))

        # Realistic anatomical bare human foot (heel + arch + forefoot + 5 natural toes!)
        fx = side * 0.196
        # Heel pad
        parts.append(add_ellipsoid(col, (fx, 0.032, 0.048), (0.062, 0.068, 0.048)))
        # Midfoot & dorsal instep slope
        parts.append(add_ellipsoid(
            col,
            (fx, -0.055, 0.048),
            (0.068, 0.118, 0.048),
            rot=(math.radians(10), 0, 0),
        ))
        # Wide forefoot ball
        parts.append(add_ellipsoid(col, (fx, -0.145, 0.036), (0.082, 0.068, 0.036)))
        # 5 realistic graduated toes (big toe inside -> pinky toe outside!)
        toe_specs = [
            (-0.052, -0.210, 0.025, 0.034),  # Big toe (inner side)
            (-0.020, -0.214, 0.019, 0.030),
            (0.008, -0.208, 0.017, 0.027),
            (0.033, -0.198, 0.016, 0.024),
            (0.056, -0.184, 0.015, 0.021),   # Pinky toe (outer side)
        ]
        for tx_o, ty_o, tr_x, tr_y in toe_specs:
            parts.append(add_ellipsoid(col, (fx + tx_o * side, ty_o, 0.026), (tr_x, tr_y, tr_x * 0.88)))

    # =========================================================================
    # 5. FUSE INTO ONE SEAMLESS ANATOMICAL ALL-QUAD GAME-READY HUMAN BODY!
    # =========================================================================
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    body = parts[0]
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    body.name = "Sumo_Body"

    # Crisp anatomical resolution (~6.2k quads on body -> sharp human landmarks + buttery 165Hz WebGL!)
    rem = body.modifiers.new("Remesh", 'REMESH')
    rem.mode = 'VOXEL'
    rem.voxel_size = 0.0275
    rem.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=rem.name)

    sm = body.modifiers.new("Smooth", 'SMOOTH')
    sm.factor = 0.45
    sm.iterations = 4
    bpy.ops.object.modifier_apply(modifier=sm.name)

    # Plant bare soles completely flat at z = 0.000!
    min_z = min(v.co.z for v in body.data.vertices)
    for v in body.data.vertices:
        v.co.z -= min_z
        if v.co.z < 0.014:
            v.co.z *= 0.20

    # =========================================================================
    # 6. SCULPT CRISP REAL HUMAN LANDMARKS DIRECTLY ONTO THE SEAMLESS MESH!
    #    (Nose bridge + tip + nostrils, recessed eye sockets, brow furrow, mouth/lips,
    #     clavicle hollow, sternum/pec crease, belly navel, spine groove!)
    # =========================================================================
    for v in body.data.vertices:
        x, y, z = v.co.x, v.co.y, v.co.z

        # --- FACE ANATOMY (front y < -0.06, z in 1.41..1.64) ---
        if y < -0.06 and 1.41 < z < 1.64:
            # Sculpted nose bridge + firm rounded tip
            if abs(x) < 0.045 and 1.505 < z < 1.585:
                bridge_w = 0.018 + (1.585 - z) * 0.16
                d_bridge = abs(x) / bridge_w
                z_env = smoothstep(1.585, 1.555, z) * smoothstep(1.505, 1.528, z)
                if d_bridge < 1.8:
                    v.co.y -= 0.028 * math.exp(-(d_bridge * d_bridge) * 1.3) * z_env
            # Nose tip + wings (alae)
            d_ntip = math.hypot(x / 0.026, (z - 1.520) / 0.020)
            if d_ntip < 2.0:
                v.co.y -= 0.024 * math.exp(-(d_ntip * d_ntip) * 1.5)
            # Recessed eye sockets (gives realistic depth under brow ridge!)
            d_sock = math.hypot((abs(x) - 0.045) / 0.028, (z - 1.558) / 0.022)
            if d_sock < 2.0:
                v.co.y += 0.018 * math.exp(-(d_sock * d_sock) * 1.6)
            # Strong masculine brow ridge protrusion right above sockets
            d_brow = math.hypot((abs(x) - 0.046) / 0.036, (z - 1.586) / 0.016)
            if d_brow < 1.8:
                v.co.y -= 0.012 * math.exp(-(d_brow * d_brow) * 1.5)
            # Subtle upper-lip & philtrum contour
            d_lip = math.hypot(x / 0.036, (z - 1.482) / 0.014)
            if d_lip < 1.8:
                v.co.y -= 0.008 * math.exp(-(d_lip * d_lip) * 1.6)

        # --- TORSO MUSCULATURE & REALISTIC CREASES ---
        # Clavicle hollow (suprasternal notch at base of neck!)
        if y < -0.06 and 1.24 < z < 1.32:
            d_notch = math.hypot(x / 0.032, (z - 1.275) / 0.025)
            if d_notch < 2.0:
                v.co.y += 0.014 * math.exp(-(d_notch * d_notch) * 1.6)

        # Center sternum line between heavy pectorals + lower pectoral fold crease!
        if y < -0.14 and 1.04 < z < 1.23:
            d_stern = abs(x) / 0.026
            if d_stern < 2.0:
                v.co.y += 0.015 * math.exp(-(d_stern * d_stern) * 1.5) * smoothstep(1.06, 1.12, z) * smoothstep(1.23, 1.18, z)
            # Horizontal under-pec crease (breaks up the "balloon chest" look completely!)
            if 0.03 < abs(x) < 0.24:
                d_pfold = abs(z - (1.072 + 0.012 * ((abs(x) - 0.13) / 0.10) ** 2)) / 0.018
                if d_pfold < 2.0:
                    v.co.y += 0.013 * math.exp(-(d_pfold * d_pfold) * 1.8) * smoothstep(0.24, 0.17, abs(x))

        # Authentic recessed belly button (navel)
        if y < -0.20 and 0.82 < z < 0.94:
            d_nav = math.hypot(x / 0.024, (z - 0.878) / 0.020)
            if d_nav < 2.2:
                v.co.y += 0.022 * math.exp(-(d_nav * d_nav) * 1.7)

        # Dorsal spinal column groove down the muscular back!
        if y > 0.12 and 0.82 < z < 1.26:
            d_spine = abs(x) / 0.032
            if d_spine < 2.0:
                v.co.y -= 0.016 * math.exp(-(d_spine * d_spine) * 1.5) * smoothstep(0.82, 0.92, z) * smoothstep(1.26, 1.18, z)

    body.data.update()

    sm2 = body.modifiers.new("PostSmooth", 'SMOOTH')
    sm2.factor = 0.24
    sm2.iterations = 2
    bpy.ops.object.modifier_apply(modifier=sm2.name)
    clean_mesh_geometry(body)

    # =========================================================================
    # 7. REALISTIC ANATOMICAL HUMAN SKIN COLORING (NO FLAT LATEX BALLOON!)
    #    Rich warm sunlit athletic Japanese skin + subtle vascular redness + anatomical shadow warmth!
    # =========================================================================
    c_skin_mid = hex_srgb('#dba07c')     # Natural sunlit warm tan skin
    c_skin_lit = hex_srgb('#eab492')     # Soft top-plane shoulder/chest/cheek highlight
    c_skin_rosy = hex_srgb('#c96b5c')    # Natural capillary warmth (cheeks, ears, knuckles, knees, heels)
    c_skin_deep = hex_srgb('#a8694c')    # Warm rich crease/under-pec/under-belly/clavicle shadow
    c_nipple = hex_srgb('#9e5a4a')       # Subtle natural anatomical detail

    def realistic_skin_col(lco, wco, wn):
        x, y, z = wco.x, wco.y, wco.z
        # Top-down directional muscle catchlight (gives solid human volume even under flat lighting!)
        up_lit = smoothstep(0.15, 0.88, wn.z) * 0.34
        col_val = lerp_col(c_skin_mid, c_skin_lit, up_lit)

        # Natural subtle skin blush on cheeks, nose, ears, elbows, palms, knees, toes & heels
        cheek = math.exp(-(((abs(x) - 0.068) / 0.040) ** 2 + ((z - 1.525) / 0.028) ** 2)) * smoothstep(-0.04, -0.11, y) * 0.38
        nose = math.exp(-((x / 0.026) ** 2 + ((z - 1.520) / 0.022) ** 2)) * smoothstep(-0.10, -0.15, y) * 0.32
        ear = smoothstep(0.108, 0.135, abs(x)) * smoothstep(1.48, 1.53, z) * smoothstep(1.61, 1.55, z) * 0.36
        knee = math.exp(-(((z - 0.362) / 0.055) ** 2)) * smoothstep(0.0, -0.08, y) * 0.24
        elbow = math.exp(-(((z - 0.995) / 0.055) ** 2)) * smoothstep(0.38, 0.48, abs(x)) * 0.20
        hand = smoothstep(0.79, 0.67, z) * smoothstep(0.50, 0.60, abs(x)) * 0.28
        foot = smoothstep(0.09, 0.025, z) * 0.26
        blush = min(0.58, cheek + nose + ear + knee + elbow + hand + foot)
        col_val = lerp_col(col_val, c_skin_rosy, blush)

        # Deep warm anatomical crease shading (under-pecs, sternum, under-chin, armpits, spine, navel, under-belly!)
        under = smoothstep(0.05, -0.72, wn.z) * 0.42
        under_pec = math.exp(-(((z - 1.072) / 0.024) ** 2)) * smoothstep(0.24, 0.12, abs(x)) * smoothstep(-0.12, -0.22, y) * 0.38
        sternum = math.exp(-((x / 0.028) ** 2)) * smoothstep(1.06, 1.14, z) * smoothstep(1.24, 1.18, z) * smoothstep(-0.14, -0.22, y) * 0.28
        neck_sh = math.exp(-(((z - 1.40) / 0.042) ** 2)) * smoothstep(0.13, 0.05, abs(x)) * 0.30
        armpit = math.exp(-(((abs(x) - 0.265) / 0.055) ** 2 + ((z - 1.135) / 0.065) ** 2)) * 0.36
        navel = math.exp(-((x / 0.026) ** 2 + ((z - 0.878) / 0.022) ** 2)) * smoothstep(-0.22, -0.32, y) * 0.46
        spine_sh = math.exp(-((x / 0.036) ** 2)) * smoothstep(0.10, 0.20, y) * smoothstep(0.84, 0.94, z) * smoothstep(1.26, 1.16, z) * 0.26
        eye_sock = math.exp(-(((abs(x) - 0.045) / 0.028) ** 2 + ((z - 1.558) / 0.022) ** 2)) * smoothstep(-0.08, -0.14, y) * 0.26

        crease = min(0.62, under + under_pec + sternum + neck_sh + armpit + navel + spine_sh + eye_sock)
        col_val = lerp_col(col_val, c_skin_deep, crease)

        # Subtle natural chest detail
        if y < -0.18 and 1.08 < z < 1.16:
            d_nip = math.hypot((abs(x) - 0.145) / 0.015, (z - 1.118) / 0.014)
            if d_nip < 1.35:
                col_val = lerp_col(col_val, c_nipple, 0.55 * smoothstep(1.35, 0.55, d_nip))

        return col_val

    paint_vertex_colors(body, realistic_skin_col)
    body.data.materials.append(skin_mat)
    body.data.validate()
    return body


def build_authentic_mawashi(body_obj, col, mawashi_mat, cord_mat):
    """
    Authentic Layered Heavy-Silk Sumo Mawashi Belt!
    - 3 sculpted overlapping horizontal silk cloth folds wrapping tightly around waist/lower belly
    - Baked vertex-color fold shadows so the thick silk pleats read crisply at every camera angle
    - Snug center loincloth strap + 9 stiffened tapered braided Sagari fringes + classic heavy back Obi knot!
    """
    parts = []

    # 1. Layered 3-fold horizontal silk Mawashi wrap measured radially via raycast onto Sumo_Body!
    bm = bmesh.new()
    segs = 32
    rings = 11
    z0, z1 = 0.655, 0.855
    ring_verts = []
    center_xy = Vector((0.0, -0.025, 0.0))

    for r in range(rings):
        t = r / (rings - 1)
        z = z0 + (z1 - z0) * t
        # Authentic 3-ply horizontal rolled silk pleats that cinch TIGHT into belly at top & bottom edges!
        edge_cinch = math.sin(t * math.pi)
        pleat = abs(math.sin(t * math.pi * 3.0)) * edge_cinch
        bulge = -0.004 + 0.016 * edge_cinch + 0.009 * pleat
        rv = []
        origin = Vector((center_xy.x, center_xy.y, z))
        for s in range(segs):
            a = (s / segs) * math.pi * 2.0
            rdir = Vector((math.cos(a), math.sin(a), 0.0))
            hit, loc, _norm, _idx = body_obj.ray_cast(origin, rdir, distance=0.65)
            pt = (loc + rdir * bulge) if hit else (origin + rdir * (0.34 + bulge))
            rv.append(bm.verts.new(pt))
        ring_verts.append(rv)

    for r in range(rings - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((ring_verts[r][s], ring_verts[r][sn], ring_verts[r + 1][sn], ring_verts[r + 1][s]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm_m = bpy.data.meshes.new("Sumo_MawashiBand_M")
    bm.to_mesh(bm_m)
    bm.free()

    band = bpy.data.objects.new("Sumo_Mawashi", bm_m)
    col.objects.link(band)

    sol = band.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = 0.022
    sol.offset = 1.0
    bpy.ops.object.select_all(action='DESELECT')
    band.select_set(True)
    bpy.context.view_layer.objects.active = band
    bpy.ops.object.modifier_apply(modifier=sol.name)

    clean_mesh_geometry(band)
    band.data.materials.append(mawashi_mat)
    parts.append(band)

    # 2. Snug traditional center loincloth strap
    def cast_mid(z_val, y_dir):
        hit, loc, _n, _i = body_obj.ray_cast(Vector((0.0, -0.025, z_val)), Vector((0.0, y_dir, 0.0)), distance=0.65)
        return loc if hit else Vector((0.0, y_dir * 0.31 - 0.025, z_val))

    f_top = cast_mid(0.70, -1.0)
    f_low = cast_mid(0.61, -1.0)
    b_low = cast_mid(0.60, 1.0)
    b_top = cast_mid(0.70, 1.0)
    hit_c, c_loc, _cn, _ci = body_obj.ray_cast(Vector((0.0, 0.0, 0.74)), Vector((0.0, 0.0, -1.0)), distance=0.45)
    crotch_z = (c_loc.z - 0.015) if hit_c else 0.545

    strap_c = bpy.data.curves.new("Mawashi_Strap_C", type='CURVE')
    strap_c.dimensions = '3D'
    strap_c.bevel_depth = 0.036
    strap_c.bevel_resolution = 4
    strap_c.use_fill_caps = True
    sp = strap_c.splines.new('NURBS')
    spts = [
        (0.0, f_top.y - 0.008, 0.70),
        (0.0, f_low.y - 0.020, 0.605),
        (0.0, -0.015, crotch_z),
        (0.0, b_low.y + 0.014, 0.595),
        (0.0, b_top.y + 0.008, 0.70),
    ]
    sp.points.add(len(spts) - 1)
    for i, p in enumerate(spts):
        sp.points[i].co = (p[0], p[1], p[2], 1.0)
    sp.use_endpoint_u = True
    sp.order_u = 3
    strap = bpy.data.objects.new("Mawashi_Strap", strap_c)
    col.objects.link(strap)
    bpy.ops.object.select_all(action='DESELECT')
    strap.select_set(True)
    bpy.context.view_layer.objects.active = strap
    bpy.ops.object.convert(target='MESH')
    strap = bpy.context.active_object
    strap.scale = (1.58, 1.0, 1.0)
    bpy.ops.object.transform_apply(scale=True)
    clean_mesh_geometry(strap)
    strap.data.materials.append(mawashi_mat)
    parts.append(strap)

    # 3. 9 Authentic Stiffened Vertical Sumo "Sagari" Fringes tucked into front mawashi fold!
    for i in range(9):
        ang = math.radians(-32 + i * 8.0)
        rdir = Vector((math.sin(ang), -math.cos(ang), 0.0))
        hit_top, loc_top, _n, _idx = body_obj.ray_cast(Vector((0.0, -0.025, 0.705)), rdir, distance=0.65)
        base_top = loc_top if hit_top else Vector((rdir.x * 0.34, rdir.y * 0.34 - 0.025, 0.705))
        p0 = base_top + rdir * 0.052 + Vector((0, 0, 0.018))
        len_s = 0.168 - abs(i - 4) * 0.008
        p1 = base_top + rdir * 0.064 + Vector((0, 0, -len_s * 0.48))
        p2 = base_top + rdir * 0.058 + Vector((0, 0, -len_s))

        sag_c = bpy.data.curves.new(f"Sagari_{i}_C", type='CURVE')
        sag_c.dimensions = '3D'
        sag_c.bevel_depth = 1.0
        sag_c.bevel_resolution = 2
        sag_c.use_fill_caps = True
        sps = sag_c.splines.new('NURBS')
        sag_pts = [
            (p0.x, p0.y, p0.z, 0.0110),
            (p1.x, p1.y, p1.z, 0.0102),
            (p2.x, p2.y, p2.z, 0.0072),
        ]
        sps.points.add(len(sag_pts) - 1)
        for k, (px, py, pz, pr) in enumerate(sag_pts):
            sps.points[k].co = (px, py, pz, 1.0)
            sps.points[k].radius = pr
        sps.use_endpoint_u = True
        sps.order_u = 3
        so = bpy.data.objects.new(f"Sagari_{i}", sag_c)
        col.objects.link(so)
        bpy.ops.object.select_all(action='DESELECT')
        so.select_set(True)
        bpy.context.view_layer.objects.active = so
        bpy.ops.object.convert(target='MESH')
        so = bpy.context.active_object
        clean_mesh_geometry(so)
        so.data.materials.append(cord_mat)
        parts.append(so)

    # 4. Authentic Heavy Folded Sumo Back Knot (Obi) with central cinch!
    hit_b, bloc, _bn, _bi = body_obj.ray_cast(Vector((0.0, -0.025, 0.755)), Vector((0.0, 1.0, 0.0)), distance=0.65)
    knot_pos = (bloc if hit_b else Vector((0.0, 0.28, 0.755))) + Vector((0.0, 0.062, 0.0))
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=knot_pos)
    knot = bpy.context.active_object
    knot.scale = (0.17, 0.105, 0.19)
    bpy.ops.object.transform_apply(scale=True)
    bev = knot.modifiers.new("Bevel", 'BEVEL')
    bev.width = 0.035
    bev.segments = 2
    bpy.ops.object.modifier_apply(modifier=bev.name)
    clean_mesh_geometry(knot)
    knot.data.materials.append(mawashi_mat)
    link_to(knot, col)
    parts.append(knot)

    for side in (-1, 1):
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            location=knot_pos + Vector((side * 0.105, 0.012, -0.008)),
            rotation=Euler((0, side * math.radians(14), side * math.radians(-16)), 'XYZ'),
        )
        wing = bpy.context.active_object
        wing.scale = (0.14, 0.072, 0.155)
        bpy.ops.object.transform_apply(scale=True)
        bw = wing.modifiers.new("Bevel", 'BEVEL')
        bw.width = 0.026
        bw.segments = 2
        bpy.ops.object.modifier_apply(modifier=bw.name)
        clean_mesh_geometry(wing)
        wing.data.materials.append(mawashi_mat)
        link_to(wing, col)
        parts.append(wing)

    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = band
    bpy.ops.object.join()
    band.name = "Sumo_Mawashi"

    # Paint crisp fold/pleat shading in white-to-deep-gray vertex colors (multiplies cleanly with ANY team color!)
    def mawashi_shade_col(lco, wco, wn):
        z = wco.z
        t = (z - z0) / max(0.01, (z1 - z0))
        pleat_dark = (1.0 - abs(math.sin(max(0.0, min(1.0, t)) * math.pi * 3.0))) * 0.24
        under_dark = smoothstep(0.05, -0.75, wn.z) * 0.28
        top_sheen = smoothstep(0.25, 0.88, wn.z) * 0.10
        v = max(0.54, min(1.0, 0.94 + top_sheen - pleat_dark - under_dark))
        return (v, v, v)

    paint_vertex_colors(band, mawashi_shade_col)
    band.data.validate(clean_customdata=True)
    return band


def build_realistic_hair_and_face(body_obj, col, mats):
    """
    Authentic oiled Japanese Oicho-Mage (ginkgo-leaf Chonmage) topknot + fierce realistic sumo eyes,
    sculpted thick angled eyebrows, and determined clenched mouth!
    """
    extras = []

    def surf(pt):
        ok, loc, norm, _ = body_obj.closest_point_on_mesh(Vector(pt))
        return loc, norm.normalized()

    # --- 1. SLICKED-BACK OILED HAIR CAP + ICONIC OICHO-MAGE TOPKNOT + MOTOYUI TIE ---
    hair_parts = []
    hc = Vector((0.0, 0.008, 1.568))
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=4, use_grid_fill=True)
    for v in bm.verts:
        u = v.co.normalized()
        x = u.x * 0.126
        y = u.y * 0.140
        z = u.z * 0.144
        # Clean masculine Japanese sumo hairline: neat curved forehead, slick swept temples, low nape!
        if u.y < -0.18:
            # Slight widow's peak / neat curved sumo hairline
            z = max(z, 0.056 - 0.012 * abs(u.x))
            y = max(y, -0.112)
        elif u.y > 0.05:
            z = max(z, -0.098)
        else:
            z = max(z, -0.008)
        v.co = hc + Vector((x, y, z))
    hm = bpy.data.meshes.new("Sumo_HairCap_M")
    bm.to_mesh(hm)
    bm.free()
    hcap = bpy.data.objects.new("Sumo_Hair", hm)
    col.objects.link(hcap)
    shade_smooth(hcap)
    hcap.data.materials.append(mats['hair'])
    hair_parts.append(hcap)

    # Iconic Ginkgo-Leaf Topknot ("Oicho-Mage") curving proudly forward on crown!
    tk_c = bpy.data.curves.new("Chonmage_C", type='CURVE')
    tk_c.dimensions = '3D'
    tk_c.bevel_depth = 1.0
    tk_c.bevel_resolution = 5
    tk_c.use_fill_caps = True
    spt = tk_c.splines.new('NURBS')
    tk_pts = [
        (0.0, 0.055, 1.685, 0.038),   # Gathered crown base
        (0.0, 0.058, 1.745, 0.030),   # Tight tied stalk
        (0.0, 0.022, 1.785, 0.044),   # Broad fanned ginkgo fold curving forward
        (0.0, -0.042, 1.775, 0.046),  # Flat wide fan edge
        (0.0, -0.082, 1.745, 0.026),
    ]
    spt.points.add(len(tk_pts) - 1)
    for i, (tx, ty, tz, tr) in enumerate(tk_pts):
        spt.points[i].co = (tx, ty, tz, 1.0)
        spt.points[i].radius = tr
    spt.use_endpoint_u = True
    spt.order_u = 3
    tk = bpy.data.objects.new("Sumo_Topknot", tk_c)
    col.objects.link(tk)
    bpy.ops.object.select_all(action='DESELECT')
    tk.select_set(True)
    bpy.context.view_layer.objects.active = tk
    bpy.ops.object.convert(target='MESH')
    tk = bpy.context.active_object
    # Slightly flatten ginkgo-leaf fan vertically for authentic wide silhouette!
    for v in tk.data.vertices:
        if v.co.y < 0.02 and v.co.z > 1.73:
            v.co.x *= 1.38
    shade_smooth(tk)
    tk.data.materials.append(mats['hair'])
    hair_parts.append(tk)

    # White traditional Motoyui paper cord wrapped around stalk
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.034, minor_radius=0.009,
        major_segments=20, minor_segments=8,
        location=(0.0, 0.056, 1.728),
        rotation=Euler((math.radians(-10), 0, 0), 'XYZ'),
    )
    tie = bpy.context.active_object
    shade_smooth(tie)
    tie.data.materials.append(mats['cord'])
    link_to(tie, col)
    hair_parts.append(tie)

    # Clean sideburns tucked neatly right in front of ears (zero stray cheekbone dots!)
    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.016, location=(side * 0.120, -0.014, 1.552))
        sb = bpy.context.active_object
        sb.scale = (0.42, 0.85, 2.0)
        bpy.ops.object.transform_apply(scale=True)
        shade_smooth(sb)
        sb.data.materials.append(mats['hair'])
        link_to(sb, col)
        hair_parts.append(sb)

    bpy.ops.object.select_all(action='DESELECT')
    for o in hair_parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = hcap
    bpy.ops.object.join()
    hcap.name = "Sumo_Hair"
    hcap.data.validate()
    extras.append(hcap)

    # --- 2. EXPRESSIVE REALISTIC SUMO EYES, THICK FIERCE EYEBROWS & DETERMINED MOUTH ---
    brow_parts = []
    for side, tag in [(-1, "L"), (1, "R")]:
        ep, en = surf((side * 0.045, -0.145, 1.558))
        eyep = ep - en * 0.003

        # Almond-proportioned realistic eyeball nestled inside sculpted eye socket
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.017, location=eyep)
        scl = bpy.context.active_object
        scl.scale = (1.14, 0.68, 0.78)
        bpy.ops.object.transform_apply(scale=True)
        shade_smooth(scl)
        scl.data.materials.append(mats['sclera'])
        link_to(scl, col)

        # Focused dark-brown/black iris+pupil
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.0098, location=eyep + Vector((side * -0.002, -0.0085, 0.0)))
        pup = bpy.context.active_object
        pup.scale = (1.0, 0.50, 1.0)
        bpy.ops.object.transform_apply(scale=True)
        shade_smooth(pup)
        pup.data.materials.append(mats['pupil'])
        link_to(pup, col)

        # Crisp tiny eye catchlight
        bpy.ops.mesh.primitive_uv_sphere_add(segments=6, ring_count=4, radius=0.0030, location=eyep + Vector((side * -0.0045, -0.0135, 0.0038)))
        gl = bpy.context.active_object
        shade_smooth(gl)
        gl.data.materials.append(mats['sclera'])
        link_to(gl, col)

        bpy.ops.object.select_all(action='DESELECT')
        for o in (scl, pup, gl):
            o.select_set(True)
        bpy.context.view_layer.objects.active = scl
        bpy.ops.object.join()
        scl.name = f"Sumo_Eye_{tag}"
        extras.append(scl)

        # Thick bold Japanese warrior sumo eyebrows angled fiercely inward!
        bc = bpy.data.curves.new(f"SumoBrow_{tag}_C", type='CURVE')
        bc.dimensions = '3D'
        bc.bevel_depth = 0.0092
        bc.bevel_resolution = 3
        bc.use_fill_caps = True
        spb = bc.splines.new('NURBS')
        bpts = [
            (side * 0.016, -0.150, 1.576),
            (side * 0.046, -0.146, 1.590),
            (side * 0.078, -0.125, 1.594),
        ]
        spb.points.add(len(bpts) - 1)
        for i, p in enumerate(bpts):
            ps, ns = surf(p)
            po = ps + ns * 0.005
            spb.points[i].co = (po.x, po.y, po.z, 1.0)
        spb.use_endpoint_u = True
        spb.order_u = 3
        bo = bpy.data.objects.new(f"Sumo_Brow_{tag}", bc)
        col.objects.link(bo)
        bpy.ops.object.select_all(action='DESELECT')
        bo.select_set(True)
        bpy.context.view_layer.objects.active = bo
        bpy.ops.object.convert(target='MESH')
        bo = bpy.context.active_object
        shade_smooth(bo)
        bo.data.materials.append(mats['hair'])
        brow_parts.append(bo)

    bpy.ops.object.select_all(action='DESELECT')
    for o in brow_parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = brow_parts[0]
    bpy.ops.object.join()
    brow_parts[0].name = "Sumo_Brows"
    extras.append(brow_parts[0])

    # Determined warrior clenched mouth (dark mouth + crisp clenched teeth!)
    mp, mn = surf((0.0, -0.150, 1.474))
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=mp + mn * 0.001)
    mouth_bg = bpy.context.active_object
    mouth_bg.scale = (0.068, 0.018, 0.022)
    bpy.ops.object.transform_apply(scale=True)
    bm = mouth_bg.modifiers.new("Bevel", 'BEVEL')
    bm.width = 0.007
    bm.segments = 1
    bpy.ops.object.modifier_apply(modifier=bm.name)
    shade_smooth(mouth_bg)
    mouth_bg.data.materials.append(mats['mouth'])
    link_to(mouth_bg, col)

    bpy.ops.mesh.primitive_cube_add(size=1.0, location=mp + mn * 0.006 + Vector((0, 0, 0.0015)))
    teeth = bpy.context.active_object
    teeth.scale = (0.056, 0.012, 0.013)
    bpy.ops.object.transform_apply(scale=True)
    bt = teeth.modifiers.new("Bevel", 'BEVEL')
    bt.width = 0.004
    bt.segments = 1
    bpy.ops.object.modifier_apply(modifier=bt.name)
    shade_smooth(teeth)
    teeth.data.materials.append(mats['sclera'])
    link_to(teeth, col)

    bpy.ops.object.select_all(action='DESELECT')
    mouth_bg.select_set(True)
    teeth.select_set(True)
    bpy.context.view_layer.objects.active = mouth_bg
    bpy.ops.object.join()
    mouth_bg.name = "Sumo_Mouth"
    extras.append(mouth_bg)

    return extras


def build_sumo_armature_and_bind(col, body, mawashi, head_extras):
    """Exact 19-bone Humanoid Armature cleanly weighted to the realistic Sumo wrestler & Mawashi!"""
    arm_data = bpy.data.armatures.new("SumoRig_Data")
    arm_obj = bpy.data.objects.new("SumoRig", arm_data)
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

    # Keep Hips exact at z = 0.72 so RagdollFighter RIDE_HEIGHT & visual grounding stay millimeter-accurate!
    hips = add_bone("Hips", (0, 0, 0.72), (0, -0.015, 0.92))
    spine = add_bone("Spine", (0, -0.015, 0.92), (0, 0.0, 1.15), hips, True)
    chest = add_bone("Chest", (0, 0.0, 1.15), (0, 0.008, 1.33), spine, True)
    neck = add_bone("Neck", (0, 0.008, 1.33), (0, 0.005, 1.44), chest, True)
    add_bone("Head", (0, 0.005, 1.44), (0, -0.008, 1.71), neck, True)

    for side, tag in [(-1, "L"), (1, "R")]:
        sh = add_bone(f"Shoulder_{tag}", (side * 0.08, 0.0, 1.24), (side * 0.28, 0.005, 1.22), chest, False)
        ua = add_bone(f"UpperArm_{tag}", (side * 0.28, 0.005, 1.22), (side * 0.468, 0.015, 0.995), sh, True)
        la = add_bone(f"LowerArm_{tag}", (side * 0.468, 0.015, 0.995), (side * 0.568, -0.052, 0.790), ua, True)
        add_bone(f"Hand_{tag}", (side * 0.568, -0.052, 0.790), (side * 0.610, -0.095, 0.645), la, True)

        th = add_bone(f"Thigh_{tag}", (side * 0.165, 0.012, 0.695), (side * 0.198, -0.012, 0.360), hips, False)
        shn = add_bone(f"Shin_{tag}", (side * 0.198, -0.012, 0.360), (side * 0.196, 0.008, 0.105), th, True)
        add_bone(f"Foot_{tag}", (side * 0.196, 0.008, 0.105), (side * 0.196, -0.175, 0.028), shn, True)

    bpy.ops.object.mode_set(mode='OBJECT')

    body.data.validate(clean_customdata=True)
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    try:
        bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    except Exception:
        bpy.ops.object.parent_set(type='ARMATURE_ENVELOPE')

    # Strip accidental arm weight bleed inside torso/belly while keeping arms/elbows/hands 100% crisp!
    arm_vg_names = {"UpperArm_L", "LowerArm_L", "Hand_L", "UpperArm_R", "LowerArm_R", "Hand_R"}
    arm_vgs = [body.vertex_groups[n] for n in arm_vg_names if n in body.vertex_groups]
    for v in body.data.vertices:
        in_belly = (1.0 - smoothstep(0.26, 0.39, abs(v.co.x))) * (1.0 - smoothstep(0.92, 1.10, v.co.z))
        keep_arm = 1.0 - in_belly
        if keep_arm < 0.999:
            for vg in arm_vgs:
                try:
                    w = vg.weight(v.index)
                except RuntimeError:
                    continue
                if w > 0.0:
                    nw = w * keep_arm
                    if nw < 0.001:
                        vg.remove([v.index])
                    else:
                        vg.add([v.index], nw, 'REPLACE')

    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    try:
        bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.52, repeat=5)
        bpy.ops.object.vertex_group_normalize_all(lock_active=False)
        bpy.ops.object.vertex_group_limit_total(limit=4)
        bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    except Exception:
        pass

    # Clean Hips+Spine-only weights on Sumo_Mawashi (ZERO thigh or arm stretching!)
    mawashi.data.validate(clean_customdata=True)
    bpy.ops.object.select_all(action='DESELECT')
    mawashi.select_set(True)
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.parent_set(type='ARMATURE_NAME')

    vg_hips = mawashi.vertex_groups["Hips"]
    vg_spine = mawashi.vertex_groups["Spine"]
    for v in mawashi.data.vertices:
        w_spine = smoothstep(0.78, 0.87, v.co.z) * 0.25
        w_hips = 1.0 - w_spine
        vg_hips.add([v.index], w_hips, 'REPLACE')
        if w_spine > 0.001:
            vg_spine.add([v.index], w_spine, 'REPLACE')

    bpy.context.view_layer.update()
    b_head = arm_obj.pose.bones["Head"]
    head_bone_inv = (arm_obj.matrix_world @ b_head.matrix @ Matrix.Translation((0, b_head.length, 0))).inverted()
    for ex in head_extras:
        ex.data.validate()
        ex.parent = arm_obj
        ex.parent_type = 'BONE'
        ex.parent_bone = "Head"
        ex.matrix_parent_inverse = head_bone_inv.copy()

    return arm_obj


def rotate_bone_char(arm_obj, bone_name, rx_deg=0.0, ry_deg=0.0, rz_deg=0.0):
    pb = arm_obj.pose.bones.get(bone_name)
    if not pb:
        return
    pb.rotation_mode = 'QUATERNION'
    bpy.context.view_layer.update()
    r_curr = pb.matrix.to_3x3()
    r_char = Euler((math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)), 'XYZ').to_matrix()
    r_local = r_curr.transposed() @ r_char @ r_curr
    pb.rotation_quaternion = r_local.to_quaternion()


def pose_sumo_stance(arm_obj):
    bpy.ops.object.select_all(action='DESELECT')
    arm_obj.select_set(True)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')
    for b in arm_obj.pose.bones:
        b.rotation_mode = 'QUATERNION'
        b.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)

    rotate_bone_char(arm_obj, "Spine", rx_deg=6, rz_deg=4)
    rotate_bone_char(arm_obj, "Chest", rx_deg=4, rz_deg=-4)
    rotate_bone_char(arm_obj, "Head", rx_deg=-5, rz_deg=5)

    rotate_bone_char(arm_obj, "UpperArm_L", rx_deg=-32, ry_deg=10, rz_deg=24)
    rotate_bone_char(arm_obj, "LowerArm_L", rx_deg=-34, ry_deg=-4, rz_deg=14)
    rotate_bone_char(arm_obj, "UpperArm_R", rx_deg=-40, ry_deg=-12, rz_deg=-26)
    rotate_bone_char(arm_obj, "LowerArm_R", rx_deg=-30, ry_deg=4, rz_deg=-14)

    rotate_bone_char(arm_obj, "Thigh_L", rx_deg=-14, ry_deg=8, rz_deg=0)
    rotate_bone_char(arm_obj, "Shin_L", rx_deg=16, ry_deg=-6, rz_deg=0)
    rotate_bone_char(arm_obj, "Thigh_R", rx_deg=-10, ry_deg=-8, rz_deg=0)
    rotate_bone_char(arm_obj, "Shin_R", rx_deg=12, ry_deg=6, rz_deg=0)
    bpy.ops.object.mode_set(mode='OBJECT')


def setup_cycles_fast(samples=24, res_x=1200, res_y=720):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.035
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 4
    sc.render.resolution_x = res_x
    sc.render.resolution_y = res_y
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.exposure = 0.08


def setup_studio(studio_col):
    world = bpy.data.worlds.new("SumoStudioWorld")
    bpy.context.scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Strength'].default_value = 0.55
    bg.inputs['Color'].default_value = srgb_to_linear(hex_srgb('#d4dee8'))
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

    key_d = bpy.data.lights.new("KeyArea", type='AREA')
    key_d.energy = 360
    key_d.size = 3.0
    key_d.color = (1.0, 0.94, 0.86)
    key = bpy.data.objects.new("KeyArea", key_d)
    key.location = (3.4, -3.6, 3.8)
    key.rotation_euler = Euler((math.radians(52), 0, math.radians(42)), 'XYZ')
    studio_col.objects.link(key)

    fill_d = bpy.data.lights.new("FillArea", type='AREA')
    fill_d.energy = 125
    fill_d.size = 4.2
    fill_d.color = (0.76, 0.88, 1.0)
    fill = bpy.data.objects.new("FillArea", fill_d)
    fill.location = (-3.8, -2.5, 2.5)
    fill.rotation_euler = Euler((math.radians(66), 0, math.radians(-55)), 'XYZ')
    studio_col.objects.link(fill)

    rim_d = bpy.data.lights.new("RimArea", type='AREA')
    rim_d.energy = 260
    rim_d.size = 2.6
    rim_d.color = (1.0, 0.88, 0.72)
    rim = bpy.data.objects.new("RimArea", rim_d)
    rim.location = (-0.5, 3.6, 3.4)
    rim.rotation_euler = Euler((math.radians(-50), 0, math.radians(170)), 'XYZ')
    studio_col.objects.link(rim)

    bpy.ops.mesh.primitive_plane_add(size=24, location=(0, 0, -0.002))
    fl = bpy.context.active_object
    fl.data.materials.append(make_solid_mat("Mat_Floor", "#dcd7d0", roughness=0.86))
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
    hero_col = ensure_collection("SumoFighter")

    skin_mat = make_sumo_skin_mat("Mat_SumoSkin")
    mawashi_mat = make_silk_mawashi_mat("Mat_Mawashi", "#a6242a")
    cord_mat = make_silk_mawashi_mat("Mat_SagariCord", "#efe3cc")
    mats = dict(
        hair=make_solid_mat("Mat_SumoHair", "#141318", roughness=0.22, coat=0.65, coat_rough=0.12),
        cord=cord_mat,
        sclera=make_solid_mat("Mat_EyeSclera", "#f8f6f2", roughness=0.08, coat=0.9),
        pupil=make_solid_mat("Mat_EyePupil", "#141010", roughness=0.03, coat=1.0, coat_rough=0.01),
        mouth=make_solid_mat("Mat_MouthDark", "#521d1e", roughness=0.52),
    )

    body = build_realistic_sumo_body(hero_col, skin_mat)
    mawashi = build_authentic_mawashi(body, hero_col, mawashi_mat, cord_mat)
    head_extras = build_realistic_hair_and_face(body, hero_col, mats)
    arm_obj = build_sumo_armature_and_bind(hero_col, body, mawashi, head_extras)

    blend_path = os.path.join(OUT_DIR, "sumo_fighter.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    glb_path = os.path.join(GLB_DIR, "sumo_fighter.glb")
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
    body_min_z = min(v.co.z for v in body.data.vertices)
    body_max_z = max(v.co.z for v in body.data.vertices)
    print(f"SUMO_EXPORTED: {glb_path} (polygons={total_polys}, body_z=[{body_min_z:.4f}, {body_max_z:.4f}])")

    if "--no-preview" in sys.argv:
        return

    pose_sumo_stance(arm_obj)
    studio_col = ensure_collection("SumoStudio")
    setup_studio(studio_col)
    setup_cycles_fast(samples=14, res_x=960, res_y=560)

    arm_obj.rotation_euler = Euler((0, 0, math.radians(-14)), 'XYZ')
    duplicate_rig_instance(arm_obj, (-1.62, 0.14, 0.0), 34, studio_col)
    duplicate_rig_instance(arm_obj, (1.62, 0.14, 0.0), 150, studio_col)

    cam_d = bpy.data.cameras.new("SumoCam")
    cam_d.lens = 54
    cam = bpy.data.objects.new("SumoCam", cam_d)
    cam.location = (0.0, -6.30, 1.22)
    cam.rotation_euler = (Vector((0.0, 0.0, 0.92)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    studio_col.objects.link(cam)
    bpy.context.scene.camera = cam

    render_path = os.path.join(OUT_DIR, "sumo_realistic_preview.png")
    bpy.context.scene.render.filepath = render_path
    bpy.ops.render.render(write_still=True)
    print(f"SUMO_PREVIEW_RENDERED: {render_path}")


if __name__ == "__main__":
    main()
