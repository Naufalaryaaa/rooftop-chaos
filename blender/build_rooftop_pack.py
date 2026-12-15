import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

OUT_DIR = r"X:\SOLOPROJECT\rooftop-sumo\blender\out"
GLB_DIR = r"X:\SOLOPROJECT\rooftop-sumo\public\models"
SHIBA_BLEND = os.path.join(OUT_DIR, "shiba_hero.blend")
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
    mesh = obj.data
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.update()


def add_bevel(obj, width=0.02, segments=2, smooth=True):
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


def make_mat(name, hex_color, roughness=0.65, metallic=0.0, coat=0.0, sheen=0.0,
             bump_scale=0.0, bump_strength=0.0, ao_darken=0.35, emission=None, emission_strength=0.0):
    if name in bpy.data.materials:
        return bpy.data.materials[name]
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Coat Weight'].default_value = coat
    bsdf.inputs['Sheen Weight'].default_value = sheen

    base_col = srgb_to_linear(hex_srgb(hex_color))

    if emission is not None and emission_strength > 0:
        bsdf.inputs['Base Color'].default_value = base_col
        bsdf.inputs['Emission Color'].default_value = srgb_to_linear(hex_srgb(emission))
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    elif ao_darken > 0.01:
        ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
        ao.samples = 4
        ao.inputs['Distance'].default_value = 0.45

        ramp = nt.nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].position = 0.1
        ramp.color_ramp.elements[0].color = (1.0 - ao_darken, 1.0 - ao_darken * 1.05, 1.0 - ao_darken * 1.1, 1.0)
        ramp.color_ramp.elements[1].position = 0.85
        ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

        # Subtle color variation noise so painted stucco/concrete looks hand-crafted
        tc = nt.nodes.new('ShaderNodeTexCoord')
        ns = nt.nodes.new('ShaderNodeTexNoise')
        ns.inputs['Scale'].default_value = 6.5
        ns.inputs['Detail'].default_value = 4.0

        c_var = nt.nodes.new('ShaderNodeMix')
        c_var.data_type = 'RGBA'
        c_var.inputs['Factor'].default_value = 0.08
        c_var.inputs[6].default_value = base_col
        c_var.inputs[7].default_value = (base_col[0] * 0.78, base_col[1] * 0.76, base_col[2] * 0.74, 1.0)

        mix_ao = nt.nodes.new('ShaderNodeMix')
        mix_ao.data_type = 'RGBA'
        mix_ao.blend_type = 'MULTIPLY'
        mix_ao.inputs['Factor'].default_value = 0.72

        nt.links.new(tc.outputs['Object'], ns.inputs['Vector'])
        nt.links.new(ns.outputs['Fac'], c_var.inputs['Factor'])
        nt.links.new(ao.outputs['AO'], ramp.inputs['Fac'])
        nt.links.new(c_var.outputs[2], mix_ao.inputs[6])
        nt.links.new(ramp.outputs['Color'], mix_ao.inputs[7])
        nt.links.new(mix_ao.outputs[2], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = base_col

    if bump_scale > 0 and bump_strength > 0:
        tc = nt.nodes.new('ShaderNodeTexCoord')
        ns = nt.nodes.new('ShaderNodeTexNoise')
        ns.inputs['Scale'].default_value = bump_scale
        ns.inputs['Detail'].default_value = 6.0
        ns.inputs['Roughness'].default_value = 0.65
        bp = nt.nodes.new('ShaderNodeBump')
        bp.inputs['Strength'].default_value = bump_strength
        bp.inputs['Distance'].default_value = 0.012
        nt.links.new(tc.outputs['Object'], ns.inputs['Vector'])
        nt.links.new(ns.outputs['Fac'], bp.inputs['Height'])
        nt.links.new(bp.outputs['Normal'], bsdf.inputs['Normal'])

    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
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
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def make_cyl(name, radius, depth, loc, mat, col, parent=None, rot=(0, 0, 0), verts=24, bevel=0.012):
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
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def make_lathe(name, profile_rz, segments, loc, mat, col, parent=None, rot=(0, 0, 0), close_bottom=True, close_top=True):
    """Build a smooth revolved mesh from list of (radius, z) tuples."""
    bm = bmesh.new()
    rings = []
    for r, z in profile_rz:
        ring = []
        for s in range(segments):
            a = (s / segments) * math.pi * 2.0
            v = bm.verts.new((math.cos(a) * r, math.sin(a) * r, z))
            ring.append(v)
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    if close_bottom and profile_rz[0][0] > 1e-4:
        c_bot = bm.verts.new((0, 0, profile_rz[0][1]))
        r0 = rings[0]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[sn], r0[s], c_bot))

    if close_top and profile_rz[-1][0] > 1e-4:
        c_top = bm.verts.new((0, 0, profile_rz[-1][1]))
        rt = rings[-1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((rt[s], rt[sn], c_top))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name + "_Mesh")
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
    cd = bpy.data.curves.new(name + "_Curve", type='CURVE')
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


