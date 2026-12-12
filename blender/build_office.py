"""Build the office (shell + furniture) with bpy, export web GLBs + layout.json and render a preview.

    python3 blender/fetch_assets.py                                   # once
    blender -b -P blender/build_office.py                             # -> blender/out/
    blender -b blender/out/office.blend -P blender/package_kit.py     # thumbnails, .blend, catalog

Units: metres, Z up (glTF export converts to Y up). Each prop is built once at the origin, with its
origin where it touches the floor (wall-mounted: its back) and its front facing -Y, then placed as
collection instances, which is also how the web scene will place it (see out/kit/layout.json).
"""
import json
import math
import os
import random
import struct

import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "assets")
OUT = os.path.join(HERE, "out")
KIT = os.path.join(OUT, "kit")
TEX = os.path.join(OUT, "textures")
M = {}

# Room, in metres. X: window wall -> meeting room; Y: away from the camera.
X0, XM, X1 = -4.6, 2.4, 7.0      # window wall, meeting-room glass, far right wall
Y0, YM, Y1 = -3.2, 2.5, 9.6      # front wall, meeting-room front glass, back wall
H, WH = 3.1, 2.8                 # ceiling, window head (soffit above)
CX0, CX1, CY0, CY1 = -2.4, 1.6, -0.5, 9.1   # recessed ceiling coffer lined with acoustic panels
COFFER_UP, N_PANELS, GAP = 0.12, 5, 0.06     # coffer depth above the ceiling; panels; LED reveal width
PANEL_D = (CY1 - CY0 - (N_PANELS + 1) * GAP) / N_PANELS
SLOT_Y = [CY0 + GAP / 2 + i * (PANEL_D + GAP) for i in range(N_PANELS + 1)]
SPOTS = [(x + dx, y) for y in SLOT_Y for x in (CX0 + 0.3, CX1 - 0.3) for dx in (-0.045, 0.045)]
DOWNLIGHTS = [(x, y) for x in (-3.4, 2.0) for y in (-1.2, 1.2, 3.6, 6.0, 8.4)] + \
             [(x, y) for x in (3.9, 5.9) for y in (4.0, 6.2, 8.4)]


# ---------- helpers ----------

def use_collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[name]
    return col


def material(name, color=(0.8, 0.8, 0.8), rough=0.5, metal=0.0, tex=None, emit=None, emit_strength=0.0,
             sheen=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if sheen:
        b.inputs["Sheen Weight"].default_value = sheen
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        if hasattr(m, "surface_render_method"):
            m.surface_render_method = "BLENDED"
    if tex:
        def img(kind, non_color):
            n = nt.nodes.new("ShaderNodeTexImage")
            n.image = bpy.data.images.load(os.path.join(ASSETS, tex, f"{tex}_{kind}_1k.jpg"), check_existing=True)
            if non_color:
                n.image.colorspace_settings.name = "Non-Color"
            return n
        nt.links.new(img("diff", False).outputs["Color"], b.inputs["Base Color"])
        nt.links.new(img("rough", True).outputs["Color"], b.inputs["Roughness"])
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(img("nor_gl", True).outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], b.inputs["Normal"])
    return m


def active_col():
    return bpy.context.view_layer.active_layer_collection.collection


def uv_box(o, scale=1.0):
    """Box-project UVs in metres so textures keep real-world size whatever the part's size."""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        ax = max(range(3), key=lambda i: abs(f.normal[i]))
        a, b = ((1, 2), (0, 2), (0, 1))[ax]
        for loop in f.loops:
            co = loop.vert.co + o.location
            loop[uv].uv = (co[a] * scale, co[b] * scale)
    bm.to_mesh(o.data)
    bm.free()


def finish(o, name, mat, parent, bevel, segments=2):
    o.name = name
    o.data.materials.append(mat)
    if bevel:
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width, mod.segments, mod.limit_method = bevel, segments, "ANGLE"
    if parent:
        o.parent = parent
    return o


