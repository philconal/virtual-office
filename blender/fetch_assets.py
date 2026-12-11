"""Download the CC0 Poly Haven assets the office props use into blender/assets/ (gitignored).

    python3 blender/fetch_assets.py
"""
import json
import os
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
DEST = os.path.join(HERE, "assets")
API = "https://api.polyhaven.com/files/"
UA = {"User-Agent": "virtual-office-asset-fetch/0.1"}

TEXTURES = ["oak_veneer_01", "american_walnut_veneer"]
MODELS = ["pachira_aquatica_01", "calathea_orbifolia_01", "potted_plant_04", "ceramic_vase_02"]
HDRIS = {"hotel_rooftop_balcony": "2k"}  # seen through the windows, so a bit sharper


def fetch(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r:
        return r.read()


def save(url, path):
    if os.path.exists(path):
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = fetch(url)
    with open(path + ".part", "wb") as f:
        f.write(data)
    os.replace(path + ".part", path)  # no half-written files on interrupt
    print("  ", os.path.relpath(path, HERE))


def files(asset_id):
    return json.loads(fetch(API + asset_id))


for a in TEXTURES:
    f = files(a)
    for kind, key in (("diff", "Diffuse"), ("rough", "Rough"), ("nor_gl", "nor_gl")):
        save(f[key]["1k"]["jpg"]["url"], os.path.join(DEST, a, f"{a}_{kind}_1k.jpg"))

for a in MODELS:
    g = files(a)["gltf"]["1k"]["gltf"]
    save(g["url"], os.path.join(DEST, a, f"{a}_1k.gltf"))
    for rel, inc in g.get("include", {}).items():
        save(inc["url"], os.path.join(DEST, a, rel))

for a, res in HDRIS.items():
    save(files(a)["hdri"][res]["hdr"]["url"], os.path.join(DEST, a, f"{a}_{res}.hdr"))

print("assets ready in", DEST)