# =============================================================================
# SHARED MATERIALS PALETTE (Party Animals Warm Golden-Afternoon Toy-Realism)
# =============================================================================
def build_palette():
    return dict(
        stucco_cream=make_mat("Mat_StuccoCream", "#efe3d3", roughness=0.84, bump_scale=28.0, bump_strength=0.14),
        stucco_peach=make_mat("Mat_StuccoPeach", "#f2c9a6", roughness=0.84, bump_scale=24.0, bump_strength=0.14),
        stucco_sage=make_mat("Mat_StuccoSage", "#b6ceb9", roughness=0.84, bump_scale=24.0, bump_strength=0.12),
        concrete_top=make_mat("Mat_ConcreteTop", "#d8cfc5", roughness=0.76, bump_scale=36.0, bump_strength=0.12),
        concrete_slab=make_mat("Mat_ConcreteSlab", "#9c948e", roughness=0.88, bump_scale=26.0, bump_strength=0.18),
        concrete_dark=make_mat("Mat_ConcreteDark", "#6e6865", roughness=0.90, bump_scale=22.0, bump_strength=0.20),
        terracotta=make_mat("Mat_Terracotta", "#cf6c4a", roughness=0.74, bump_scale=35.0, bump_strength=0.14),
        door_teal=make_mat("Mat_DoorTeal", "#3e6f84", roughness=0.45, metallic=0.28, coat=0.2),
        steel_dark=make_mat("Mat_SteelDark", "#3a414d", roughness=0.42, metallic=0.72),
        steel_galv=make_mat("Mat_SteelGalv", "#9aa3ad", roughness=0.38, metallic=0.78),
        tank_blue=make_mat("Mat_TankBlue", "#2a86c8", roughness=0.36, coat=0.38, bump_scale=40.0, bump_strength=0.05),
        tank_lid=make_mat("Mat_TankLid", "#1b5485", roughness=0.42, coat=0.25),
        pvc_grey=make_mat("Mat_PVCGrey", "#cbd1d6", roughness=0.45, coat=0.15),
        valve_red=make_mat("Mat_ValveRed", "#d93d3d", roughness=0.36, metallic=0.25, coat=0.25),
        ac_shell=make_mat("Mat_ACShell", "#e8e5df", roughness=0.42, metallic=0.15, coat=0.15),
        ac_dark=make_mat("Mat_ACDark", "#252930", roughness=0.75, metallic=0.35),
        copper=make_mat("Mat_Copper", "#b8734b", roughness=0.34, metallic=0.82),
        wood_oak=make_mat("Mat_WoodOak", "#b88252", roughness=0.72, bump_scale=18.0, bump_strength=0.18),
        soil=make_mat("Mat_Soil", "#4d382b", roughness=0.96, bump_scale=55.0, bump_strength=0.35),
        leaf_rich=make_mat("Mat_LeafRich", "#3d9452", roughness=0.46, coat=0.18, sheen=0.2),
        leaf_bright=make_mat("Mat_LeafBright", "#68b55d", roughness=0.48, coat=0.15, sheen=0.2),
        cloth_coral=make_mat("Mat_ClothCoral", "#e85d56", roughness=0.86, sheen=0.82, bump_scale=90.0, bump_strength=0.18),
        cloth_sky=make_mat("Mat_ClothSky", "#4ea3d8", roughness=0.86, sheen=0.82, bump_scale=90.0, bump_strength=0.18),
        cloth_yellow=make_mat("Mat_ClothYellow", "#f2c144", roughness=0.86, sheen=0.82, bump_scale=90.0, bump_strength=0.18),
        awning_red=make_mat("Mat_AwningRed", "#d65a47", roughness=0.78, sheen=0.5),
        awning_cream=make_mat("Mat_AwningCream", "#faf0e1", roughness=0.80, sheen=0.4),
        cone_orange=make_mat("Mat_ConeOrange", "#f26322", roughness=0.36, coat=0.3),
        cone_stripe=make_mat("Mat_ConeStripe", "#f8fafc", roughness=0.28, coat=0.4),
        rubber_black=make_mat("Mat_RubberBlack", "#26282e", roughness=0.85),
        bucket_teal=make_mat("Mat_BucketTeal", "#48b8b2", roughness=0.34, coat=0.35),
        glass_dark=make_mat("Mat_GlassDark", "#284056", roughness=0.06, metallic=0.15, coat=1.0),
        bulb_warm=make_mat("Mat_BulbWarm", "#fff4c2", roughness=0.12, emission="#ffcf6e", emission_strength=6.5, ao_darken=0.0),
        sign_navy=make_mat("Mat_SignNavy", "#1f3a5c", roughness=0.42, coat=0.2),
        sign_gold=make_mat("Mat_SignGold", "#f5ca5c", roughness=0.32, metallic=0.65),
    )


