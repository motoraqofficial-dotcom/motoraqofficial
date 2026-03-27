"""
STP/STEP File Parser
Tries to use pythonocc-core (OCC) to extract mesh data from STEP files.
Falls back gracefully to default parametric geometry if OCC is unavailable.
"""

import os
import json
import tempfile
from typing import Optional, Tuple

# Attempt to import pythonocc; mark availability
try:
    from OCC.Core.STEPControl import STEPControl_Reader
    from OCC.Core.BRep import BRep_Builder
    from OCC.Core.TopoDS import TopoDS_Compound
    from OCC.Core.BRepMesh import BRepMesh_IncrementalMesh
    from OCC.Core.TopExp import TopExp_Explorer
    from OCC.Core.TopAbs import TopAbs_FACE
    from OCC.Core.BRep import BRep_Tool
    from OCC.Core.BRepGProp import brepgprop_SurfaceProperties, brepgprop_VolumeProperties
    from OCC.Core.GProp import GProp_GProps
    from OCC.Core.BRepBndLib import brepbndlib_Add
    from OCC.Core.Bnd import Bnd_Box
    OCC_AVAILABLE = True
except ImportError:
    OCC_AVAILABLE = False


def parse_stp_to_mesh(filepath: str, linear_deflection: float = 0.5) -> Optional[dict]:
    """
    Parse a STEP file and return a mesh dict:
      {
        "vertices": [[x,y,z], ...],   # mm
        "faces":    [[i,j,k], ...],
        "bounding_box": {xmin,xmax,ymin,ymax,zmin,zmax},  # mm
        "dimensions": {length, width, height},  # mm
        "centroid": [cx, cy, cz],     # mm
      }
    Returns None if parsing fails.
    """
    if not OCC_AVAILABLE:
        return None

    try:
        reader = STEPControl_Reader()
        status = reader.ReadFile(filepath)
        if status != 1:
            return None

        reader.TransferRoots()
        shape = reader.OneShape()

        # Tessellate
        mesh = BRepMesh_IncrementalMesh(shape, linear_deflection)
        mesh.Perform()

        vertices = []
        faces = []
        v_index = 0

        explorer = TopExp_Explorer(shape, TopAbs_FACE)
        while explorer.More():
            face = explorer.Current()
            location = face.Location()
            facing, _ = BRep_Tool.Triangulation_s(face, location)

            if facing is not None:
                n_nodes = facing.NbNodes()
                n_triangles = facing.NbTriangles()

                # Collect vertices
                base_idx = v_index
                for i in range(1, n_nodes + 1):
                    node = facing.Node(i)
                    pt = node.Transformed(location.IsIdentity() and node or node.Transformed(location))
                    vertices.append([node.X() * 1000, node.Y() * 1000, node.Z() * 1000])
                    v_index += 1

                # Collect triangles
                for j in range(1, n_triangles + 1):
                    tri = facing.Triangle(j)
                    n1, n2, n3 = tri.Get()
                    faces.append([base_idx + n1 - 1, base_idx + n2 - 1, base_idx + n3 - 1])

            explorer.Next()

        if not vertices:
            return None

        # Compute bounding box
        verts = [[v[0], v[1], v[2]] for v in vertices]
        xs = [v[0] for v in verts]
        ys = [v[1] for v in verts]
        zs = [v[2] for v in verts]

        bbox = {
            "xmin": min(xs), "xmax": max(xs),
            "ymin": min(ys), "ymax": max(ys),
            "zmin": min(zs), "zmax": max(zs),
        }
        dims = {
            "length": bbox["ymax"] - bbox["ymin"],
            "width": bbox["xmax"] - bbox["xmin"],
            "height": bbox["zmax"] - bbox["zmin"],
        }
        centroid = [
            (bbox["xmin"] + bbox["xmax"]) / 2,
            (bbox["ymin"] + bbox["ymax"]) / 2,
            (bbox["zmin"] + bbox["zmax"]) / 2,
        ]

        return {
            "vertices": verts,
            "faces": faces,
            "bounding_box": bbox,
            "dimensions": dims,
            "centroid": centroid,
            "source": "occ",
        }

    except Exception as e:
        return {"error": str(e), "source": "occ_error"}


def extract_dimensions_from_mesh(mesh: dict) -> dict:
    """Extract ComponentGeometry-compatible dimensions from parsed mesh (mm→m)."""
    dims = mesh.get("dimensions", {})
    return {
        "length": dims.get("length", 400) / 1000,
        "width": dims.get("width", 150) / 1000,
        "height": dims.get("height", 60) / 1000,
        "thickness": min(dims.get("length", 400), dims.get("width", 150)) / 1000 * 0.05,
    }


def occ_available() -> bool:
    return OCC_AVAILABLE
