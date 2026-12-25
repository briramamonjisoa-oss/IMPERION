#!/usr/bin/env python3
"""Build a compact, reproducible geographic elevation grid from Copernicus DEM GeoTIFFs.

Requires: python -m pip install rasterio numpy
Input: one or more adjacent GLO-90 GeoTIFF tiles in EPSG:4326.
Output: versioned JSON with elevations in metres; no source rasters are modified.
"""
from __future__ import annotations

import argparse
import glob
import json
import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.merge import merge
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, calculate_default_transform, reproject


ATTRIBUTION = (
    "produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and "
    "© Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS "
    "by the European Union and ESA; all rights reserved"
)


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="GeoTIFF path or glob, e.g. 'source/*.tif'")
    parser.add_argument("--bounds", nargs=4, type=float, required=True,
                         metavar=("WEST", "SOUTH", "EAST", "NORTH"),
                         help="WGS84 pilot extent; do not cross the antimeridian")
    parser.add_argument("--resolution", type=float, default=0.05,
                         help="Output grid spacing in degrees (default: 0.05, about 5.5 km latitude)")
    parser.add_argument("--output", required=True, help="Output JSON path")
    return parser.parse_args()


def main():
    args = parse_args()
    west, south, east, north = args.bounds
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
        raise SystemExit("Invalid bounds: expected west < east and south < north in WGS84.")
    if east - west > 30 or north - south > 30:
        raise SystemExit("Pilot importer is intentionally limited to a 30° x 30° area per run.")
    if not (0.005 <= args.resolution <= 0.25):
        raise SystemExit("Resolution must be between 0.005° and 0.25°.")
    files = sorted(glob.glob(args.input))
    if not files:
        raise SystemExit(f"No GeoTIFF inputs matched: {args.input}")

    datasets = [rasterio.open(name) for name in files]
    try:
        if any(ds.crs is None for ds in datasets):
            raise SystemExit("Every input GeoTIFF must declare a CRS.")
        if any(ds.crs.to_epsg() != 4326 for ds in datasets):
            raise SystemExit("This pilot importer currently requires all source tiles in EPSG:4326.")
        if any(ds.nodata != datasets[0].nodata for ds in datasets):
            raise SystemExit("Input tiles must use the same no-data value.")
        mosaic, mosaic_transform = merge(datasets, bounds=(west, south, east, north))
        src = datasets[0]
        width = math.ceil((east - west) / args.resolution)
        height = math.ceil((north - south) / args.resolution)
        transform = from_bounds(west, south, east, north, width, height)
        destination = np.full((height, width), -9999, dtype=np.float32)
        reproject(
            source=mosaic[0],
            destination=destination,
            src_transform=mosaic_transform,
            src_crs=src.crs,
            src_nodata=src.nodata,
            dst_transform=transform,
            dst_crs="EPSG:4326",
            dst_nodata=-9999,
            resampling=Resampling.average,
        )
    finally:
        for ds in datasets:
            ds.close()

    valid = np.isfinite(destination) & (destination != -9999)
    # Store whole metres as JSON integers. Null explicitly represents missing data.
    elevations = np.where(valid, np.rint(destination), -9999).astype(np.int32)
    payload = {
        "format": "imperion-elevation-grid",
        "version": 1,
        "source": "Copernicus DEM GLO-90",
        "sourceCrs": "EPSG:4326",
        "verticalUnit": "metres",
        "bounds": {"west": west, "south": south, "east": east, "north": north},
        "resolutionDegrees": args.resolution,
        "width": width,
        "height": height,
        "rowOrder": "north-to-south",
        "noData": -9999,
        "attribution": ATTRIBUTION,
        "values": elevations.tolist(),
    }
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {width} x {height} elevation samples to {output}")
    print(f"Valid samples: {int(valid.sum())}/{valid.size}; no-data: {int((~valid).sum())}")


if __name__ == "__main__":
    main()