# =============================================================================
# 1. ROOFTOP FLOOR TILE (1.72 x 1.72 x 0.78, top at z = 0)
# =============================================================================
def build_roof_tile(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_RoofTile", None)
    root.location = Vector(loc)
    col.objects.link(root)

    # Chunky concrete slab base
    make_box("Tile_Slab", (1.64, 1.64, 0.62), (loc[0], loc[1], loc[2] - 0.45), pal['concrete_slab'], col, root, bevel=0.045)
    # Stylized beveled terrazzo paver top cap (top sits at z = 0)
    make_box("Tile_Cap", (1.72, 1.72, 0.16), (loc[0], loc[1], loc[2] - 0.08), pal['concrete_top'], col, root, bevel=0.035, bevel_segs=3)
    # Recessed mortar groove inset ring
    make_box("Tile_Inset", (1.52, 1.52, 0.025), (loc[0], loc[1], loc[2] - 0.004), pal['concrete_top'], col, root, bevel=0.012, bevel_segs=2)
    return root


# =============================================================================
# 2. PENTHOUSE STAIRWELL ACCESS HOUSE
# =============================================================================
def build_stairwell_house(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_StairwellHouse", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    # Plinth base
    make_box("Stair_Plinth", (3.65, 2.75, 0.34), (x, y, z + 0.17), pal['concrete_dark'], col, root, bevel=0.03)
    # Main stucco volume
    make_box("Stair_Body", (3.52, 2.62, 2.72), (x, y, z + 1.62), pal['stucco_cream'], col, root, bevel=0.06, bevel_segs=3)
    # Decorative mid-wall trim band
    make_box("Stair_Band", (3.58, 2.68, 0.12), (x, y, z + 0.42), pal['terracotta'], col, root, bevel=0.02)
    # Thick overhanging roof cornice & terracotta parapet cap
    make_box("Stair_RoofDeck", (3.92, 3.04, 0.24), (x, y, z + 3.06), pal['concrete_top'], col, root, bevel=0.045, bevel_segs=3)
    make_box("Stair_RoofCap", (3.78, 2.90, 0.14), (x, y, z + 3.24), pal['terracotta'], col, root, bevel=0.03)

    # Rooftop galvanized exhaust turbine cowl on top right
    make_cyl("Stair_VentBase", 0.26, 0.30, (x + 1.12, y + 0.3, z + 3.44), pal['steel_galv'], col, root, verts=18)
    make_cyl("Stair_VentCap", 0.36, 0.10, (x + 1.12, y + 0.3, z + 3.64), pal['steel_galv'], col, root, verts=18, bevel=0.025)

    # Recessed Heavy Steel Security Door (-Y front face)
    dy = y - 1.30
    make_box("Door_Frame", (1.28, 0.14, 2.26), (x - 0.55, dy + 0.01, z + 1.24), pal['steel_dark'], col, root, bevel=0.022)
    make_box("Door_Leaf", (1.10, 0.10, 2.12), (x - 0.55, dy - 0.035, z + 1.22), pal['door_teal'], col, root, bevel=0.016)
    # Door horizontal reinforcement panels
    make_box("Door_PanelBot", (0.86, 0.04, 0.68), (x - 0.55, dy - 0.08, z + 0.62), pal['door_teal'], col, root, bevel=0.012)
    # Porthole window on door
    make_cyl("Door_PortRim", 0.22, 0.06, (x - 0.55, dy - 0.085, z + 1.66), pal['steel_galv'], col, root, rot=(math.pi / 2, 0, 0), verts=22)
    make_cyl("Door_PortGlass", 0.17, 0.07, (x - 0.55, dy - 0.09, z + 1.66), pal['glass_dark'], col, root, rot=(math.pi / 2, 0, 0), verts=20, bevel=0.0)
    # Stainless push-bar handle
    make_cyl("Door_Handle", 0.028, 0.78, (x - 0.55, dy - 0.14, z + 1.16), pal['steel_galv'], col, root, rot=(0, math.pi / 2, 0), verts=12, bevel=0.008)

    # Striped sun awning canopy above the door!
    awning_stripes = 7
    stripe_w = 0.23
    for i in range(awning_stripes):
        sx = (x - 0.55) + (i - (awning_stripes - 1) * 0.5) * stripe_w
        smat = pal['awning_red'] if i % 2 == 0 else pal['awning_cream']
        make_box(f"Awning_S{i}", (stripe_w - 0.004, 0.86, 0.065), (sx, dy - 0.36, z + 2.52),
                 smat, col, root, rot=(math.radians(-18), 0, 0), bevel=0.015)
    # Awning diagonal steel brackets
    for sx in (x - 1.25, x + 0.15):
        make_tube(f"Awning_Brk_{sx:.1f}", [(sx, dy, z + 2.15), (sx, dy - 0.68, z + 2.38)], 0.025, pal['steel_dark'], col, root)

    # Warm glowing bulkhead cage lamp right of door
    lx, ly, lz = x + 0.62, dy - 0.06, z + 2.02
    make_cyl("Lamp_Base", 0.13, 0.06, (lx, ly + 0.02, lz), pal['steel_dark'], col, root, rot=(math.pi / 2, 0, 0), verts=16)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.095, location=(lx, ly - 0.05, lz))
    bulb = bpy.context.active_object
    bulb.name = "Lamp_Bulb"
    shade_smooth(bulb)
    bulb.data.materials.append(pal['bulb_warm'])
    link_to(bulb, col)
    bulb.parent = root
    bulb.matrix_parent_inverse = root.matrix_world.inverted()

    # Apartment nameplate plaque on right side of facade + crisp 3D lettering!
    make_box("Sign_Frame", (1.32, 0.08, 0.44), (x + 0.86, dy - 0.03, z + 1.48), pal['sign_gold'], col, root, bevel=0.018)
    make_box("Sign_Face", (1.22, 0.09, 0.34), (x + 0.86, dy - 0.04, z + 1.48), pal['sign_navy'], col, root, bevel=0.01)

    font_curve = bpy.data.curves.new(type="FONT", name="Sign_Text_C")
    font_curve.body = "APT. SUNSET"
    font_curve.size = 0.165
    font_curve.extrude = 0.014
    font_curve.align_x = 'CENTER'
    font_curve.align_y = 'CENTER'
    txt_obj = bpy.data.objects.new("Sign_Text", font_curve)
    txt_obj.location = (x + 0.86, dy - 0.092, z + 1.485)
    txt_obj.rotation_euler = Euler((math.pi / 2, 0, 0), 'XYZ')
    col.objects.link(txt_obj)
    bpy.ops.object.select_all(action='DESELECT')
    txt_obj.select_set(True)
    bpy.context.view_layer.objects.active = txt_obj
    bpy.ops.object.convert(target='MESH')
    txt_obj = bpy.context.active_object
    txt_obj.name = "Sign_Text"
    txt_obj.data.materials.append(pal['awning_cream'])
    bpy.context.view_layer.update()
    txt_obj.parent = root
    txt_obj.matrix_parent_inverse = root.matrix_world.inverted()

    # Side electrical junction box & vertical conduit pipe
    make_box("Elec_Box", (0.14, 0.44, 0.56), (x + 1.81, y - 0.25, z + 1.45), pal['steel_galv'], col, root, bevel=0.018)
    make_tube("Elec_Pipe", [
        (x + 1.80, y - 0.25, z + 0.15),
        (x + 1.80, y - 0.25, z + 1.70),
        (x + 1.80, y + 0.35, z + 1.70),
        (x + 1.80, y + 0.35, z + 2.85),
    ], 0.032, pal['steel_dark'], col, root)

    return root


# =============================================================================
# 3. BLUE CORRUGATED WATER TANK (TOREN AIR) ON STEEL X-FRAME
# =============================================================================
def build_water_tank(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_WaterTank", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    stand_h = 1.22
    leg_off = 0.58

    # 4 Steel Stand Legs + Bolted Footplates
    for sx in (-leg_off, leg_off):
        for sy in (-leg_off, leg_off):
            make_box(f"TankLeg_{sx:.1f}_{sy:.1f}", (0.10, 0.10, stand_h), (x + sx, y + sy, z + stand_h * 0.5), pal['steel_dark'], col, root, bevel=0.014)
            make_box(f"TankFoot_{sx:.1f}_{sy:.1f}", (0.22, 0.22, 0.05), (x + sx, y + sy, z + 0.025), pal['steel_galv'], col, root, bevel=0.008)

    # Top deck frame & planks
    make_box("Tank_Platform", (1.42, 1.42, 0.10), (x, y, z + stand_h + 0.04), pal['steel_dark'], col, root, bevel=0.02)

    # Diagonal X-Braces on front & sides
    for face_y in (-leg_off, leg_off):
        make_tube(f"XBraceF1_{face_y:.1f}", [(x - leg_off, y + face_y, z + 0.12), (x + leg_off, y + face_y, z + stand_h - 0.06)], 0.024, pal['steel_galv'], col, root)
        make_tube(f"XBraceF2_{face_y:.1f}", [(x + leg_off, y + face_y, z + 0.12), (x - leg_off, y + face_y, z + stand_h - 0.06)], 0.024, pal['steel_galv'], col, root)
    for face_x in (-leg_off, leg_off):
        make_tube(f"XBraceS1_{face_x:.1f}", [(x + face_x, y - leg_off, z + 0.12), (x + face_x, y + leg_off, z + stand_h - 0.06)], 0.024, pal['steel_galv'], col, root)
        make_tube(f"XBraceS2_{face_x:.1f}", [(x + face_x, y + leg_off, z + 0.12), (x + face_x, y - leg_off, z + stand_h - 0.06)], 0.024, pal['steel_galv'], col, root)

    # Ribbed Corrugated Blue Polyethylene Tank (Lathe Profile!)
    base_z = z + stand_h + 0.09
    profile = [
        (0.58, 0.00),
        (0.68, 0.07),
        (0.70, 0.18),
        (0.74, 0.25), (0.70, 0.32),  # Rib 1
        (0.70, 0.48),
        (0.75, 0.56), (0.70, 0.64),  # Rib 2
        (0.70, 0.80),
        (0.75, 0.88), (0.70, 0.96),  # Rib 3
        (0.70, 1.12),
        (0.74, 1.19), (0.69, 1.26),  # Rib 4
        (0.65, 1.40),
        (0.52, 1.56),
        (0.32, 1.66),
        (0.27, 1.72),
        (0.27, 1.78),
    ]
    make_lathe("Tank_Drum", profile, 32, (x, y, base_z), pal['tank_blue'], col, root)

    # Dark blue ribbed screw-on top hatch lid
    lid_profile = [(0.29, 0.0), (0.31, 0.05), (0.30, 0.11), (0.24, 0.14), (0.04, 0.15)]
    make_lathe("Tank_Lid", lid_profile, 24, (x, y, base_z + 1.76), pal['tank_lid'], col, root)

    # Curved PVC outlet pipe + red shutoff valve wheel
    make_tube("Tank_PipeOut", [
        (x + 0.66, y - 0.12, base_z + 0.20),
        (x + 0.90, y - 0.12, base_z + 0.20),
        (x + 0.90, y - 0.12, z + 0.10),
        (x + 0.90, y + 0.35, z + 0.10),
    ], 0.045, pal['pvc_grey'], col, root)
    make_tube("Tank_PipeIn", [
        (x - 0.62, y - 0.05, base_z + 1.38),
        (x - 0.88, y - 0.05, base_z + 1.38),
        (x - 0.88, y - 0.05, z + 0.08),
    ], 0.036, pal['pvc_grey'], col, root)

    # Red shutoff wheel
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.11, minor_radius=0.022,
        major_segments=20, minor_segments=8,
        location=(x + 0.90, y - 0.24, z + 0.82),
        rotation=(math.pi / 2, 0, 0)
    )
    wheel = bpy.context.active_object
    wheel.name = "Tank_ValveWheel"
    shade_smooth(wheel)
    wheel.data.materials.append(pal['valve_red'])
    link_to(wheel, col)
    wheel.parent = root
    wheel.matrix_parent_inverse = root.matrix_world.inverted()

    return root


# =============================================================================
# 4. DETAILED OUTDOOR AC CONDENSER UNIT (with separate spin-ready Fan Blade!)
# =============================================================================
def build_ac_unit(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_ACUnit", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    # Rubber feet
    for sx in (-0.42, 0.42):
        for sy in (-0.16, 0.16):
            make_box(f"AC_Foot_{sx:.1f}_{sy:.1f}", (0.14, 0.10, 0.07), (x + sx, y + sy, z + 0.035), pal['rubber_black'], col, root, bevel=0.012)

    # Main beveled enamel metal casing
    make_box("AC_Body", (1.16, 0.50, 0.84), (x, y, z + 0.49), pal['ac_shell'], col, root, bevel=0.035, bevel_segs=3)
    # Top overhang lid
    make_box("AC_TopLid", (1.20, 0.54, 0.06), (x, y, z + 0.93), pal['ac_shell'], col, root, bevel=0.016)
    # Recessed dark circular fan shroud cavity on front (-Y)
    fx, fy, fz = x - 0.18, y - 0.24, z + 0.50
    make_cyl("AC_FanCavity", 0.31, 0.06, (fx, fy, fz), pal['ac_dark'], col, root, rot=(math.pi / 2, 0, 0), verts=28, bevel=0.006)

    # Separate Fan Rotor parented to AC unit (for Three.js rotation!)
    fan_hub = make_cyl("Prop_ACFanBlade", 0.085, 0.06, (fx, fy - 0.015, fz), pal['steel_galv'], col, root, rot=(math.pi / 2, 0, 0), verts=16)
    for i in range(5):
        a = (i / 5.0) * math.pi * 2.0
        bx = fx + math.cos(a) * 0.165
        bz = fz + math.sin(a) * 0.165
        make_box(
            f"AC_Blade_{i}", (0.20, 0.018, 0.085), (bx, fy - 0.015, bz),
            pal['steel_dark'], col, fan_hub,
            rot=(math.radians(24), -a, 0), bevel=0.006
        )

    # Concentric circular protective wire grille
    for r in (0.11, 0.18, 0.25, 0.32):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=r, minor_radius=0.009,
            major_segments=28, minor_segments=6,
            location=(fx, fy - 0.045, fz),
            rotation=(math.pi / 2, 0, 0)
        )
        gr = bpy.context.active_object
        gr.name = f"AC_GrilleRing_{r:.2f}"
        shade_smooth(gr)
        gr.data.materials.append(pal['steel_dark'])
        link_to(gr, col)
        gr.parent = root
        gr.matrix_parent_inverse = root.matrix_world.inverted()

    for spoke_a in (0, math.pi / 2):
        make_cyl(
            f"AC_GrilleSpoke_{spoke_a:.1f}", 0.009, 0.64, (fx, fy - 0.045, fz),
            pal['steel_dark'], col, root, rot=(0, spoke_a, 0), verts=8, bevel=0.0
        )

    # Right-side control panel & 6 slanted intake louver slats
    make_box("AC_ServicePanel", (0.28, 0.04, 0.66), (x + 0.36, y - 0.25, z + 0.50), pal['ac_shell'], col, root, bevel=0.012)
    for i in range(6):
        lz = z + 0.22 + i * 0.105
        make_box(f"AC_Louver_{i}", (0.04, 0.34, 0.045), (x + 0.585, y, lz), pal['steel_dark'], col, root, rot=(0, math.radians(28), 0), bevel=0.005)

    # Curved copper refrigerant pipes exiting right side
    make_tube("AC_Pipe1", [(x + 0.58, y + 0.08, z + 0.24), (x + 0.78, y + 0.08, z + 0.24), (x + 0.78, y + 0.38, z + 0.18)], 0.024, pal['copper'], col, root)
    make_tube("AC_Pipe2", [(x + 0.58, y + 0.15, z + 0.32), (x + 0.73, y + 0.15, z + 0.32), (x + 0.73, y + 0.42, z + 0.25)], 0.018, pal['copper'], col, root)
    return root


# =============================================================================
# 5. TERRACOTTA PLANTER WITH SCULPTED BROAD TROPICAL LEAVES
# =============================================================================
def build_sculpted_leaf(name, length, width, arch, mat, col, parent, loc, rot):
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=4, y_segments=6, size=0.5)
    for v in bm.verts:
        u = max(0.0, min(1.0, v.co.y + 0.5))  # 0 at stem base, 1 at leaf tip
        s = max(-1.0, min(1.0, v.co.x * 2.0))  # -1..1 across width
        # Teardrop / tropical heart-leaf profile
        w_profile = (math.sin(u * math.pi) ** 0.72) * (1.0 - 0.18 * u)
        nx = s * width * 0.5 * w_profile
        ny = u * length
        # Gentle organic arch & center midrib fold
        nz = math.sin(u * math.pi) * arch - (u ** 2.2) * arch * 0.55 + abs(s) * 0.045 * w_profile
        v.co = Vector((nx, ny, nz))

    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    obj.rotation_euler = Euler(rot, 'XYZ')
    col.objects.link(obj)
    sol = obj.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = 0.016
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    shade_smooth(obj)
    obj.data.materials.append(mat)
    obj.parent = parent
    obj.matrix_parent_inverse = parent.matrix_world.inverted()
    return obj