def box(name, size, loc, mat, parent=None, rot=(0, 0, 0), bevel=0.003, segments=2, uv_scale=1.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    uv_box(o, uv_scale)
    return finish(o, name, mat, parent, bevel, segments)


def soft(o, radius, level=1):
    """Upholstery look: rounded bevel then one subdivision, smooth shaded."""
    mod = o.modifiers.new("Bevel", "BEVEL")
    mod.width, mod.segments, mod.limit_method = radius, 3, "ANGLE"
    sub = o.modifiers.new("Subsurf", "SUBSURF")
    sub.levels = sub.render_levels = level
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def soft_box(name, size, loc, mat, parent, radius, rot=(0, 0, 0)):
    return soft(box(name, size, loc, mat, parent, rot, bevel=0), radius)


def cyl(name, radius, depth, loc, mat, parent=None, rot=(0, 0, 0), verts=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    uv_box(o)
    for p in o.data.polygons:
        p.use_smooth = len(p.vertices) == 4  # round sides, flat caps
    return finish(o, name, mat, parent, bevel=0)


def arc_shell(name, radius, thick, height, a0, a1, loc, mat, parent, rot=(0, 0, 0), segs=18, round_off=0.015):
    """A curved wall (chair backs, tub shells). Angles in degrees, 0 = +X, -90 = behind a sitter facing +Y."""
    bm = bmesh.new()
    rings = []
    for i in range(segs + 1):
        a = math.radians(a0 + (a1 - a0) * i / segs)
        c, s = math.cos(a), math.sin(a)
        ri = radius - thick
        rings.append([bm.verts.new((radius * c, radius * s, 0)), bm.verts.new((radius * c, radius * s, height)),
                      bm.verts.new((ri * c, ri * s, height)), bm.verts.new((ri * c, ri * s, 0))])
    for p, q in zip(rings, rings[1:]):
        for k in range(4):
            bm.faces.new((p[k], q[k], q[(k + 1) % 4], p[(k + 1) % 4]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    active_col().objects.link(o)
    o.location, o.rotation_euler = loc, rot
    uv_box(o)
    finish(o, name, mat, parent, bevel=0)
    return soft(o, round_off)


def pattern_material(name, pixel, rough=0.5, sheen=0.0, clip=False, n=64):
    """Material from a small generated tile: glTF keeps image textures, not procedural nodes.
    pixel(i, j) -> (r, g, b, a) in sRGB; clip=True cuts holes where alpha < 0.5 (glTF alphaMode MASK)."""
    img = bpy.data.images.new(name, n, n, alpha=True)
    px = []
    for j in range(n):
        for i in range(n):
            px.extend(pixel(i, j))
    img.pixels = px
    os.makedirs(TEX, exist_ok=True)
    img.filepath_raw, img.file_format = os.path.join(TEX, name + ".png"), "PNG"
    img.save()
    m = material(name, rough=rough, sheen=sheen)
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = img
    nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
    if clip:
        g = nt.nodes.new("ShaderNodeMath")
        g.operation, g.inputs[1].default_value = "GREATER_THAN", 0.5
        nt.links.new(t.outputs["Alpha"], g.inputs[0])
        nt.links.new(g.outputs[0], b.inputs["Alpha"])
    return m


def grid_surface(name, point, nu, nv, mat, parent, thickness=0.0, uv_scale=1.0):
    """Smooth mesh from a parametric point(u, v) -> (x, y, z), u and v in [0, 1]."""
    bm = bmesh.new()
    vs = [[bm.verts.new(point(i / nu, j / nv)) for i in range(nu + 1)] for j in range(nv + 1)]
    for j in range(nv):
        for i in range(nu):
            bm.faces.new((vs[j][i], vs[j][i + 1], vs[j + 1][i + 1], vs[j + 1][i]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    active_col().objects.link(o)
    uv_box(o, uv_scale)
    for p in me.polygons:
        p.use_smooth = True
    if thickness:
        o.modifiers.new("Solidify", "SOLIDIFY").thickness = thickness
    return finish(o, name, mat, parent, bevel=0)


def tube(name, pts, radius, mat, parent, cyclic=True):
    """Round tube through pts (a frame rail), via a bevelled curve converted to mesh."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", radius, 2
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for p, co in zip(sp.points, pts):
        p.co = (*co, 1.0)
    sp.use_cyclic_u = cyclic
    tmp = bpy.data.objects.new(name + "_curve", cu)
    active_col().objects.link(tmp)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(tmp)
    o = bpy.data.objects.new(name, me)
    active_col().objects.link(o)
    for p in me.polygons:
        p.use_smooth = True
    uv_box(o)
    return finish(o, name, mat, parent, bevel=0)


def bar(name, p0, p1, size, mat, parent):
    """Box of cross-section size=(w, d) running from p0 to p1."""
    p0, p1 = Vector(p0), Vector(p1)
    rot = (p1 - p0).to_track_quat("Z", "Y").to_euler()
    return box(name, (size[0], size[1], (p1 - p0).length), (p0 + p1) / 2, mat, parent, rot=rot, bevel=0.005)


def root(col):
    r = bpy.data.objects.new(col.name, None)
    col.objects.link(r)
    return r


def fill_row(r, x0, x1, y, z, rng, mats, w=(0.022, 0.045), h=(0.2, 0.29), depth=0.22, gap=0.12):
    """Books / binders standing in a row, with the odd gap."""
    x = x0
    while x < x1 - 0.05:
        if rng.random() < gap:
            x += rng.uniform(0.05, 0.14)
            continue
        bw, bh = rng.uniform(*w), rng.uniform(*h)
        if x + bw > x1:
            break
        box("Book", (bw, depth, bh), (x + bw / 2, y, z + bh / 2), rng.choice(mats), r, bevel=0)
        x += bw + 0.002


# ---------- architecture ----------

def partition(r, a, b):
    """Full-height glass partition with slim dark posts every ~1.25 m."""
    (x0, y0), (x1, y1) = a, b
    length, ang = math.hypot(x1 - x0, y1 - y0), math.atan2(y1 - y0, x1 - x0)
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    box("PartitionGlass", (length, 0.012, H), (mx, my, H / 2), M["glass"], r, rot=(0, 0, ang), bevel=0)
    n = max(1, round(length / 1.25))
    for i in range(n + 1):
        t = i / n
        box("PartitionPost", (0.045, 0.045, H), (x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, H / 2), M["frame"], r)
    for z in (0.03, H - 0.03):
        box("PartitionRail", (length, 0.045, 0.06), (mx, my, z), M["frame"], r, rot=(0, 0, ang))


def build_shell(col):
    r = root(col)
    W, D, cx, cy = X1 - X0, Y1 - Y0, (X0 + X1) / 2, (Y0 + Y1) / 2
    box("Floor", (W, D, 0.1), (cx, cy, -0.05), M["floor"], r, bevel=0)
    # Main ceiling around a recessed coffer; the coffer's step reads as a plasterboard border.
    t = COFFER_UP + 0.01
    for name, xa, xb, ya, yb in (("CeilingL", X0, CX0, Y0, Y1), ("CeilingR", CX1, X1, Y0, Y1),
                                 ("CeilingF", CX0, CX1, Y0, CY0), ("CeilingB", CX0, CX1, CY1, Y1)):
        box(name, (xb - xa, yb - ya, t), ((xa + xb) / 2, (ya + yb) / 2, H + t / 2), M["ceiling"], r, bevel=0)
    box("CofferTop", (CX1 - CX0 + 0.1, CY1 - CY0 + 0.1, 0.08), ((CX0 + CX1) / 2, (CY0 + CY1) / 2, H + COFFER_UP + 0.04),
        M["ceiling"], r, bevel=0)
    box("BackWall", (W, 0.15, H), (cx, Y1 + 0.075, H / 2), M["wall"], r, bevel=0)
    box("FrontWall", (W, 0.15, H), (cx, Y0 - 0.075, H / 2), M["wall"], r, bevel=0)
    box("RightWall", (0.15, D, H), (X1 + 0.075, cy, H / 2), M["wall"], r, bevel=0)

    # Window wall: floor-to-soffit glazing, dark mullions, AC diffusers in the soffit.
    box("Soffit", (0.7, D, H - WH), (X0 + 0.35, cy, (H + WH) / 2), M["ceiling"], r, bevel=0)
    for dx in (0.25, 0.42):
        box("Diffuser", (0.03, D - 0.4, 0.004), (X0 + dx, cy, WH - 0.002), M["black_metal"], r, bevel=0)
    box("WindowGlass", (0.012, D, WH), (X0 - 0.03, cy, WH / 2), M["glass"], r, bevel=0)
    n = round(D / 1.6)
    for i in range(n + 1):
        box("Mullion", (0.08, 0.06, WH), (X0 - 0.03, Y0 + i * D / n, WH / 2), M["frame"], r)
    for z in (0.03, 2.35, WH - 0.03):
        box("WindowRail", (0.08, D, 0.06), (X0 - 0.03, cy, z), M["frame"], r)

    # Meeting room: glass on the long side and the front.
    partition(r, (XM, YM), (XM, Y1))
    partition(r, (XM, YM), (X1, YM))
    box("DoorHandle", (0.025, 0.025, 0.6), (XM - 0.035, 8.2, 1.05), M["chrome"], r)

    # Coffer: perforated acoustic panels; between them dark reveals with an LED line and a pair of
    # square spots at each end.
    zc, xm, w = H + COFFER_UP, (CX0 + CX1) / 2, CX1 - CX0
    for i in range(N_PANELS):
        y = CY0 + GAP + i * (PANEL_D + GAP) + PANEL_D / 2
        box("AcousticPanel", (w - 0.04, PANEL_D, 0.025), (xm, y, zc - 0.0125), M["fabric_raft"], r, bevel=0.003,
            uv_scale=10)
    for y in SLOT_Y:
        box("Reveal", (w, GAP, 0.005), (xm, y, zc - 0.0025), M["black_metal"], r, bevel=0)
        box("LedLine", (w - 0.8, 0.022, 0.004), (xm, y, zc - 0.014), M["led"], r, bevel=0)
    for x, y in SPOTS:
        box("SpotTrim", (0.06, 0.06, 0.004), (x, y, zc - 0.008), M["black_metal"], r, bevel=0)
        box("Spot", (0.04, 0.04, 0.004), (x, y, zc - 0.011), M["downlight"], r, bevel=0)
    for x, y in DOWNLIGHTS:
        cyl("DownlightTrim", 0.075, 0.008, (x, y, H - 0.004), M["white"], r)
        cyl("Downlight", 0.055, 0.004, (x, y, H - 0.009), M["downlight"], r)
    return r


# ---------- workstation ----------

def build_bench(col):
    """Two side-by-side workstations on oak slab legs, 3.4 x 0.8 m."""
    r = root(col)
    L, D, Ht, T = 3.4, 0.8, 0.74, 0.035
    box("Top", (L, D, T), (0, 0, Ht - T / 2), M["oak"], r)
    for x in (-L / 2 + 0.025, 0, L / 2 - 0.025):
        box("SlabLeg", (0.05, D, Ht - T), (x, 0, (Ht - T) / 2), M["oak"], r)
    box("CableTray", (L - 0.3, 0.12, 0.05), (0, 0.25, Ht - T - 0.05), M["black_metal"], r)


def build_pedestal(col):
    r = root(col)
    w, d, h, c = 0.42, 0.55, 0.56, 0.035
    box("Body", (w, d, h), (0, 0, c + h / 2), M["oak"], r)
    for z0, dh in ((c + h - 0.17, 0.165), (c, h - 0.175)):  # shallow drawer over a file drawer
        box("DrawerFront", (w - 0.01, 0.018, dh - 0.006), (0, -d / 2 - 0.009, z0 + dh / 2), M["oak"], r, bevel=0.002)
    cyl("Lock", 0.008, 0.01, (w / 2 - 0.05, -d / 2 - 0.02, c + h - 0.04), M["chrome"], r, rot=(math.pi / 2, 0, 0),
        verts=12)
    for sx in (-1, 1):
        for sy in (-1, 1):
            cyl("Caster", 0.016, 0.02, (sx * (w / 2 - 0.05), sy * (d / 2 - 0.05), 0.017), M["plastic"], r,
                rot=(0, math.pi / 2, 0), verts=12)


def build_monitor(col):
    r = root(col)
    box("Base", (0.24, 0.17, 0.01), (0, 0.02, 0.005), M["plastic"], r)
    box("Neck", (0.04, 0.025, 0.3), (0, 0.06, 0.16), M["plastic"], r)
    box("Body", (0.62, 0.03, 0.37), (0, 0.03, 0.36), M["plastic"], r, bevel=0.004)
    box("Screen", (0.6, 0.002, 0.35), (0, 0.014, 0.365), M["screen"], r, bevel=0)


def build_keyboard_mouse(col):
    r = root(col)
    box("Keyboard", (0.42, 0.125, 0.012), (0, 0, 0.006), M["white"], r)
    soft_box("Mouse", (0.06, 0.1, 0.03), (0.3, 0.0, 0.015), M["white"], r, radius=0.012)


def build_desk_lamp(col):
    """Slim white task lamp; the head reaches toward -Y."""
    r = root(col)
    cyl("Base", 0.07, 0.015, (0, 0, 0.0075), M["white"], r)
    cyl("Post", 0.007, 0.43, (0, 0, 0.23), M["white"], r, verts=12)
    box("Arm", (0.012, 0.32, 0.012), (0, -0.15, 0.44), M["white"], r, bevel=0)
    cyl("Head", 0.028, 0.1, (0, -0.31, 0.41), M["white"], r)
    cyl("Bulb", 0.022, 0.004, (0, -0.31, 0.358), M["lamp_glow"], r)


def build_notebook(col):
    r = root(col)
    box("Notebook", (0.21, 0.28, 0.016), (0, 0, 0.008), M["notebook"], r)


def chair_back_point(u, v, forward=0.0):
    """Task-chair backrest surface: rounded rectangle, wrapped sideways, lumbar bulge, 12 deg recline.
    u, v in [0, 1] across and up; chair coords (sitter faces +Y); forward moves toward the sitter."""
    hb, corner = 0.6, 0.09
    z = v * hb
    hw = 0.17 + 0.065 * math.sin(math.pi / 2 * min(z / 0.42, 1))  # narrow at the seat, widest at the shoulders
    if z > hb - corner:
        hw += math.sqrt(max(corner ** 2 - (z - (hb - corner)) ** 2, 0)) - corner
    x = (2 * u - 1) * hw
    wrap = 0.07 * (x / 0.24) ** 2
    lumbar = 0.022 * math.exp(-((z - 0.18) / 0.09) ** 2)
    rec = math.radians(12)
    return (x, -0.25 + wrap + lumbar + forward - z * math.sin(rec), 0.56 + z * math.cos(rec))


def build_task_chair(col):
    """Ergonomic task chair: see-through mesh back in a round black frame; the sitter faces +Y."""
    r = root(col)
    for i in range(5):
        a = math.radians(72 * i + 90)
        box("Leg", (0.3, 0.05, 0.035), (math.cos(a) * 0.15, math.sin(a) * 0.15, 0.085), M["plastic"], r,
            rot=(0, math.radians(-6), a), bevel=0.01)
        cyl("Caster", 0.025, 0.035, (math.cos(a) * 0.3, math.sin(a) * 0.3, 0.03), M["plastic"], r,
            rot=(math.pi / 2, 0, a + math.pi / 2))
    cyl("Hub", 0.04, 0.07, (0, 0, 0.1), M["plastic"], r)
    cyl("GasLift", 0.022, 0.28, (0, 0, 0.27), M["chrome"], r)
    box("Mechanism", (0.26, 0.28, 0.05), (0, 0.0, 0.42), M["plastic"], r, bevel=0.01)
    box("SeatFrame", (0.48, 0.46, 0.025), (0, 0.02, 0.455), M["plastic"], r, bevel=0.01)
    soft_box("Seat", (0.48, 0.46, 0.05), (0, 0.02, 0.49), M["chair_mesh"], r, radius=0.02)

    grid_surface("BackMesh", chair_back_point, 16, 20, M["chair_weave"], r, uv_scale=1 / 0.032)
    n = 24
    edge = [chair_back_point(i / n, 0) for i in range(n + 1)] + \
           [chair_back_point(1, j / n) for j in range(1, n + 1)] + \
           [chair_back_point(1 - i / n, 1) for i in range(1, n + 1)] + \
           [chair_back_point(0, 1 - j / n) for j in range(1, n)]
    tube("BackFrame", edge, 0.012, M["plastic"], r)
    grid_surface("Lumbar", lambda u, v: chair_back_point(0.2 + 0.6 * u, (0.15 + 0.055 * v) / 0.6, forward=0.012),
                 10, 2, M["plastic"], r, thickness=0.01)
    for s in (-1, 1):  # side rails from the seat to the frame, and arms
        b = chair_back_point(0.5 + s * 0.42, 0)
        bar("BackRail", (s * 0.19, -0.19, 0.47), (b[0], b[1] - 0.01, b[2] + 0.01), (0.03, 0.025), M["plastic"], r)
        bar("ArmPost", (s * 0.24, -0.08, 0.47), (s * 0.27, -0.04, 0.67), (0.03, 0.045), M["plastic"], r)
        soft_box("ArmPad", (0.07, 0.24, 0.03), (s * 0.27, 0.0, 0.685), M["plastic"], r, radius=0.01)
    top = chair_back_point(0.5, 0.1)
    bar("Spine", (0, -0.12, 0.44), (0, top[1] - 0.03, top[2]), (0.06, 0.03), M["plastic"], r)


# ---------- lounge ----------

def build_sofa(col):
    """Three-seat grey fabric sofa on slim black legs; the sitter faces +Y."""
    r = root(col)
    soft_box("Base", (2.2, 0.9, 0.2), (0, 0, 0.3), M["sofa_fabric"], r, radius=0.03)
    soft_box("BackFrame", (2.2, 0.16, 0.42), (0, -0.37, 0.6), M["sofa_fabric"], r, radius=0.04)
    for x in (-0.68, 0, 0.68):
        soft_box("SeatCushion", (0.67, 0.64, 0.13), (x, 0.08, 0.465), M["sofa_fabric"], r, radius=0.05)
        soft_box("BackCushion", (0.67, 0.18, 0.4), (x, -0.26, 0.72), M["sofa_fabric"], r, radius=0.06,
                 rot=(math.radians(-10), 0, 0))
    for s in (-1, 1):
        soft_box("Arm", (0.16, 0.9, 0.42), (s * 1.02, 0, 0.55), M["sofa_fabric"], r, radius=0.04)
        for sy in (-1, 1):
            box("Leg", (0.02, 0.02, 0.2), (s * 1.0, sy * 0.38, 0.1), M["black_metal"], r, bevel=0)


def build_lounge_chair(col):
    """Olive velvet tub chair on splayed metal legs; the sitter faces +Y."""
    r = root(col)
    soft(cyl("Base", 0.33, 0.12, (0, 0.03, 0.37), M["velvet"], r, verts=32), 0.04)
    soft(cyl("Cushion", 0.25, 0.1, (0, 0.05, 0.46), M["velvet"], r, verts=32), 0.04)
    arc_shell("Back", 0.33, 0.09, 0.42, -158, -22, (0, 0.03, 0.38), M["velvet"], r, round_off=0.035)
    arc_shell("Arms", 0.33, 0.09, 0.22, -198, 18, (0, 0.03, 0.38), M["velvet"], r, round_off=0.035)
    for sx in (-1, 1):
        for sy in (-1, 1):
            cyl("Leg", 0.011, 0.34, (sx * 0.22, sy * 0.2, 0.16), M["black_metal"], r,
                rot=(sy * math.radians(-10), sx * math.radians(10), 0), verts=10)


def build_coffee_table(col):
    r = root(col)
    box("Top", (1.3, 0.6, 0.05), (0, 0, 0.375), M["oak"], r, bevel=0.004)
    for s in (-1, 1):
        box("BlockLeg", (0.08, 0.5, 0.35), (s * 0.5, 0, 0.175), M["oak"], r)


def build_magazines(col):
    r = root(col)
    for i, (rz, m) in enumerate(((0, "paper"), (0.08, "notebook"), (-0.05, "paper"))):
        box("Magazine", (0.3, 0.22, 0.008), (0, 0, 0.004 + 0.008 * i), M[m], r, rot=(0, 0, rz), bevel=0)


def build_rug(col):
    r = root(col)
    box("Rug", (3.2, 2.4, 0.01), (0, 0, 0.005), M["rug"], r, bevel=0.003)


# ---------- back wall storage ----------

def build_storage_wall(col):
    """4 m oak storage: open cubbies at both ends, fabric-door bays in the middle. Front faces -Y."""
    r = root(col)
    rng = random.Random(3)
    W, D, Ht, base = 4.0, 0.45, 1.165, 0.085
    box("Top", (W, D, 0.025), (0, 0, Ht - 0.0125), M["oak"], r)
    box("Bottom", (W, D, 0.025), (0, 0, base - 0.0125), M["oak"], r)
    box("Plinth", (W - 0.04, D - 0.06, base - 0.025), (0, 0.03, (base - 0.025) / 2), M["plastic"], r, bevel=0)
    box("Back", (W, 0.015, Ht), (0, D / 2 - 0.0075, Ht / 2), M["oak"], r, bevel=0)
    inner = Ht - 0.025 - base
    for x in (-2, -1, 0, 1, 2):
        box("Divider", (0.025, D, inner), (x, 0, base + inner / 2), M["oak"], r)
    binders = [M["binder_white"], M["binder_white"], M["binder_grey"], M["binder_black"]]
    for bx in (-1.5, 1.5):  # open bays
        for z in (0.45, 0.8):
            box("Shelf", (0.975, D - 0.03, 0.02), (bx, 0.0, z), M["oak"], r)
        fill_row(r, bx - 0.47, bx + 0.1, 0.0, base, rng, binders, w=(0.055, 0.065), h=(0.3, 0.31), depth=0.28,
                 gap=0.05)
        fill_row(r, bx - 0.47, bx + 0.47, 0.0, 0.81, rng, BOOKS(), depth=0.2)
    for bx in (-0.5, 0.5):  # fabric doors
        box("Door", (0.97, 0.02, inner - 0.01), (bx, -D / 2 - 0.01, base + inner / 2), M["fabric_panel"], r)


def build_acoustic_panel(col):
    """1.3 x 0.9 m fabric wall panel; origin at its bottom edge, back against the wall."""
    r = root(col)
    soft_box("Panel", (1.3, 0.05, 0.9), (0, -0.025, 0.45), M["fabric_panel"], r, radius=0.012)


# ---------- meeting room ----------

def build_meeting_table(col):
    r = root(col)
    box("Top", (3.0, 1.1, 0.05), (0, 0, 0.725), M["walnut"], r, bevel=0.004)
    for s in (-1, 1):
        box("PanelLeg", (0.08, 0.8, 0.7), (s * 1.05, 0, 0.35), M["walnut"], r)


def build_meeting_chair(col):
    """Grey fabric shell chair on a 4-star swivel base; the sitter faces +Y."""
    r = root(col)
    for i in range(4):
        a = math.radians(90 * i + 45)
        box("Leg", (0.3, 0.035, 0.025), (math.cos(a) * 0.15, math.sin(a) * 0.15, 0.03), M["black_metal"], r,
            rot=(0, 0, a), bevel=0.006)
    cyl("Column", 0.025, 0.38, (0, 0, 0.23), M["black_metal"], r)
    soft_box("Seat", (0.5, 0.48, 0.09), (0, 0.02, 0.47), M["chair_fabric"], r, radius=0.035)
    arc_shell("Shell", 0.29, 0.045, 0.36, -205, 25, (0, 0.03, 0.44), M["chair_fabric"], r, round_off=0.02)


def build_tv(col):
    """Wall-mounted 65" screen; origin at the wall, centre height."""
    r = root(col)
    box("Body", (1.45, 0.035, 0.84), (0, -0.02, 0), M["plastic"], r, bevel=0.003)
    box("Screen", (1.42, 0.002, 0.81), (0, -0.0385, 0), M["screen"], r, bevel=0)


def build_sideboard(col):
    r = root(col)
    box("Body", (2.0, 0.45, 0.6), (0, 0, 0.38), M["walnut"], r)
    for x in (-0.75, -0.25, 0.25, 0.75):
        box("Door", (0.495, 0.015, 0.59), (x, -0.232, 0.38), M["walnut"], r, bevel=0.002)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box("Leg", (0.03, 0.03, 0.08), (sx * 0.95, sy * 0.19, 0.04), M["black_metal"], r, bevel=0)


def build_bookshelf(col):
    """White open shelving, 0.9 x 0.35 x 2.0 m, filled with books and binders."""
    r = root(col)
    rng = random.Random(11)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box("Upright", (0.02, 0.02, 2.0), (sx * 0.44, sy * 0.165, 1.0), M["white"], r, bevel=0)
    for i, z in enumerate((0.05, 0.45, 0.85, 1.25, 1.65, 1.98)):
        box("Shelf", (0.9, 0.35, 0.02), (0, 0, z), M["white"], r, bevel=0.002)
        if i < 5:
            mats = BOOKS() if i % 2 else [M["binder_white"], M["binder_grey"], M["binder_black"]]
            fill_row(r, -0.42, 0.42, 0.0, z + 0.01, rng, mats, depth=0.24)


def BOOKS():
    return [M[k] for k in ("book_cream", "book_charcoal", "book_tan", "book_sage", "paper")]


# ---------- imported CC0 models ----------

def import_model_variants(asset_id):
    """Poly Haven files may lay several variants side by side; split them into one collection each."""
    tmp = use_collection(asset_id + "_import")
    bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, asset_id, f"{asset_id}_1k.gltf"))
    groups = {}
    for o in [o for o in tmp.objects if o.parent is None]:
        groups.setdefault((round(o.location.x, 1), round(o.location.y, 1)), []).append(o)
    variants = []
    for (x, y), objs in groups.items():
        name = asset_id if len(groups) == 1 else f"{asset_id}_{objs[0].name.rsplit('_', 1)[-1]}"
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
        r = root(col)
        for o in objs:
            tmp.objects.unlink(o)
            col.objects.link(o)
            o.location -= Vector((x, y, 0))
            o.parent = r
        variants.append(col)
    bpy.data.collections.remove(tmp)
    return variants


# ---------- agent avatar ----------
# Quaternius "Universal Base Characters" (CC0, free Standard zip, downloaded by hand from quaternius.com and
# unzipped into assets/characters/ubc/). Unreal-mannequin skeleton, so Quaternius' animation library fits too.
# Character space: faces -Y, feet on the floor at the origin. Sit clips assume a seat top at 0.52 m centred on
# the origin and, for typing, a keyboard 0.37 m in front of the seat centre.

UAL = os.path.join(ASSETS, "characters", "ual")
CHAR = os.path.join(ASSETS, "characters", "ubc", "Universal Base Characters[Standard]")
OUTFIT = (  # (garment, dominant-bone prefixes, offset out of the skin m, rings grown past its region, material)
    ("Shoes", ("foot", "ball"), 0.014, 1, "shoes"),
    ("Trousers", ("pelvis", "thigh", "calf"), 0.02, 1, "trousers"),
    ("Shirt", ("spine", "clavicle", "upperarm", "lowerarm"), 0.026, 2, "shirt"),
)


def import_gltf(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in [o for o in new if o.name.startswith("Icosphere")]:  # stray helper sphere in every file of the pack
        new.remove(o)
        bpy.data.objects.remove(o)
    return new


def dominant_bones(o):
    """Per vertex: the name of the bone that moves it most."""
    names = {g.index: g.name for g in o.vertex_groups}
    return [names[max(v.groups, key=lambda g: g.weight).group] if v.groups else "" for v in o.data.vertices]


def dress(body):
    """Clothes as shells of the body: its faces in a garment's bone region, grown a ring or two so garments
    overlap, smoothed (no abs through the shirt) and pushed out. They keep the body's skin weights, so they
    follow every animation; the skin they cover is deleted so it can never poke through."""
    dom = dominant_bones(body)
    covered = set()
    for name, prefixes, offset, grow, mat in OUTFIT:
        inside = {i for i, f in enumerate(body.data.polygons) if all(dom[v].startswith(prefixes) for v in f.vertices)}
        covered |= inside
        o = body.copy()
        o.data = body.data.copy()
        o.name = o.data.name = name
        for c in body.users_collection:
            c.objects.link(o)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.faces.ensure_lookup_table()
        keep = {bm.faces[i] for i in inside}
        for _ in range(grow):
            keep |= {g for f in keep for v in f.verts for g in v.link_faces}
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f not in keep], context="FACES")
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)  # weld UV seams, or the push opens cracks
        inner = [v for v in bm.verts if not v.is_boundary]
        for _ in range(8):
            bmesh.ops.smooth_vert(bm, verts=inner, factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        bm.normal_update()
        for v in bm.verts:
            v.co += v.normal * offset
        bm.to_mesh(o.data)
        bm.free()
        o.data.materials.clear()
        o.data.materials.append(M[mat])
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in covered], context="FACES")
    bm.to_mesh(body.data)
    bm.free()


def point_bone(arm, name, direction):
    """Turn a pose bone (shortest arc, in armature space) so it points along direction."""
    bpy.context.view_layer.update()
    pb = arm.pose.bones[name]
    m = pb.matrix.copy()
    q = (m.to_3x3() @ Vector((0, 1, 0))).rotation_difference(Vector(direction).normalized())
    pb.matrix = Matrix.Translation(m.translation) @ q.to_matrix().to_4x4() @ Matrix.Translation(-m.translation) @ m


def turn_bone(arm, name, axis, degrees):
    bpy.context.view_layer.update()
    pb = arm.pose.bones[name]
    m = pb.matrix.copy()
    r = Matrix.Rotation(math.radians(degrees), 4, Vector(axis))
    pb.matrix = Matrix.Translation(m.translation) @ r @ Matrix.Translation(-m.translation) @ m


def reach(arm, upper, lower, target, pole):
    """Two-bone IK: bend upper/lower so lower's tail lands on target, the joint bending toward pole."""
    bpy.context.view_layer.update()
    a, b = arm.data.bones[upper].length, arm.data.bones[lower].length
    s, t, pole = arm.pose.bones[upper].head.copy(), Vector(target), Vector(pole)
    d = min((t - s).length, a + b - 1e-4)
    u = (t - s).normalized()
    x = (a * a - b * b + d * d) / (2 * d)
    joint = s + u * x + (pole - u * pole.dot(u)).normalized() * math.sqrt(max(a * a - x * x, 0))
    point_bone(arm, upper, joint - s)
    point_bone(arm, lower, s + u * d - joint)


def rest_dir(arm, name):
    b = arm.data.bones[name]
    return b.tail_local - b.head_local


def pose_agent(arm, clip, t):
    """Set the pose of clip at phase t in [0, 1); every clip loops."""
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix()
    breathe = math.sin(2 * math.pi * t)
    seated = clip.startswith("Sit")
    if seated:  # hips onto the seat, a little behind its centre
        bpy.context.view_layer.update()
        pb = arm.pose.bones["pelvis"]
        m = pb.matrix.copy()
        m.translation += Vector((0, 0.1 - arm.data.bones["thigh_l"].head_local.y,
                                 0.6 - arm.data.bones["thigh_l"].head_local.z))
        pb.matrix = m
        turn_bone(arm, "spine_01", (1, 0, 0), 10)
    turn_bone(arm, "spine_02", (1, 0, 0), 1.2 * breathe)
    point_bone(arm, "neck_01", (0, -0.12, 1))
    point_bone(arm, "Head", (0, -0.08 + 0.03 * breathe, 1))
    for s, side in ((1, "l"), (-1, "r")):
        if seated:
            reach(arm, f"thigh_{side}", f"calf_{side}", (s * 0.15, -0.42, 0.086), (0, -1, 1))
        else:
            reach(arm, f"thigh_{side}", f"calf_{side}", (s * 0.12, 0.07, 0.086), (0, -1, 0))
        for bone in (f"foot_{side}", f"ball_{side}"):  # feet flat on the floor
            point_bone(arm, bone, rest_dir(arm, bone))
        if clip == "Sit_Typing":  # wrists over the keyboard, hands tapping in turn
            tap = 0.012 * max(0.0, math.sin(2 * math.pi * (4 * t + (0.25 if s > 0 else 0.75))))
            reach(arm, f"upperarm_{side}", f"lowerarm_{side}", (s * 0.16, -0.27, 0.79 + tap), (s, 0.6, -1))
            point_bone(arm, f"hand_{side}", (s * -0.1, -1, -0.15 - 3 * tap))
        elif clip == "Sit_Idle":  # hands resting on the thighs
            reach(arm, f"upperarm_{side}", f"lowerarm_{side}", (s * 0.15, -0.2, 0.69), (s, 0.4, -1))
            point_bone(arm, f"hand_{side}", (s * -0.15, -1, -0.35))
        else:  # standing, arms relaxed
            reach(arm, f"upperarm_{side}", f"lowerarm_{side}",
                  (s * 0.25, 0.0, 0.975 + 0.004 * breathe), (s * 0.3, 1, 0))
            point_bone(arm, f"hand_{side}", (s * 0.1, -0.15, -1))


CLIPS = {"Idle": 96, "Sit_Idle": 96, "Sit_Typing": 48}  # frames at 24 fps


def animate(arm):
    arm.animation_data_create()
    for clip, frames in CLIPS.items():
        act = bpy.data.actions.new(clip)
        act.use_fake_user = True
        arm.animation_data.action = act
        for f in range(0, frames + 1, 4):
            pose_agent(arm, clip, f / frames)
            for pb in arm.pose.bones:
                pb.keyframe_insert("location", frame=f + 1)
                pb.keyframe_insert("rotation_quaternion", frame=f + 1)
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix()


def tint(m, color):
    """Multiply the base-color texture by color; glTF exports it as baseColorFactor."""
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    src = b.inputs["Base Color"].links[0].from_socket
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    mix.inputs["Factor"].default_value = 1.0
    mix.inputs[7].default_value = (*color, 1)
    nt.links.new(src, mix.inputs[6])
    nt.links.new(mix.outputs[2], b.inputs["Base Color"])


def build_agent(col):
    """Office worker avatar that the app turns into an AI agent: dressed base character, hair, clips."""
    r = root(col)
    new = import_gltf(os.path.join(CHAR, "Base Characters", "Godot - UE", "Superhero_Male_FullBody.gltf"))
    arm = next(o for o in new if o.type == "ARMATURE")
    body = next(o for o in new if o.name.startswith("SuperHero"))
    hair = import_gltf(os.path.join(CHAR, "Hairstyles", "Rigged to Head Bone", "glTF (Godot -Unreal)",
                                    "Hair_SimpleParted.gltf"))
    for o in hair:  # re-bind the hair to our skeleton; same bone names
        if o.type == "MESH":
            o.parent = arm
            for m in o.modifiers:
                if m.type == "ARMATURE":
                    m.object = arm
    for m in {s.material for o in new + hair if o.type == "MESH" for s in o.material_slots
              if s.material and s.material.name.startswith("MI_Hair")}:
        tint(m, (0.09, 0.06, 0.04))  # the pack's hair texture is grey, meant to be tinted by its shader
    for o in hair:
        if o.type == "ARMATURE":
            bpy.data.objects.remove(o)
    for img in bpy.data.images:  # the pack's glTF names some textures "X_png.png" but ships "X.png"
        path = bpy.path.abspath(img.filepath)
        if img.filepath and not os.path.exists(path) and os.path.exists(path.replace("_png.png", ".png")):
            img.filepath = path.replace("_png.png", ".png")
    arm.name = "Agent_Armature"
    arm.parent = r
    dress(body)
    animate(arm)
    import_walk_clips(arm)


def import_walk_clips(arm):
    """Walk and Run from the Universal Animation Library (same bone names), kept in place; skipped when it is absent."""
    if not os.path.isdir(UAL):
        print(f"!! no animation library at {UAL}: skipping Walk/Run (agents glide)")
        return
    path = next((os.path.join(d, f) for d, _, fs in os.walk(UAL) for f in sorted(fs) if f.lower().endswith((".glb", ".gltf"))), None)
    assert path, f"no .glb/.gltf in {UAL}"
    before = set(bpy.data.actions)
    new = import_gltf(path)
    src = next(o for o in new if o.type == "ARMATURE")
    pulled = {a.name.lower().split("|")[-1]: a for a in set(bpy.data.actions) - before}
    flat = [i for i, v in enumerate(src.data.bones["root"].matrix_local.to_3x3().transposed()) if abs(v.z) < 0.5]
    for name, wanted in (("Walk", ("walk_loop", "walk")), ("Run", ("jog_fwd_loop", "sprint_loop", "run"))):
        act = pulled[next(w for w in wanted if w in pulled)].copy()
        act.name, act.use_fake_user = name, True
        for layer in act.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for fc in bag.fcurves:
                        if fc.data_path == 'pose.bones["root"].location' and fc.array_index in flat:
                            first = fc.keyframe_points[0].co[1]
                            for k in fc.keyframe_points:
                                k.co[1] = k.handle_left[1] = k.handle_right[1] = first
    for o in new:
        bpy.data.objects.remove(o)
    for a in pulled.values():
        bpy.data.actions.remove(a)


ROBOT_BLOCKS = (  # bone, rounded block (width, depth) across the bone, fraction of the bone it spans, material
    ("clavicle_l", (0.09, 0.09), 1.0, "body"), ("clavicle_r", (0.09, 0.09), 1.0, "body"),
    ("upperarm_l", (0.085, 0.085), 0.9, "body"), ("upperarm_r", (0.085, 0.085), 0.9, "body"),
    ("lowerarm_l", (0.07, 0.07), 0.95, "body"), ("lowerarm_r", (0.07, 0.07), 0.95, "body"),
    ("hand_l", (0.08, 0.05), 1.0, "joint"), ("hand_r", (0.08, 0.05), 1.0, "joint"),
    ("thigh_l", (0.13, 0.13), 0.92, "body"), ("thigh_r", (0.13, 0.13), 0.92, "body"),
    ("calf_l", (0.105, 0.105), 0.92, "body"), ("calf_r", (0.105, 0.105), 0.92, "body"),
    ("pelvis", (0.30, 0.2), 1.0, "joint"), ("spine_02", (0.33, 0.22), 1.0, "body"),
    ("spine_03", (0.40, 0.25), 1.0, "body"), ("neck_01", (0.07, 0.07), 1.0, "joint"),
)


def build_robot(col):
    """White robot on the same skeleton as the office worker: one rounded block per bone, 100% weight on that
    bone, so every clip of Agent_Armature plays on it. The chest panel is MI_ShirtOxford, tinted per agent."""
    r = root(col)
    src = bpy.data.objects["Agent_Armature"]
    arm = src.copy()
    arm.data = src.data.copy()
    arm.name = "Robot_Armature"
    arm.parent = r
    col.objects.link(arm)
    arm.animation_data.action = bpy.data.actions["Idle"]
    mats = {"body": material("MI_RobotWhite", (0.9, 0.91, 0.92), rough=0.35),
            "joint": material("MI_RobotGrey", (0.3, 0.32, 0.35), rough=0.45, metal=0.5),
            "screen": material("MI_RobotScreen", (0.02, 0.05, 0.07), emit=(0.25, 0.85, 1.0), emit_strength=3)}

    def block(bone, size, loc, mat, rot=(0, 0, 0), radius=0.02):
        o = soft_box(bone, size, loc, mats.get(mat, mat), arm, radius, rot)
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
        o.vertex_groups.new(name=bone).add(range(len(o.data.vertices)), 1.0, "REPLACE")
        mod = o.modifiers.new("Armature", "ARMATURE")
        mod.object = arm
        o.select_set(False)
        return o

    for bone, (w, d), span, mat in ROBOT_BLOCKS:
        b = arm.data.bones[bone]
        head, tail = b.head_local, b.tail_local
        axis = tail - head
        length = axis.length * span
        rot = axis.to_track_quat("Z", "Y").to_euler()
        block(bone, (w, d, length), (head + tail) / 2, mat, rot, radius=min(w, d, length) * 0.3)
    head = arm.data.bones["Head"]
    hc = (head.head_local + head.tail_local) / 2
    block("Head", (0.24, 0.21, 0.2), hc + Vector((0, 0, 0.02)), "body", radius=0.05)
    block("Head", (0.17, 0.02, 0.1), hc + Vector((0, -0.105, 0.03)), "screen", radius=0.008)
    block("Head", (0.03, 0.03, 0.06), hc + Vector((0, 0, 0.15)), "joint", radius=0.01)
    for side, s in (("l", 1), ("r", -1)):
        f = arm.data.bones[f"foot_{side}"]
        block(f"foot_{side}", (0.11, 0.27, 0.07), (f.head_local.x, f.head_local.y - 0.03, 0.045), "joint", radius=0.025)
    block("spine_03", (0.22, 0.02, 0.14), (0, arm.data.bones["spine_03"].head_local.y - 0.115, 1.43), M["shirt"], radius=0.008)


# ---------- layout: where every instance goes ----------

# Zones the app reports an agent or user as being in: Blender XY rectangles (x0, x1, y0, y1).
ZONES = {"lounge": (X0, -0.6, Y0, YM), "reception": (-0.6, X1, Y0, YM),
         "workspace": (X0, XM, YM, Y1), "meeting_room": (XM, X1, YM, Y1)}
# Where an avatar sits on a seating prop: local (x, y) offsets from the prop origin.
SEATS = {"SM_TaskChair": [(0, 0)], "SM_MeetingChair": [(0, 0)], "SM_LoungeChair": [(0, 0.03)],
         "SM_Sofa": [(-0.68, 0.08), (0, 0.08), (0.68, 0.08)]}


def to_three(x, y, z):
    """three.js is Y-up: (x, y, z) -> (x, z, -y); a turn about Blender Z is the same turn about three's Y."""
    return [round(x, 4), round(z, 4), round(-y, 4)]


def zone_of(x, y):
    return next(n for n, (x0, x1, y0, y1) in ZONES.items() if x0 <= x <= x1 and y0 <= y <= y1)


def layout():
    P = []

    def add(prop, x, y, z=0.0, rz=0.0):
        P.append((prop, (x, y, z), rz))

    deg = math.radians
    # Lounge, foreground left.
    add("SM_Rug", -2.6, 1.2)
    add("SM_Sofa", -4.05, 1.2, rz=deg(-90))
    add("SM_CoffeeTable", -2.75, 1.15, rz=deg(90))
    add("ceramic_vase_02", -2.7, 1.5, 0.4)
    add("SM_Magazines", -2.8, 0.8, 0.4, deg(12))
    add("SM_LoungeChair", -1.3, 0.35, rz=deg(100))
    add("SM_LoungeChair", -1.45, 1.9, rz=deg(70))
    # Two benches of two workstations; chairs on the camera side, screens facing them.
    rng = random.Random(5)
    for by in (4.3, 6.7):
        bx = -0.5
        add("SM_Bench", bx, by)
        for i, cx in enumerate((bx - 0.85, bx + 0.85)):
            side = -1 if i == 0 else 1
            add("SM_Monitor", cx, by + 0.17, 0.74)
            add("SM_KeyboardMouse", cx - 0.05, by - 0.13, 0.74)
            add("SM_DeskLamp", cx + side * 0.62, by + 0.25, 0.74, deg(rng.uniform(-20, 20)))
            add("SM_Pedestal", cx + side * 0.5, by + 0.05)
            add("SM_TaskChair", cx - 0.05, by - 0.5)  # pulled in: a seated agent's hands reach the keyboard
        add("SM_Notebook", bx - 0.45, by - 0.2, 0.74, deg(18))
        add("potted_plant_04", bx - 0.12, by + 0.22, 0.74)
        add("potted_plant_04", bx + 0.16, by + 0.12, 0.74, deg(60))
    # Back wall storage with fabric panels and plants on top.
    add("SM_StorageWall", -0.8, 9.35)
    for x in (-2.15, -0.8, 0.55):
        add("SM_AcousticPanel", x, 9.6, 1.25)
    add("calathea_orbifolia_01_a", -2.35, 9.3, 1.165)
    add("calathea_orbifolia_01_b", 0.85, 9.3, 1.165)
    # Big plants by the window and in the back corner.
    add("pachira_aquatica_01_d", -3.85, 3.2)
    add("pachira_aquatica_01_c", -3.9, 8.7, rz=deg(40))
    add("pachira_aquatica_01_d", 1.95, 9.0, rz=deg(120))
    # Meeting room.
    add("SM_MeetingTable", 4.75, 6.3, rz=deg(90))
    for y in (5.2, 5.95, 6.7, 7.45):
        add("SM_MeetingChair", 3.8, y, rz=deg(-90 + rng.uniform(-12, 12)))
        add("SM_MeetingChair", 5.7, y, rz=deg(90 + rng.uniform(-12, 12)))
    add("SM_Bookshelf", 6.8, 3.2, rz=deg(-90))
    add("SM_Bookshelf", 3.4, 2.78, rz=deg(180))
    add("SM_Sideboard", 6.75, 8.3, rz=deg(-90))
    add("SM_TV", 7.0, 8.3, 1.5, deg(-90))
    add("potted_plant_04", 6.75, 9.05, 0.68)
    return P


# ---------- export, lights, render ----------

def export(col):
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[col.name]
    path = os.path.join(KIT, "items", col.name, col.name + ".glb")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # Web-ready: Draco meshes + WebP textures (three.js: useGLTF decodes Draco out of the box).
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_active_collection=True, export_apply=True,
                              export_draco_mesh_compression_enable=True, export_image_format="WEBP",
                              export_image_quality=85)
    return path


