"""
Head Impact Simulation Tool — FastAPI Backend
==============================================
Motoraq Official | Vehicle Interior Safety Engineering

Endpoints
---------
GET  /                          → Serve main UI
GET  /api/materials             → List available materials
POST /api/upload-stp/{part}     → Upload STP file for a component
POST /api/simulate              → Run full simulation
GET  /api/status                → Health check
"""

import os
import json
import uuid
import shutil
import traceback
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, UploadFile, File, HTTPException, Form
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from simulation.headform import HeadformConfig, ImpactSimulator, DEFAULT_HEADFORM_MASS_KG, DEFAULT_IMPACT_VELOCITY_MS
from simulation.fem_solver import (
    ComponentGeometry, solve_stresses, calculate_assembly_stiffness
)
from simulation.material_db import get_material, get_material_list, DEFAULT_MATERIALS
from simulation.stp_parser import parse_stp_to_mesh, occ_available

# ──────────────────────────────────────────────────────────────────────────────
BASE_DIR = Path(__file__).parent
UPLOAD_DIR = BASE_DIR / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

app = FastAPI(
    title="Head Impact Simulation Tool",
    description="헤드임팩트 시뮬레이션 툴 — ECE R21 / FMVSS 201U",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")

# In-memory session store (single-user tool — per-session data)
_sessions: dict = {}

# ──────────────────────────────────────────────────────────────────────────────
# Request / Response models
# ──────────────────────────────────────────────────────────────────────────────

class GeometryInput(BaseModel):
    """Manual geometry input for one component [mm]"""
    length_mm: float = Field(..., gt=0, description="Y-direction length [mm]")
    width_mm: float = Field(..., gt=0, description="X-direction width [mm]")
    height_mm: float = Field(..., gt=0, description="Z-direction height [mm]")
    thickness_mm: float = Field(..., gt=0, description="Wall/plate thickness [mm]")

class SimulationRequest(BaseModel):
    # Headform parameters
    mass_kg: float = Field(DEFAULT_HEADFORM_MASS_KG, gt=0, le=20)
    velocity_ms: float = Field(DEFAULT_IMPACT_VELOCITY_MS, gt=0, le=15)
    angle_deg: float = Field(0.0, ge=0, le=90)
    impact_pos_x: float = Field(0.0, ge=-1, le=1)
    impact_pos_y: float = Field(0.0, ge=-1, le=1)

    # Component materials
    material_armrest: str = DEFAULT_MATERIALS["armrest"]
    material_console: str = DEFAULT_MATERIALS["console"]
    material_bracket: str = DEFAULT_MATERIALS["bracket"]

    # Component geometry (mm) — used when no STP provided
    armrest: GeometryInput = GeometryInput(length_mm=400, width_mm=150, height_mm=60, thickness_mm=4)
    console: GeometryInput = GeometryInput(length_mm=300, width_mm=140, height_mm=200, thickness_mm=3)
    bracket: GeometryInput = GeometryInput(length_mm=150, width_mm=100, height_mm=5, thickness_mm=3)

    # Session ID for STP mesh lookup
    session_id: Optional[str] = None


# ──────────────────────────────────────────────────────────────────────────────
# Routes
# ──────────────────────────────────────────────────────────────────────────────

@app.get("/", response_class=HTMLResponse)
async def root():
    html_path = BASE_DIR / "static" / "index.html"
    return html_path.read_text(encoding="utf-8")


@app.get("/api/status")
async def status():
    return {
        "status": "ok",
        "occ_available": occ_available(),
        "version": "1.0.0",
    }


@app.get("/api/materials")
async def materials():
    return {"materials": get_material_list()}


@app.post("/api/upload-stp/{part}")
async def upload_stp(part: str, file: UploadFile = File(...)):
    """
    Upload a STP/STEP file for one of: armrest | console | bracket
    Returns mesh geometry JSON (if OCC available) or a status message.
    """
    if part not in ("armrest", "console", "bracket"):
        raise HTTPException(400, f"Invalid part name: {part}. Must be armrest, console, or bracket.")

    ext = Path(file.filename).suffix.lower()
    if ext not in (".stp", ".step"):
        raise HTTPException(400, "Only .stp / .step files are accepted.")

    # Save temp file
    tmp_path = UPLOAD_DIR / f"{uuid.uuid4().hex}_{part}{ext}"
    try:
        with open(tmp_path, "wb") as f:
            shutil.copyfileobj(file.file, f)

        if not occ_available():
            return JSONResponse({
                "status": "uploaded",
                "part": part,
                "filename": file.filename,
                "occ": False,
                "message": "STP 파일이 업로드되었습니다. pythonocc-core가 설치되지 않아 파일 형상은 기본 파라메트릭 모델로 대체됩니다.",
                "mesh": None,
            })

        mesh = parse_stp_to_mesh(str(tmp_path))
        if mesh and "error" not in mesh:
            return JSONResponse({
                "status": "ok",
                "part": part,
                "filename": file.filename,
                "occ": True,
                "mesh": mesh,
            })
        else:
            err = mesh.get("error", "Unknown parsing error") if mesh else "No mesh returned"
            return JSONResponse({
                "status": "partial",
                "part": part,
                "filename": file.filename,
                "occ": True,
                "message": f"STP 파싱 중 오류 발생: {err}. 기본 파라메트릭 모델을 사용합니다.",
                "mesh": None,
            })
    finally:
        if tmp_path.exists():
            tmp_path.unlink()


@app.post("/api/simulate")
async def simulate(req: SimulationRequest):
    """
    Run the full head impact simulation.
    Returns impact dynamics + stress results for all three components.
    """
    try:
        # ── Material lookup (fallback to defaults if empty) ──
        mat_arm = get_material(req.material_armrest if req.material_armrest else DEFAULT_MATERIALS["armrest"])
        mat_con = get_material(req.material_console if req.material_console else DEFAULT_MATERIALS["console"])
        mat_brk = get_material(req.material_bracket if req.material_bracket else DEFAULT_MATERIALS["bracket"])

        # ── Geometry (mm → m) ──
        geo_arm = ComponentGeometry(
            length=req.armrest.length_mm / 1000,
            width=req.armrest.width_mm / 1000,
            height=req.armrest.height_mm / 1000,
            thickness=req.armrest.thickness_mm / 1000,
        )
        geo_con = ComponentGeometry(
            length=req.console.length_mm / 1000,
            width=req.console.width_mm / 1000,
            height=req.console.height_mm / 1000,
            thickness=req.console.thickness_mm / 1000,
        )
        geo_brk = ComponentGeometry(
            length=req.bracket.length_mm / 1000,
            width=req.bracket.width_mm / 1000,
            height=req.bracket.height_mm / 1000,
            thickness=req.bracket.thickness_mm / 1000,
        )

        # ── Assembly stiffness ──
        k_total, k_arm, k_con, k_brk = calculate_assembly_stiffness(
            geo_arm, mat_arm,
            geo_con, mat_con,
            geo_brk, mat_brk,
        )

        # ── Headform configuration ──
        headform = HeadformConfig(
            mass_kg=req.mass_kg,
            velocity_ms=req.velocity_ms,
            angle_deg=req.angle_deg,
            impact_pos_x=req.impact_pos_x,
            impact_pos_y=req.impact_pos_y,
        )

        # ── Impact dynamics simulation ──
        simulator = ImpactSimulator(headform, k_total)
        impact_result = simulator.run()

        # ── Stress analysis ──
        stress_results = solve_stresses(
            peak_force_N=impact_result["peak_force_N"],
            impact_x_norm=req.impact_pos_x,
            impact_y_norm=req.impact_pos_y,
            angle_deg=req.angle_deg,
            armrest_geo=geo_arm,
            console_geo=geo_con,
            bracket_geo=geo_brk,
            mat_arm=mat_arm,
            mat_con=mat_con,
            mat_brk=mat_brk,
        )

        # ── Overall pass / fail ──
        any_failed = any(r.failed for r in stress_results)
        overall_pass = impact_result["pass"] and not any_failed

        # ── Build response ──
        return {
            "status": "ok",
            "headform": headform.to_dict(),
            "stiffness": {
                "k_total_N_m": k_total,
                "k_armrest_N_m": k_arm,
                "k_console_N_m": k_con,
                "k_bracket_N_m": k_brk,
            },
            "impact": impact_result,
            "stress": [r.to_dict() for r in stress_results],
            "overall_pass": overall_pass,
            "summary": {
                "peak_G": round(impact_result["peak_G"], 2),
                "G_limit": 64.0,
                "pass_G": impact_result["pass_G"],
                "HIC15": round(impact_result["HIC15"], 1),
                "HIC_limit": 1000,
                "pass_HIC": impact_result["pass_HIC"],
                "structural_pass": not any_failed,
                "overall_pass": overall_pass,
                "verdict": "PASS ✓" if overall_pass else "FAIL ✗",
            }
        }

    except ValueError as e:
        raise HTTPException(400, str(e))
    except Exception as e:
        tb = traceback.format_exc()
        raise HTTPException(500, f"시뮬레이션 오류: {str(e)}\n{tb}")


# ──────────────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)