def build_terracotta_planter(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_PlanterLarge", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    pot_profile = [
        (0.24, 0.00),
        (0.26, 0.05),
        (0.32, 0.28),
        (0.37, 0.50),
        (0.41, 0.54),
        (0.42, 0.62),
        (0.38, 0.64),
        (0.34, 0.54),
    ]
    make_lathe("Pot_Body", pot_profile, 28, (x, y, z), pal['terracotta'], col, root, close_top=False)
    make_cyl("Pot_Soil", 0.34, 0.08, (x, y, z + 0.54), pal['soil'], col, root, verts=20, bevel=0.02)

    # 12 lush radiating tropical leaves (two tiers)
    for i in range(7):
        a = (i / 7.0) * math.pi * 2.0 + 0.2
        pitch = math.radians(24 + (i % 2) * 10)
        lmat = pal['leaf_rich'] if i % 2 == 0 else pal['leaf_bright']
        build_sculpted_leaf(
            f"Leaf_Outer_{i}", 0.56 + (i % 3) * 0.06, 0.28, 0.16,
            lmat, col, root,
            (x + math.cos(a) * 0.05, y + math.sin(a) * 0.05, z + 0.58),
            (pitch, 0, a - math.pi / 2)
        )
    for i in range(5):
        a = (i / 5.0) * math.pi * 2.0 + 0.65
        pitch = math.radians(52 + (i % 2) * 8)
        build_sculpted_leaf(
            f"Leaf_Inner_{i}", 0.44 + (i % 2) * 0.05, 0.22, 0.12,
            pal['leaf_bright'], col, root,
            (x + math.cos(a) * 0.03, y + math.sin(a) * 0.03, z + 0.61),
            (pitch, 0, a - math.pi / 2)
        )
    return root