def tris(col):
    dg = bpy.context.evaluated_depsgraph_get()
    n = 0
    for o in col.all_objects:
        if o.type == "MESH":
            ev = o.evaluated_get(dg)
            me = ev.to_mesh()
            me.calc_loop_triangles()
            n += len(me.loop_triangles)
            ev.to_mesh_clear()
    return n


def lamp(col, kind, name, loc, energy, color, rot=(0, 0, 0), **props):
    ld = bpy.data.lights.new(name, kind)
    ld.energy, ld.color = energy, color
    for k, v in props.items():
        setattr(ld, k, v)
    o = bpy.data.objects.new(name, ld)
    o.location, o.rotation_euler = loc, rot
    col.objects.link(o)


def light_and_render():
    sc = bpy.context.scene
    col = use_collection("Lights")
    sc.world = bpy.data.worlds.new("World")
    if not sc.world.node_tree:
        sc.world.use_nodes = True
    wt = sc.world.node_tree
    env = wt.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(os.path.join(ASSETS, "hotel_rooftop_balcony", "hotel_rooftop_balcony_2k.hdr"))
    mapping = wt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Rotation"].default_value = (0, 0, math.radians(HDRI_ROTATION))
    wt.links.new(wt.nodes.new("ShaderNodeTexCoord").outputs["Generated"], mapping.inputs["Vector"])
    wt.links.new(mapping.outputs["Vector"], env.inputs["Vector"])
    wt.links.new(env.outputs["Color"], wt.nodes["Background"].inputs["Color"])
    wt.nodes["Background"].inputs["Strength"].default_value = 1.2

    # Soft daylight through the windows (from -X), plus the ceiling fixtures.
    lamp(col, "SUN", "Sun", (0, 0, 10), 2.5, (1.0, 0.96, 0.9), rot=(math.radians(58), 0, math.radians(-90)),
         angle=math.radians(4))
    for x, y in DOWNLIGHTS:
        lamp(col, "SPOT", "Downlight", (x, y, H - 0.02), 45, (1.0, 0.92, 0.82), spot_size=math.radians(110),
             spot_blend=0.7, shadow_soft_size=0.03)
    for y in SLOT_Y:
        lamp(col, "AREA", "LedLine", ((CX0 + CX1) / 2, y, H + COFFER_UP - 0.02), 110, (1.0, 0.96, 0.9),
             shape="RECTANGLE", size=CX1 - CX0 - 0.8, size_y=0.02)
    for x, y in SPOTS:
        lamp(col, "SPOT", "CofferSpot", (x, y, H + COFFER_UP - 0.02), 12, (1.0, 0.92, 0.82),
             spot_size=math.radians(45), spot_blend=0.5, shadow_soft_size=0.02)

    cam = bpy.data.objects.new("CAM_Reference", bpy.data.cameras.new("CAM_Reference"))
    cam.data.lens = 20
    cam.location = (1.0, -2.6, 1.55)
    cam.rotation_euler = (Vector((-0.7, 9.6, 1.3)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    col.objects.link(cam)
    sc.camera = cam

    sc.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.refresh_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = "GPU"
    except Exception as e:  # CPU still renders, just slower
        print("GPU unavailable, rendering on CPU:", e)
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = 1600, 900
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.exposure = EXPOSURE
    sc.render.filepath = os.path.join(OUT, "preview_office.png")
    bpy.ops.render.render(write_still=True)


HDRI_ROTATION, EXPOSURE, SAMPLES = 180, -1.3, 160

BUILDERS = {
    "SM_Bench": build_bench, "SM_Pedestal": build_pedestal, "SM_Monitor": build_monitor,
    "SM_KeyboardMouse": build_keyboard_mouse, "SM_DeskLamp": build_desk_lamp, "SM_Notebook": build_notebook,
    "SM_TaskChair": build_task_chair, "SM_Sofa": build_sofa, "SM_LoungeChair": build_lounge_chair,
    "SM_CoffeeTable": build_coffee_table, "SM_Magazines": build_magazines, "SM_Rug": build_rug,
    "SM_StorageWall": build_storage_wall, "SM_AcousticPanel": build_acoustic_panel,
    "SM_MeetingTable": build_meeting_table, "SM_MeetingChair": build_meeting_chair, "SM_TV": build_tv,
    "SM_Sideboard": build_sideboard, "SM_Bookshelf": build_bookshelf,
}
MODELS = ("pachira_aquatica_01", "calathea_orbifolia_01", "potted_plant_04", "ceramic_vase_02")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    M.update(
        oak=material("MI_Oak", tex="oak_veneer_01"),
        walnut=material("MI_Walnut", tex="american_walnut_veneer"),
        floor=material("MI_PolishedConcrete", (0.68, 0.67, 0.65), rough=0.28),
        wall=material("MI_WallPaint", (0.6, 0.59, 0.57), rough=0.85),
        ceiling=material("MI_Ceiling", (0.84, 0.84, 0.82), rough=0.9),
        fabric_raft=pattern_material(  # perforated acoustic fabric: dark dots on warm grey
            "MI_AcousticRaft", lambda i, j: (0.55, 0.53, 0.5, 1) if (i % 8 - 3.5) ** 2 + (j % 8 - 3.5) ** 2 < 3
            else (0.72, 0.7, 0.66, 1), rough=0.95, sheen=0.3),
        chair_weave=pattern_material(  # open mesh weave: threads opaque, holes cut out
            "MI_ChairWeave", lambda i, j: (0.03, 0.03, 0.033, 1) if i % 8 < 3 or j % 8 < 3 else (0, 0, 0, 0),
            rough=0.6, sheen=0.2, clip=True),
        fabric_panel=material("MI_FabricPanel", (0.66, 0.64, 0.6), rough=0.95, sheen=0.3),
        frame=material("MI_FrameDarkGrey", (0.12, 0.125, 0.13), rough=0.4, metal=0.6),
        glass=material("MI_Glass", (0.04, 0.05, 0.05), rough=0.02, alpha=0.12),
        led=material("MI_LedSlot", (1, 0.97, 0.92), emit=(1, 0.96, 0.9), emit_strength=15),
        downlight=material("MI_Downlight", (1, 0.95, 0.9), emit=(1, 0.93, 0.85), emit_strength=20),
        lamp_glow=material("MI_LampGlow", (1, 0.9, 0.75), emit=(1, 0.88, 0.7), emit_strength=4),
        black_metal=material("MI_BlackMetal", (0.02, 0.02, 0.022), rough=0.35, metal=0.9),
        plastic=material("MI_BlackPlastic", (0.015, 0.015, 0.017), rough=0.45),
        chair_mesh=material("MI_ChairMesh", (0.03, 0.03, 0.034), rough=0.75, sheen=0.2),
        chrome=material("MI_Chrome", (0.8, 0.8, 0.8), rough=0.15, metal=1.0),
        screen=material("MI_Screen", (0.005, 0.006, 0.01), rough=0.08),
        white=material("MI_WhiteMatte", (0.82, 0.82, 0.8), rough=0.4),
        notebook=material("MI_Notebook", (0.1, 0.1, 0.11), rough=0.6),
        paper=material("MI_Paper", (0.85, 0.84, 0.8), rough=0.7),
        sofa_fabric=material("MI_SofaFabric", (0.17, 0.165, 0.155), rough=0.95, sheen=0.6),
        velvet=material("MI_OliveVelvet", (0.08, 0.1, 0.03), rough=0.7, sheen=1.0),
        chair_fabric=material("MI_GreyFabric", (0.25, 0.25, 0.25), rough=0.95, sheen=0.5),
        rug=material("MI_RugBeige", (0.55, 0.51, 0.45), rough=1.0, sheen=0.4),
        binder_white=material("MI_BinderWhite", (0.8, 0.8, 0.78), rough=0.5),
        binder_grey=material("MI_BinderGrey", (0.3, 0.3, 0.31), rough=0.5),
        binder_black=material("MI_BinderBlack", (0.04, 0.04, 0.045), rough=0.5),
        book_cream=material("MI_BookCream", (0.72, 0.68, 0.6), rough=0.7),
        book_charcoal=material("MI_BookCharcoal", (0.12, 0.13, 0.15), rough=0.7),
        book_tan=material("MI_BookTan", (0.45, 0.36, 0.26), rough=0.7),
        book_sage=material("MI_BookSage", (0.33, 0.38, 0.33), rough=0.7),
        shirt=material("MI_ShirtOxford", (0.5, 0.6, 0.74), rough=0.85, sheen=0.4),
        trousers=material("MI_TrousersCharcoal", (0.05, 0.055, 0.065), rough=0.75, sheen=0.3),
        shoes=material("MI_ShoesLeather", (0.045, 0.026, 0.016), rough=0.35),
    )

    report = []
    shell = use_collection("SM_OfficeShell")
    build_shell(shell)
    report.append((shell.name, tris(shell), export(shell)))

    protos = []
    for name, build in BUILDERS.items():
        col = use_collection(name)
        build(col)
        protos.append(col)
    for asset_id in MODELS:
        protos += import_model_variants(asset_id)
    if os.path.isdir(CHAR):
        col = use_collection("CH_Agent")
        build_agent(col)
        protos.append(col)
        col = use_collection("CH_Robot")
        build_robot(col)
        protos.append(col)
    else:
        print(f"!! no character pack at {CHAR}: skipping CH_Agent (see README)")
    for col in protos:
        report.append((col.name, tris(col), export(col)))
    for col in protos:  # prototypes stay at the origin; only their instances show
        bpy.context.view_layer.layer_collection.children[col.name].exclude = True

    placed = use_collection("Layout")
    entries, seats = [], []
    for i, (prop, (x, y, z), rz) in enumerate(layout()):
        inst = bpy.data.objects.new(f"{prop}.{i:03d}", None)
        inst.instance_type, inst.instance_collection = "COLLECTION", bpy.data.collections[prop]
        inst.location, inst.rotation_euler = (x, y, z), (0, 0, rz)
        placed.objects.link(inst)
        entries.append({"prop": prop, "position": to_three(x, y, z), "rotationY": round(rz, 4)})
        for ox, oy in SEATS.get(prop, []):
            sx, sy = x + ox * math.cos(rz) - oy * math.sin(rz), y + ox * math.sin(rz) + oy * math.cos(rz)
            zone = zone_of(sx, sy)
            # Avatar transform: feet on the floor under the seat centre; the avatar faces -Y, seats face +Y.
            arz = math.atan2(math.sin(rz + math.pi), math.cos(rz + math.pi))
            seats.append({"id": f"{zone}-{sum(s['zone'] == zone for s in seats) + 1}", "zone": zone,
                          "instance": i, "position": to_three(sx, sy, z), "rotationY": round(arz, 4),
                          "_blender": (sx, sy, z, arz)})
    if "CH_Agent" in bpy.data.collections:  # preview only: in the app, agents are placed at runtime
        sx, sy, sz, arz = min((s["_blender"] for s in seats if s["zone"] == "workspace"),
                              key=lambda b: (b[0] - 1.0) ** 2 + (b[1] + 2.6) ** 2)  # seat nearest the camera
        inst = bpy.data.objects.new("CH_Agent.preview", None)
        inst.instance_type, inst.instance_collection = "COLLECTION", bpy.data.collections["CH_Agent"]
        inst.location, inst.rotation_euler = (sx, sy, sz), (0, 0, arz)
        placed.objects.link(inst)
        arm = bpy.data.objects["Agent_Armature"]
        arm.animation_data.action = bpy.data.actions["Sit_Typing"]
    for s in seats:
        del s["_blender"]
    zones = {n: {"x": [x0, x1], "z": [-y1, -y0]} for n, (x0, x1, y0, y1) in ZONES.items()}
    # Colliders (x0, x1, y0, y1) for the outer walls and the meeting-room glass; the glass door sits
    # between the partition posts either side of the handle at y = 8.2.
    door = (7.23, 8.42)
    walls = [(X0 - 0.1, X1 + 0.15, Y0 - 0.15, Y0), (X0 - 0.1, X1 + 0.15, Y1, Y1 + 0.15),
             (X0 - 0.1, X0, Y0, Y1), (X1, X1 + 0.15, Y0, Y1),
             (XM - 0.03, XM + 0.03, YM, door[0]), (XM - 0.03, XM + 0.03, door[1], Y1),
             (XM, X1, YM - 0.03, YM + 0.03)]
    walls = [{"x": [round(x0, 3), round(x1, 3)], "z": [round(-y1, 3), round(-y0, 3)]} for x0, x1, y0, y1 in walls]
    with open(os.path.join(KIT, "layout.json"), "w") as f:
        json.dump({"shell": "SM_OfficeShell", "zones": zones, "walls": walls, "seats": seats, "instances": entries},
                  f, indent=1)

    light_and_render()
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "office.blend"))

    print("\n%-26s %8s %9s" % ("asset", "tris", "glb KB"))
    for name, n, path in report:
        size = os.path.getsize(path)
        assert size > 1000, f"{path} looks empty"
        print("%-26s %8d %9.0f" % (name, n, size / 1024))
    used = {e["prop"] for e in entries}
    missing = used - {name for name, _, _ in report}
    assert not missing, f"layout uses props that were not exported: {missing}"
    assert os.path.getsize(os.path.join(OUT, "preview_office.png")) > 10_000, "preview render missing"
    if os.path.isdir(CHAR):
        want = {"Idle", "Sit_Idle", "Sit_Typing"} | ({"Walk", "Run"} if os.path.isdir(UAL) else set())
        for name in ("CH_Agent", "CH_Robot"):
            with open(os.path.join(KIT, "items", name, name + ".glb"), "rb") as f:
                f.seek(12)
                doc = json.loads(f.read(struct.unpack("<I", f.read(4))[0] + 4)[4:])
            clips = {a["name"] for a in doc["animations"]}
            assert want <= clips, f"{name}.glb lacks clips {want - clips}"
        assert "MI_ShirtOxford" in {m["name"] for m in doc["materials"]}, "CH_Robot lost its tintable chest panel"
    assert {s["zone"] for s in seats} == {"workspace", "meeting_room", "lounge"}, "seats landed in the wrong zones"
    print(f"{len(entries)} instances of {len(used)} props, {len(seats)} seats -> kit/layout.json\nOK -> {OUT}")


main()
