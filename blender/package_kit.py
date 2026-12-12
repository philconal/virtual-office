"""Package the office kit for the AI-agent 3D office web app. Run after build_office.py:

    blender -b blender/out/office.blend -P blender/package_kit.py

For every item in out/kit/items/<id>/ (the .glb comes from build_office.py, the optional .ktx2.glb from
compress_kit.sh, so run that first) this adds <id>.blend (textures
packed, opens on its own), thumbnail.png (transparent) and info.json; then out/kit/manifest.json,
catalog.html and preview.png.
"""
import html
import json
import math
import os
import shutil
from collections import Counter

import bpy
from mathutils import Vector

OUT = os.path.dirname(bpy.data.filepath)
KIT = os.path.join(OUT, "kit")
ITEMS = os.path.join(KIT, "items")

CATEGORIES = {"people": "Nhân vật (avatar agent)", "architecture": "Kiến trúc", "workspace": "Khu làm việc", "lounge": "Lounge",
              "back_wall": "Tường sau", "meeting": "Phòng họp", "plants": "Cây & trang trí"}
NAMES = {  # id (Poly Haven: without the variant suffix) -> (category, Vietnamese name)
    "CH_Agent": ("people", "Nhân viên văn phòng: avatar cho AI agent"),
    "CH_Robot": ("people", "Robot trắng: avatar cho AI agent, cùng bộ xương và clip với nhân viên"),
    "SM_OfficeShell": ("architecture", "Vỏ văn phòng: sàn, tường, trần, vách kính, phòng họp"),
    "SM_Bench": ("workspace", "Bàn bench gỗ sồi 2 chỗ 3.4 m"),
    "SM_Pedestal": ("workspace", "Hộc tủ di động 2 ngăn"),
    "SM_TaskChair": ("workspace", "Ghế công thái học lưng lưới"),
    "SM_Monitor": ("workspace", "Màn hình 27\""),
    "SM_KeyboardMouse": ("workspace", "Bàn phím và chuột"),
    "SM_DeskLamp": ("workspace", "Đèn bàn"),
    "SM_Notebook": ("workspace", "Sổ tay"),
    "SM_Sofa": ("lounge", "Sofa 3 chỗ vải xám"),
    "SM_LoungeChair": ("lounge", "Ghế bành nhung xanh rêu"),
    "SM_CoffeeTable": ("lounge", "Bàn trà gỗ sồi"),
    "SM_Rug": ("lounge", "Thảm be 3.2 × 2.4 m"),
    "SM_Magazines": ("lounge", "Chồng tạp chí"),
    "SM_StorageWall": ("back_wall", "Tủ tường gỗ sồi 4 m"),
    "SM_AcousticPanel": ("back_wall", "Tấm tiêu âm treo tường"),
    "SM_MeetingTable": ("meeting", "Bàn họp gỗ óc chó 3 m"),
    "SM_MeetingChair": ("meeting", "Ghế họp bọc nỉ, chân xoay"),
    "SM_TV": ("meeting", "TV 65\" treo tường"),
    "SM_Sideboard": ("meeting", "Tủ thấp gỗ óc chó"),
    "SM_Bookshelf": ("meeting", "Kệ sách 5 tầng"),
    "pachira_aquatica_01": ("plants", "Cây kim ngân"),
    "calathea_orbifolia_01": ("plants", "Cây đuôi công"),
    "potted_plant_04": ("plants", "Chậu sen đá để bàn"),
    "ceramic_vase_02": ("plants", "Bình gốm"),
}
SOURCES = {"CH_Agent": "Quaternius Universal Base Characters, dressed + animated by blender/build_office.py",
           "CH_Robot": "blender/build_office.py, on CH_Agent's skeleton and clips"}
LICENSES = {"CH_Agent": "CC0 1.0 (quaternius.com)"}
SEATING = {"SM_TaskChair", "SM_MeetingChair", "SM_LoungeChair", "SM_Sofa"}  # their front is +Y, the rest -Y


def base_id(name):
    return name if name in NAMES else name.rsplit("_", 1)[0]


def mesh_stats(col):
    dg = bpy.context.evaluated_depsgraph_get()
    lo, hi, tris = Vector((1e9,) * 3), Vector((-1e9,) * 3), 0
    for o in col.all_objects:
        if o.type != "MESH":
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        for v in me.vertices:
            p = ev.matrix_world @ v.co
            lo, hi = Vector(map(min, lo, p)), Vector(map(max, hi, p))
        ev.to_mesh_clear()
    return lo, hi, tris