# =============================================================================
# 6. CLOTHESLINE WITH SCULPTED DRAPING LAUNDRY
# =============================================================================
def build_draped_garment(name, width, height, loc, mat, col, parent, wave_phase=0.0, sleeves=False):
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=10, y_segments=10, size=0.5)
    for v in bm.verts:
        # Map x in [-0.5, 0.5], y in [-0.5, 0.5] -> hang down from z=0 to z=-height
        u = max(-0.5, min(0.5, v.co.x))
        t = max(0.0, min(1.0, 0.5 - v.co.y))  # 0 at top wire, 1 at bottom hem
        nx = u * width
        nz = -t * height
        # Breezy natural cloth flutter!
        flutter = math.sin(u * 8.0 + wave_phase) * 0.055 * (t ** 1.1) + math.sin(t * 4.5 + wave_phase) * 0.075 * (t ** 1.3)
        ny = flutter
        v.co = Vector((nx, ny, nz))
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(loc)
    col.objects.link(obj)
    sol = obj.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = 0.024
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=sol.name)
    shade_smooth(obj)
    obj.data.materials.append(mat)
    obj.parent = parent
    obj.matrix_parent_inverse = parent.matrix_world.inverted()

    if sleeves:
        for side in (-1, 1):
            make_box(
                f"{name}_Sleeve_{side}", (0.20, 0.06, 0.24),
                (loc[0] + side * (width * 0.5 + 0.06), loc[1] + 0.015, loc[2] - 0.14),
                mat, col, obj, rot=(0, side * math.radians(24), 0), bevel=0.02
            )
    return obj


