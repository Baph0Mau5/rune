#!/usr/bin/env python3
"""Rune: import the drivable streets of an OpenStreetMap region file (.osm.pbf) into Rune's tiles.

Usage: roads.py <region.osm.pbf> <tiles dir> <region id> <scratch dir>

Writes the same NDJSON tiles as the Overpass fetch (see streets/common.js), replacing every tile the
region touches. Node locations go to an index file on disk for big regions, so a country or a
continent fits in a few GB of RAM. Progress goes to stdout as JSON lines:
  {"p": 0.42, "ways": 123456}   then   {"done": true, "ways": n, "tiles": n, "bbox": [s, w, n, e]}
Needs python-osmium (Arch: pacman -S python-osmium).
"""
import json, math, os, sys, threading, time
from collections import OrderedDict

import osmium

CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
           'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']
CODE = {c: i for i, c in enumerate(CLASSES)}
TILE = 0.1
MAX_OPEN = 256


def say(obj):
    sys.stdout.write(json.dumps(obj) + '\n')
    sys.stdout.flush()


class Tiles:
    """Append-only tile files, at most MAX_OPEN open at once. A tile is emptied the first time this run touches it."""

    def __init__(self, folder, src):
        self.folder, self.src = folder, src
        self.open = OrderedDict()
        self.touched = set()
        self.head = json.dumps({'v': 1, 'src': src, 'at': int(time.time() * 1000)})

    def write(self, key, line):
        f = self.open.pop(key, None)
        if f is None:
            part = os.path.join(self.folder, key + '.ndjson.part')
            if key in self.touched:
                f = open(part, 'a', encoding='utf-8')
            else:
                f = open(part, 'w', encoding='utf-8')
                f.write(self.head + '\n')
                self.touched.add(key)
            if len(self.open) >= MAX_OPEN:
                _, old = self.open.popitem(last=False)
                old.close()
        self.open[key] = f
        f.write(line)

    def close(self):
        for f in self.open.values():
            f.close()
        self.open.clear()
        # The new tiles replace the old ones only now that the whole region has been read.
        for key in self.touched:
            name = os.path.join(self.folder, key + '.ndjson')
            os.replace(name + '.part', name)


class Roads(osmium.SimpleHandler):
    def __init__(self, tiles):
        super().__init__()
        self.tiles = tiles
        self.ways = 0
        self.box = [90.0, 180.0, -90.0, -180.0]

    def way(self, w):
        hw = w.tags.get('highway')
        code = CODE.get(hw)
        if code is None or w.tags.get('area') == 'yes' or w.tags.get('access') in ('private', 'no'):
            return
        coords = []
        s, wst, n, e = 90.0, 180.0, -90.0, -180.0
        try:
            for nd in w.nodes:
                lat, lon = round(nd.lat, 7), round(nd.lon, 7)
                coords.append(lat)
                coords.append(lon)
                s, n, wst, e = min(s, lat), max(n, lat), min(wst, lon), max(e, lon)
        except osmium.InvalidLocationError:
            return  # a node outside the extract
        if len(coords) < 4:
            return
        ow = w.tags.get('oneway')
        oneway = 1 if ow in ('yes', 'true', '1') or (hw in ('motorway', 'motorway_link') and ow != 'no') or w.tags.get('junction') == 'roundabout' else -1 if ow == '-1' else 0
        name = w.tags.get('name') or w.tags.get('ref') or ''
        line = json.dumps([w.id, code, name, oneway] + coords, separators=(',', ':'), ensure_ascii=False) + '\n'
        for ty in range(math.floor(s / TILE), math.floor(n / TILE) + 1):
            for tx in range(math.floor(wst / TILE), math.floor(e / TILE) + 1):
                self.tiles.write(f'{ty}_{tx}', line)
        self.ways += 1
        b = self.box
        b[0], b[1], b[2], b[3] = min(b[0], s), min(b[1], wst), max(b[2], n), max(b[3], e)


def read_bytes():
    try:
        with open('/proc/self/io') as f:
            for l in f:
                if l.startswith('rchar:'):
                    return int(l.split()[1])
    except OSError:
        pass
    return 0


def main():
    pbf, folder, region, scratch = sys.argv[1:5]
    os.makedirs(folder, exist_ok=True)
    os.makedirs(scratch, exist_ok=True)
    size = os.path.getsize(pbf)
    tiles = Tiles(folder, 'region:' + region)
    h = Roads(tiles)
    done = threading.Event()
    base = read_bytes()

    def progress():
        while not done.wait(1.5):
            # Bytes read so far, against the file size: the file is read once, front to back.
            say({'p': min(0.99, (read_bytes() - base) / max(1, size)), 'ways': h.ways})

    threading.Thread(target=progress, daemon=True).start()
    index_file = os.path.join(scratch, f'{region.replace("/", "_")}.nodes')
    idx = f'sparse_file_array,{index_file}' if size > 1_500_000_000 else 'flex_mem'
    try:
        h.apply_file(pbf, locations=True, idx=idx)
    finally:
        done.set()
        tiles.close()
        try:
            os.remove(index_file)
        except OSError:
            pass
    say({'done': True, 'ways': h.ways, 'tiles': len(tiles.touched), 'bbox': h.box if h.ways else None})


if __name__ == '__main__':
    main()