def studio(sc):
    """Neutral studio: grey world, one soft key light, transparent background."""
    vl = bpy.context.view_layer
    for lc in vl.layer_collection.children:
        lc.exclude = True
    sc.world = bpy.data.worlds.new("Studio")
    if not sc.world.node_tree:
        sc.world.use_nodes = True
    bg = sc.world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value, bg.inputs["Strength"].default_value = (0.85, 0.85, 0.85, 1), 0.35
    key = bpy.data.objects.new("Key", bpy.data.lights.new("Key", "AREA"))
    key.data.energy, key.data.size = 400, 3
    sc.collection.objects.link(key)
    cam = bpy.data.objects.new("CAM_Thumb", bpy.data.cameras.new("CAM_Thumb"))
    cam.data.lens = 50
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = 512
    sc.cycles.samples = 48
    sc.view_settings.exposure = -0.6
    return cam, key


def aim(obj, pos, target):
    obj.location = pos
    obj.rotation_euler = (target - pos).to_track_quat("-Z", "Y").to_euler()


def main():
    sc = bpy.context.scene
    cam, key = studio(sc)
    for img in bpy.data.images:  # so every per-item .blend carries its textures
        if img.type == "IMAGE" and not img.packed_file:
            img.pack()
    layout = json.load(open(os.path.join(KIT, "layout.json")))
    used = Counter(e["prop"] for e in layout["instances"])
    used[layout["shell"]] = 1
    fov = 2 * math.atan(18 / cam.data.lens)

    manifest = []
    for name in sorted(os.listdir(ITEMS)):
        col, folder = bpy.data.collections[name], os.path.join(ITEMS, name)
        lc = bpy.context.view_layer.layer_collection.children[name]
        lc.exclude = False  # excluded collections are not evaluated: no modifiers, wrong tri counts
        arm = next((o for o in col.all_objects if o.type == "ARMATURE"), None)
        if arm:  # thumbnail standing, not sitting on air
            arm.animation_data.action = bpy.data.actions["Idle"]
            sc.frame_set(1)
        lo, hi, tris = mesh_stats(col)

        # Thumbnail: 3/4 view from the item's front; the shell loses its ceiling and front wall.
        hidden = []
        if name == "SM_OfficeShell":
            for o in col.all_objects:
                b = [o.matrix_world @ Vector(c) for c in o.bound_box]
                if o.type == "MESH" and (o.name.startswith("FrontWall") or min(p.z for p in b) > 2.7):
                    o.hide_render = True
                    hidden.append(o)
        s = 1 if name in SEATING else -1
        az, el = math.radians(35), math.radians(50 if name == "SM_OfficeShell" else 22)
        d = Vector((-s * math.sin(az) * math.cos(el), s * math.cos(az) * math.cos(el), math.sin(el)))
        c, r = (lo + hi) / 2, (hi - lo).length / 2
        aim(cam, c + d * (r / math.sin(fov / 2) * 1.02), c)
        aim(key, c + Vector((-d.y, d.x, 0)) * 0.5 * r + d * 3 * r + Vector((0, 0, 2 * r)), c)
        key.data.energy = 250 * max(r, 0.4) ** 2
        sc.render.filepath = os.path.join(folder, "thumbnail.png")
        bpy.ops.render.render(write_still=True)
        lc.exclude = True
        for o in hidden:
            o.hide_render = False

        # Editable .blend with just this item in its own scene.
        item = bpy.data.scenes.new(name)
        item.collection.children.link(col)
        bpy.data.libraries.write(os.path.join(folder, name + ".blend"), {item}, fake_user=True, compress=True)
        bpy.data.scenes.remove(item)

        cat, vi = NAMES[base_id(name)]
        poly = not name.startswith(("SM_", "CH_"))
        size = hi - lo
        info = {
            "id": name, "name": vi, "category": cat,
            "glb": f"items/{name}/{name}.glb", "blend": f"items/{name}/{name}.blend",
            **({"glb_ktx2": f"items/{name}/{name}.ktx2.glb"}
               if os.path.exists(os.path.join(folder, name + ".ktx2.glb")) else {}),
            "thumbnail": f"items/{name}/thumbnail.png",
            # three.js axes: width x, height y, depth z; front is the side that faces the user/sitter.
            "size_m": {"x": round(size.x, 3), "y": round(size.z, 3), "z": round(size.y, 3)},
            "front": "-Z" if name in SEATING else "+Z",
            "tris": tris,
            **({"animations": sorted(a.name for a in bpy.data.actions), "skeleton": "Unreal mannequin (65 bones)"}
               if arm else {}), "glb_kb": round(os.path.getsize(os.path.join(folder, name + ".glb")) / 1024),
            "materials": sorted({m.name for o in col.all_objects if o.type == "MESH" for m in o.data.materials if m}),
            "used_in_layout": used[name],
            "source": SOURCES.get(name, f"Poly Haven: {base_id(name)}" if poly else "blender/build_office.py"),
            "license": LICENSES.get(name, "CC0 1.0 (polyhaven.com)" if poly else "Project-owned"),
        }
        json.dump(info, open(os.path.join(folder, "info.json"), "w"), indent=1, ensure_ascii=False)
        manifest.append(info)

    json.dump({"layout": "layout.json", "preview": "preview.png", "items": manifest},
              open(os.path.join(KIT, "manifest.json"), "w"), indent=1, ensure_ascii=False)
    shutil.copy(os.path.join(OUT, "preview_office.png"), os.path.join(KIT, "preview.png"))
    write_catalog(manifest, layout)

    assert len(manifest) == len(os.listdir(ITEMS))
    for i in manifest:
        for k in ("glb", "blend", "thumbnail"):
            assert os.path.getsize(os.path.join(KIT, i[k])) > 1000, f"{i[k]} looks empty"
    print(f"{len(manifest)} items, {sum(i['glb_kb'] for i in manifest)} KB of GLB -> {KIT}\nKIT OK")