def build_clothesline(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_Clothesline", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    span = 2.6
    h = 2.05
    for side in (-1, 1):
        px = x + side * span * 0.5
        make_box(f"LineFoot_{side}", (0.26, 0.26, 0.06), (px, y, z + 0.03), pal['concrete_dark'], col, root, bevel=0.012)
        make_cyl(f"LinePost_{side}", 0.035, h, (px, y, z + h * 0.5), pal['steel_galv'], col, root, verts=14, bevel=0.005)
        make_cyl(f"LineCross_{side}", 0.028, 0.42, (px, y, z + h), pal['steel_galv'], col, root, rot=(math.pi / 2, 0, 0), verts=12, bevel=0.005)

    # Sagged catenary clothesline wire
    wire_pts = []
    for i in range(13):
        t = i / 12.0
        wx = x + (t - 0.5) * span
        sag = math.sin(t * math.pi) * 0.14
        wire_pts.append((wx, y, z + h - sag))
    make_tube("Line_Wire", wire_pts, 0.010, pal['steel_dark'], col, root, bevel_res=3)

    # 3 fluttering colorful garments + wooden clothespins
    build_draped_garment("Cloth_TShirt", 0.54, 0.62, (x - 0.68, y, z + h - 0.11), pal['cloth_coral'], col, root, wave_phase=0.4, sleeves=True)
    build_draped_garment("Cloth_Towel", 0.50, 0.72, (x + 0.04, y, z + h - 0.14), pal['cloth_sky'], col, root, wave_phase=1.8, sleeves=False)
    build_draped_garment("Cloth_Tee2", 0.46, 0.52, (x + 0.72, y, z + h - 0.11), pal['cloth_yellow'], col, root, wave_phase=3.1, sleeves=True)

    for cx in (-0.86, -0.50, -0.14, 0.22, 0.56, 0.88):
        t = (cx / span) + 0.5
        sag = math.sin(t * math.pi) * 0.14
        make_box(f"Pin_{cx:.2f}", (0.028, 0.038, 0.095), (x + cx, y, z + h - sag + 0.02), pal['wood_oak'], col, root, bevel=0.005)

    return root


# =============================================================================
# 7. PARAPET WALL + SAFETY RAIL + STRING LIGHT POLE
# =============================================================================
def build_parapet_segment(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_ParapetSegment", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    # Concrete parapet wall with stone coping top
    make_box("Parapet_Wall", (3.2, 0.34, 0.76), (x, y, z + 0.38), pal['stucco_cream'], col, root, bevel=0.03)
    make_box("Parapet_Coping", (3.32, 0.44, 0.12), (x, y, z + 0.80), pal['concrete_top'], col, root, bevel=0.025)
    # Bolted tubular safety guardrail on top
    for sx in (-1.35, 0.0, 1.35):
        make_cyl(f"RailPost_{sx:.1f}", 0.028, 0.46, (x + sx, y, z + 1.08), pal['steel_dark'], col, root, verts=12, bevel=0.004)
    make_cyl("RailTop", 0.032, 3.16, (x, y, z + 1.30), pal['steel_dark'], col, root, rot=(0, math.pi / 2, 0), verts=14, bevel=0.006)
    make_cyl("RailMid", 0.020, 3.16, (x, y, z + 1.08), pal['steel_galv'], col, root, rot=(0, math.pi / 2, 0), verts=10, bevel=0.004)
    return root


def build_string_light_span(col, pal, p_start, p_end, pole_h=2.75, bulbs=7):
    root = bpy.data.objects.new("Prop_StringLightSpan", None)
    root.location = Vector(p_start)
    col.objects.link(root)

    p0 = Vector(p_start)
    p1 = Vector(p_end)

    for idx, p in enumerate((p0, p1)):
        make_cyl(f"LightPole_{idx}", 0.042, pole_h, (p.x, p.y, p.z + pole_h * 0.5), pal['steel_dark'], col, root, verts=12, bevel=0.005)
        make_box(f"LightPoleBase_{idx}", (0.20, 0.20, 0.06), (p.x, p.y, p.z + 0.03), pal['steel_galv'], col, root, bevel=0.01)

    pts = []
    segs = 18
    for i in range(segs + 1):
        t = i / segs
        pos = p0.lerp(p1, t)
        pos.z += pole_h - 0.08 - math.sin(t * math.pi) * 0.42
        pts.append(pos)
    make_tube("String_Cable", pts, 0.012, pal['rubber_black'], col, root, bevel_res=3)

    for b in range(1, bulbs + 1):
        t = b / (bulbs + 1)
        pos = p0.lerp(p1, t)
        pos.z += pole_h - 0.08 - math.sin(t * math.pi) * 0.42
        make_cyl(f"BulbCap_{b}", 0.025, 0.05, (pos.x, pos.y, pos.z - 0.03), pal['steel_dark'], col, root, verts=10, bevel=0.004)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=0.065, location=(pos.x, pos.y, pos.z - 0.10))
        blb = bpy.context.active_object
        blb.name = f"BulbGlass_{b}"
        shade_smooth(blb)
        blb.data.materials.append(pal['bulb_warm'])
        link_to(blb, col)
        blb.parent = root
        blb.matrix_parent_inverse = root.matrix_world.inverted()
    return root


# =============================================================================
# 8. SATELLITE DISH, WOOD CRATE, TRAFFIC CONE & LAUNDRY BUCKET
# =============================================================================
def build_satellite_dish(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_SatelliteDish", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    make_box("Sat_Base", (0.36, 0.36, 0.06), (x, y, z + 0.03), pal['steel_dark'], col, root, bevel=0.01)
    make_cyl("Sat_Mast", 0.045, 0.92, (x, y, z + 0.48), pal['steel_galv'], col, root, verts=14)

    # Concave parabolic dish + LNB feed horn in world coords then cleanly parented
    dish_loc = Vector((x, y - 0.12, z + 0.94))
    dish_rot = Euler((math.radians(58), 0, math.radians(-18)), 'XYZ')
    dish_prof = [(0.02, 0.0), (0.18, 0.02), (0.34, 0.08), (0.48, 0.18), (0.52, 0.21), (0.50, 0.23), (0.34, 0.11), (0.16, 0.045), (0.02, 0.03)]
    dish = make_lathe(
        "Sat_Dish", dish_prof, 28, dish_loc,
        pal['ac_shell'], col, root, rot=dish_rot, close_bottom=True, close_top=False
    )
    bpy.context.view_layer.update()
    dm = dish.matrix_world
    arm_pts = [dm @ Vector((0, 0, 0.04)), dm @ Vector((0, -0.14, 0.44)), dm @ Vector((0, 0, 0.50))]
    make_tube("Sat_Arm", arm_pts, 0.016, pal['steel_dark'], col, dish)
    lnb_pos = dm @ Vector((0, 0, 0.50))
    make_cyl("Sat_LNB", 0.048, 0.12, lnb_pos, pal['steel_dark'], col, dish, rot=dish_rot, verts=14, bevel=0.01)
    return root


def build_wood_crate(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_WoodenCrate", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    w, d, h = 0.72, 0.52, 0.44
    for sx in (-w * 0.44, w * 0.44):
        for sy in (-d * 0.44, d * 0.44):
            make_box(f"CratePost_{sx:.2f}_{sy:.2f}", (0.065, 0.065, h), (x + sx, y + sy, z + h * 0.5), pal['wood_oak'], col, root, bevel=0.008)
    make_box("Crate_Bottom", (w - 0.04, d - 0.04, 0.04), (x, y, z + 0.04), pal['wood_oak'], col, root, bevel=0.006)
    for row in range(3):
        rz = z + 0.10 + row * 0.135
        for sy in (-d * 0.47, d * 0.47):
            make_box(f"CrateSlatF_{row}_{sy:.2f}", (w, 0.032, 0.095), (x, y + sy, rz), pal['wood_oak'], col, root, bevel=0.006)
        for sx in (-w * 0.47, w * 0.47):
            make_box(f"CrateSlatS_{row}_{sx:.2f}", (0.032, d - 0.04, 0.095), (x + sx, y, rz), pal['wood_oak'], col, root, bevel=0.006)
    return root


def build_traffic_cone(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_TrafficCone", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    make_box("Cone_Base", (0.42, 0.42, 0.055), (x, y, z + 0.028), pal['rubber_black'], col, root, bevel=0.016)
    make_lathe("Cone_Body", [(0.175, 0.05), (0.068, 0.58), (0.056, 0.62), (0.035, 0.62)], 24, (x, y, z), pal['cone_orange'], col, root)
    make_lathe("Cone_Stripe1", [(0.148, 0.21), (0.126, 0.32)], 24, (x, y, z), pal['cone_stripe'], col, root, close_bottom=False, close_top=False)
    make_lathe("Cone_Stripe2", [(0.112, 0.39), (0.092, 0.49)], 24, (x, y, z), pal['cone_stripe'], col, root, close_bottom=False, close_top=False)
    return root


def build_laundry_bucket(col, pal, loc=(0, 0, 0)):
    root = bpy.data.objects.new("Prop_LaundryBucket", None)
    root.location = Vector(loc)
    col.objects.link(root)
    x, y, z = loc

    prof = [(0.17, 0.0), (0.22, 0.36), (0.245, 0.38), (0.245, 0.42), (0.215, 0.42), (0.195, 0.36), (0.155, 0.03)]
    make_lathe("Bucket_Shell", prof, 26, (x, y, z), pal['bucket_teal'], col, root, close_top=False)
    # Wire bail handle tilted over rim
    handle_pts = []
    for i in range(13):
        t = i / 12.0
        a = t * math.pi
        hx = x + math.cos(a) * 0.245
        hy = y - math.sin(a) * 0.24
        hz = z + 0.39 + math.sin(a) * 0.14
        handle_pts.append((hx, hy, hz))
    make_tube("Bucket_Handle", handle_pts, 0.010, pal['steel_galv'], col, root, bevel_res=3)
    return root


def setup_cycles_cuda(samples=52, res_x=1440, res_y=840):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.02
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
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
    sc.view_settings.exposure = 0.12


def setup_golden_hour_world_and_sun(env_col):
    world = bpy.data.worlds.new("GoldenRooftopWorld")
    bpy.context.scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Strength'].default_value = 0.95

    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    e0 = ramp.color_ramp.elements[0]
    e0.position = 0.0
    e0.color = srgb_to_linear(hex_srgb('#f2b485'))
    e_mid = ramp.color_ramp.elements.new(0.24)
    e_mid.color = srgb_to_linear(hex_srgb('#f8d5b0'))
    e1 = ramp.color_ramp.elements[-1]
    e1.position = 0.72
    e1.color = srgb_to_linear(hex_srgb('#6eaee0'))

    nt.links.new(tc.outputs['Generated'], sep.inputs['Vector'])
    nt.links.new(sep.outputs['Z'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], bg.inputs['Color'])
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])

    sun_data = bpy.data.lights.new("GoldenSun", type='SUN')
    sun_data.energy = 3.6
    sun_data.angle = math.radians(3.8)  # Crisp yet soft Pixar sunlight shadows
    sun_data.color = (1.0, 0.90, 0.76)
    sun = bpy.data.objects.new("GoldenSun", sun_data)
    sun.rotation_euler = Euler((math.radians(46), math.radians(12), math.radians(38)), 'XYZ')
    env_col.objects.link(sun)

    fill_data = bpy.data.lights.new("SkyFill", type='AREA')
    fill_data.energy = 160
    fill_data.size = 7.0
    fill_data.color = (0.72, 0.88, 1.0)
    fill = bpy.data.objects.new("SkyFill", fill_data)
    fill.location = (-7.5, -5.5, 6.2)
    fill.rotation_euler = Euler((math.radians(58), 0, math.radians(-52)), 'XYZ')
    env_col.objects.link(fill)


def append_shiba_hero(target_col, loc=(0, 0, 0), rot_z_deg=-24):
    if not os.path.exists(SHIBA_BLEND):
        return None
    with bpy.data.libraries.load(SHIBA_BLEND, link=False) as (data_from, data_to):
        data_to.collections = [c for c in data_from.collections if c == "ShibaHero"]
    if not data_to.collections:
        return None
    shiba_col = data_to.collections[0]
    target_col.children.link(shiba_col)

    pivot = bpy.data.objects.new("ShibaPlacement", None)
    pivot.location = Vector(loc)
    pivot.rotation_euler = Euler((0, 0, math.radians(rot_z_deg)), 'XYZ')
    target_col.objects.link(pivot)

    for o in list(shiba_col.objects):
        if o.parent is None:
            o.parent = pivot
            o.matrix_parent_inverse = Matrix.Identity(4)
    return pivot


def main():
    clear_scene()
    pal = build_palette()

    # =========================================================================
    # PART A: CLEAN ASSET KIT (Exported to .blend + .glb! Zero overlap layout!)
    # =========================================================================
    kit_col = ensure_collection("RooftopAssetsKit")

    # Back Row (tall architectural pieces)
    build_stairwell_house(kit_col, pal, loc=(-4.0, 2.3, 0.0))
    build_water_tank(kit_col, pal, loc=(-0.2, 2.4, 0.0))
    build_ac_unit(kit_col, pal, loc=(2.4, 2.2, 0.0))
    build_satellite_dish(kit_col, pal, loc=(4.4, 2.3, 0.0))

    # Front Row (clear unobstructed showcase of every prop!)
    build_parapet_segment(kit_col, pal, loc=(-4.0, -1.7, 0.0))
    build_roof_tile(kit_col, pal, loc=(-1.2, -1.7, 0.78))
    build_terracotta_planter(kit_col, pal, loc=(0.45, -1.5, 0.0))
    build_wood_crate(kit_col, pal, loc=(1.55, -1.5, 0.0))
    build_traffic_cone(kit_col, pal, loc=(2.45, -1.5, 0.0))
    build_laundry_bucket(kit_col, pal, loc=(3.20, -1.5, 0.0))
    build_clothesline(kit_col, pal, loc=(4.6, -1.4, 0.0))

    blend_path = os.path.join(OUT_DIR, "rooftop_apartment_pack.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)

    glb_path = os.path.join(GLB_DIR, "rooftop_apartment_pack.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
    )
    total_polys = sum(len(o.data.polygons) for o in kit_col.objects if o.type == 'MESH')
    print(f"ROOFTOP_KIT_EXPORTED: {glb_path} (polygons={total_polys})")

    # Render Catalog View
    cat_studio = ensure_collection("CatalogStudio")
    setup_golden_hour_world_and_sun(cat_studio)
    setup_cycles_cuda(samples=32, res_x=1360, res_y=780)

    bpy.ops.mesh.primitive_plane_add(size=45, location=(0, 0, -0.002))
    cfloor = bpy.context.active_object
    cfloor.data.materials.append(make_mat("Mat_CatFloor", "#e7dfd6", roughness=0.84, ao_darken=0.0))
    link_to(cfloor, cat_studio)

    cam_d = bpy.data.cameras.new("CatalogCam")
    cam_d.lens = 40
    cam = bpy.data.objects.new("CatalogCam", cam_d)
    cam.location = (0.3, -12.6, 5.9)
    cam.rotation_euler = (Vector((0.2, 0.4, 0.95)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cat_studio.objects.link(cam)
    bpy.context.scene.camera = cam

    cat_render = os.path.join(OUT_DIR, "rooftop_kit_catalog_preview.png")
    bpy.context.scene.render.filepath = cat_render
    bpy.ops.render.render(write_still=True)
    print(f"CATALOG_PREVIEW_RENDERED: {cat_render}")

    # =========================================================================
    # PART B: FULL GOLDEN-HOUR APARTMENT ROOFTOP DIORAMA + SHIBA HERO!
    # =========================================================================
    clear_scene()
    pal = build_palette()
    dio_col = ensure_collection("RooftopDiorama")
    setup_golden_hour_world_and_sun(dio_col)
    setup_cycles_cuda(samples=40, res_x=1360, res_y=780)

    # 5x5 Playable Rooftop Terrace Grid
    tile_step = 1.80
    for gx in range(-2, 3):
        for gy in range(-2, 3):
            # Make one front-right corner tile glow warning-orange & tilt slightly for gameplay drama!
            is_crumble = (gx == 2 and gy == -2)
            tz = -0.22 if is_crumble else 0.0
            t_root = build_roof_tile(dio_col, pal, loc=(gx * tile_step, gy * tile_step, tz))
            if is_crumble:
                t_root.rotation_euler = Euler((math.radians(14), math.radians(10), 0), 'XYZ')
                warn_mat = make_mat("Mat_WarnTile", "#ff7730", roughness=0.55, emission="#ff5a1f", emission_strength=1.35, ao_darken=0.0)
                for ch in t_root.children:
                    if "Cap" in ch.name or "Inset" in ch.name:
                        ch.data.materials[0] = warn_mat

    # Concrete utility ledge behind back row (+Y)
    make_box("Back_UtilityLedge", (10.6, 3.6, 0.95), (0.0, 5.9, -0.46), pal['concrete_slab'], dio_col, bevel=0.05)

    # Apartment tower shaft below the rooftop deck (with recessed sunlit balconies!)
    make_box("Apt_TowerBody", (9.6, 11.4, 14.0), (0.0, 1.4, -7.8), pal['stucco_peach'], dio_col, bevel=0.08)
    for fl in range(2):
        fz = -2.4 - fl * 3.1
        make_box(f"Apt_Trim_{fl}", (9.9, 11.7, 0.18), (0.0, 1.4, fz + 1.25), pal['stucco_cream'], dio_col, bevel=0.03)
        for bx in (-2.7, 0.0, 2.7):
            make_box(f"Balc_Slab_{fl}_{bx}", (2.1, 0.95, 0.18), (bx, -4.75, fz - 0.8), pal['concrete_top'], dio_col, bevel=0.03)
            make_box(f"Balc_Win_{fl}_{bx}", (1.5, 0.12, 1.45), (bx, -4.32, fz + 0.15), pal['glass_dark'], dio_col, bevel=0.01)

    # Back Penthouse Rooftop Props!
    build_stairwell_house(dio_col, pal, loc=(-2.3, 6.0, 0.02))
    build_water_tank(dio_col, pal, loc=(2.4, 6.1, 0.02))
    ac1 = build_ac_unit(dio_col, pal, loc=(0.35, 5.2, 0.02))
    ac2 = build_ac_unit(dio_col, pal, loc=(0.35, 5.2, 1.00))
    ac2.rotation_euler = Euler((0, 0, math.radians(-4)), 'XYZ')
    build_satellite_dish(dio_col, pal, loc=(-3.55, 6.5, 3.31))
    cl = build_clothesline(dio_col, pal, loc=(3.6, 4.65, 0.02))
    cl.rotation_euler = Euler((0, 0, math.radians(-16)), 'XYZ')

    # Back Parapets + Warm Festoon String Lights arching over the rooftop!
    build_parapet_segment(dio_col, pal, loc=(-3.1, 4.45, 0.0))
    build_parapet_segment(dio_col, pal, loc=(3.2, 4.45, 0.0))
    build_string_light_span(dio_col, pal, (-4.5, 4.3, 0.0), (4.5, 4.3, 0.0), pole_h=3.1, bulbs=9)

    # Playable & Decorative Terrace Props!
    build_terracotta_planter(dio_col, pal, loc=(-3.8, 3.3, 0.0))
    build_terracotta_planter(dio_col, pal, loc=(3.8, 3.1, 0.0))
    cr = build_wood_crate(dio_col, pal, loc=(-3.55, 2.1, 0.0))
    cr.rotation_euler = Euler((0, 0, math.radians(18)), 'XYZ')
    build_traffic_cone(dio_col, pal, loc=(-2.4, -1.7, 0.0))
    build_laundry_bucket(dio_col, pal, loc=(2.5, 1.6, 0.0))

    # Neighboring Pastel Sunset Apartment Blocks (distant skyline with sunlit sky above!)
    neigh_specs = [
        (-19.5, 22.0, -9.5, 7.6, 6.8, 18.0, pal['stucco_peach']),
        (-7.5, 28.0, -8.5, 8.8, 7.2, 20.0, pal['stucco_cream']),
        (8.5, 26.0, -9.0, 8.0, 6.8, 19.0, pal['stucco_sage']),
        (20.5, 16.0, -10.0, 7.2, 6.5, 17.0, pal['stucco_peach']),
        (-21.5, 8.5, -10.5, 6.8, 6.2, 16.0, pal['stucco_sage']),
    ]
    for idx, (nx, ny, nz, nw, nd, nh, nmat) in enumerate(neigh_specs):
        make_box(f"Neighbor_{idx}", (nw, nd, nh), (nx, ny, nz), nmat, dio_col, bevel=0.14)
        make_box(f"NeighborCap_{idx}", (nw + 0.35, nd + 0.35, 0.45), (nx, ny, nz + nh * 0.5 + 0.2), pal['terracotta'], dio_col, bevel=0.06)

    # Fluffy soft low-poly sunset clouds in the background sky!
    cloud_mat = make_mat("Mat_Cloud", "#fff2e4", roughness=0.95, ao_darken=0.0)
    for cx, cy, cz, cs in [(-11.0, 26.0, 7.8, 1.4), (5.5, 29.0, 9.2, 1.8), (16.5, 24.0, 7.2, 1.2)]:
        for dx, dz, r in [(-1.3, -0.1, 0.9), (0.0, 0.35, 1.3), (1.35, -0.05, 0.95)]:
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=r * cs, location=(cx + dx * cs, cy, cz + dz * cs))
            cl_p = bpy.context.active_object
            cl_p.scale = (1.25, 0.85, 0.72)
            bpy.ops.object.transform_apply(scale=True)
            shade_smooth(cl_p)
            cl_p.data.materials.append(cloud_mat)
            link_to(cl_p, dio_col)

    # Place Shiba Hero right on the Rooftop Terrace!
    append_shiba_hero(dio_col, loc=(-0.15, -0.35, 0.0), rot_z_deg=-24)

    # Cinematic Party-Animals gameplay camera framing (shows full terrace, crumbling tile, balconies & sunset sky!)
    cam_d = bpy.data.cameras.new("DioramaCam")
    cam_d.lens = 36
    cam = bpy.data.objects.new("DioramaCam", cam_d)
    cam.location = (1.5, -12.6, 7.2)
    cam.rotation_euler = (Vector((0.0, 1.2, 0.9)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    dio_col.objects.link(cam)
    bpy.context.scene.camera = cam

    dio_render = os.path.join(OUT_DIR, "rooftop_diorama_preview.png")
    bpy.context.scene.render.filepath = dio_render
    bpy.ops.render.render(write_still=True)
    print(f"DIORAMA_PREVIEW_RENDERED: {dio_render}")


if __name__ == "__main__":
    main()