def write_catalog(items, layout):
    e = html.escape
    sections = []
    for cat, label in CATEGORIES.items():
        cards = "".join(f"""
      <article>
        <img src="{e(i['thumbnail'])}" alt="" loading="lazy">
        <h3>{e(i['name'])}</h3>
        <code>{e(i['id'])}</code>
        <dl>
          <dt>Kích thước</dt><dd>{i['size_m']['x']} × {i['size_m']['z']} × {i['size_m']['y']} m</dd>
          <dt>Tam giác</dt><dd>{i['tris']:,}</dd>
          <dt>GLB</dt><dd>{i['glb_kb']:,} KB</dd>
          <dt>Trong layout</dt><dd>{i['used_in_layout'] or '–'}</dd>
          <dt>License</dt><dd>{e(i['license'])}</dd>
        </dl>
        <p><a href="{e(i['glb'])}" download>.glb</a> <a href="{e(i['blend'])}" download>.blend</a></p>
      </article>""" for i in items if i["category"] == cat)
        sections.append(f"<section><h2>{e(label)}</h2><div class=grid>{cards}</div></section>")
    seats = Counter(s["zone"] for s in layout["seats"])
    page = f"""<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Office kit – catalog</title>
<style>
  :root {{ color-scheme: light; font-family: -apple-system, system-ui, sans-serif; color: #24221f; background: #f4f2ee; }}
  body {{ margin: 0 auto; max-width: 1280px; padding: 32px 24px 64px; }}
  h1 {{ margin: 0 0 4px; font-size: 28px; }}
  .lead {{ margin: 0 0 20px; color: #6b665e; }}
  .hero {{ width: 100%; border-radius: 12px; display: block; }}
  h2 {{ margin: 40px 0 12px; font-size: 18px; border-bottom: 1px solid #ddd8cf; padding-bottom: 8px; }}
  .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 16px; }}
  article {{ background: #fff; border-radius: 10px; padding: 12px; box-shadow: 0 1px 2px #0001; }}
  article img {{ width: 100%; aspect-ratio: 1; object-fit: contain; background: #ebe8e2; border-radius: 6px; }}
  h3 {{ margin: 10px 0 2px; font-size: 14px; }}
  code {{ font-size: 11px; color: #8a8478; }}
  dl {{ display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 10px 0 8px; font-size: 12px; }}
  dt {{ color: #8a8478; }} dd {{ margin: 0; text-align: right; font-variant-numeric: tabular-nums; }}
  p {{ margin: 0; font-size: 12px; display: flex; gap: 12px; }}
  a {{ color: #3d6b4f; }}
</style>
</head>
<body>
  <h1>Office kit</h1>
  <p class="lead">{len(items)} mẫu · {len(layout['instances'])} vị trí đặt ·
    chỗ ngồi: {', '.join(f'{z} {n}' for z, n in seats.items())} · khu vực: {', '.join(layout['zones'])}</p>
  <img class="hero" src="preview.png" alt="Văn phòng hoàn chỉnh">
  {''.join(sections)}
</body>
</html>
"""
    open(os.path.join(KIT, "catalog.html"), "w").write(page)


main()
