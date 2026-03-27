"""
Simplified FEM / Analytical Stress Solver
==========================================
Models the three-component assembly using analytical beam & plate theory.

Components
----------
  1. Armrest       — Modelled as a simply-supported plate
  2. Console       — Modelled as a cantilever box-section beam
  3. Rear Bracket  — Modelled as a thin plate with bolt-hole stress concentrations

Stress output
-------------
  • Von Mises stress field on a 2-D grid for each component
  • Critical location (max stress point)
  • Safety factor vs. material yield strength
  • Failure flag (σ_vm > σ_y)

Coordinate convention
---------------------
  X → armrest width (lateral)
  Y → armrest length (fore-aft)
  Z → armrest height
  Impact direction = -Z (downward onto top surface) rotated by headform angle
"""

import numpy as np
from dataclasses import dataclass, field
from typing import Tuple, List

GRID_N = 30   # number of grid points per axis (stress map resolution)


@dataclass
class ComponentGeometry:
    """Physical dimensions of one component [all in metres]"""
    length: float    # Y-direction
    width: float     # X-direction
    height: float    # Z-direction
    thickness: float # wall/plate thickness


@dataclass
class StressResult:
    """Stress analysis result for one component"""
    name: str
    sigma_vm_grid: np.ndarray          # 2-D von Mises stress [Pa]  shape(GRID_N, GRID_N)
    sigma_vm_max: float                # peak von Mises [Pa]
    critical_x_norm: float             # normalised x of peak stress (-1..1)
    critical_y_norm: float             # normalised y of peak stress (-1..1)
    sigma_y: float                     # material yield strength [Pa]
    safety_factor: float
    failed: bool
    description: str                   # human-readable diagnosis

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "sigma_vm_grid": self.sigma_vm_grid.tolist(),
            "sigma_vm_max_MPa": self.sigma_vm_max / 1e6,
            "critical_x_norm": self.critical_x_norm,
            "critical_y_norm": self.critical_y_norm,
            "sigma_y_MPa": self.sigma_y / 1e6,
            "safety_factor": round(self.safety_factor, 3),
            "failed": self.failed,
            "description": self.description,
        }


# ──────────────────────────────────────────────────────────────────────────────
# Helper functions
# ──────────────────────────────────────────────────────────────────────────────

def _stress_concentration_factor(r: float, t: float) -> float:
    """
    Stress concentration Kt for a circular hole in a plate under tension.
    r = hole radius, t = plate half-width  (Peterson's formula)
    """
    xi = r / t
    xi = min(xi, 0.49)
    Kt = 3.0 - 3.13 * xi + 3.66 * xi**2 - 1.53 * xi**3
    return max(1.0, Kt)


def _plate_bending_stress_grid(
    F: float,       # total force [N]
    a: float,       # plate half-length [m]
    b: float,       # plate half-width [m]
    t: float,       # plate thickness [m]
    E: float,       # Young's modulus [Pa]
    nu: float,      # Poisson's ratio
    px_norm: float, # load x position normalised -1..1
    py_norm: float, # load y position normalised -1..1
    nx: int = GRID_N,
    ny: int = GRID_N,
) -> np.ndarray:
    """
    Navier series solution for a simply-supported rectangular plate
    under a point load. Returns von Mises stress on the bottom surface (MPa).

    σ_x = -E*t/2 * (∂²w/∂x²)  + ν*(∂²w/∂y²)
    σ_y = -E*t/2 * (∂²w/∂y²)  + ν*(∂²w/∂x²)
    τ_xy = -E*t/2*(1-ν) * (∂²w/∂x∂y)
    """
    D = E * t**3 / (12.0 * (1.0 - nu**2))  # flexural rigidity

    # Load point in physical coordinates (0..2a) × (0..2b)
    Lx = 2.0 * a
    Ly = 2.0 * b
    x0 = (px_norm + 1.0) / 2.0 * Lx
    y0 = (py_norm + 1.0) / 2.0 * Ly

    x_grid = np.linspace(0, Lx, nx)
    y_grid = np.linspace(0, Ly, ny)
    XX, YY = np.meshgrid(x_grid, y_grid)

    # Navier series — enough terms for convergence
    M_max = N_max = 12
    w = np.zeros((ny, nx))
    d2w_dx2 = np.zeros((ny, nx))
    d2w_dy2 = np.zeros((ny, nx))
    d2w_dxdy = np.zeros((ny, nx))

    for m in range(1, M_max + 1):
        for n in range(1, N_max + 1):
            alpha_m = m * np.pi / Lx
            beta_n = n * np.pi / Ly
            denom = D * (alpha_m**2 + beta_n**2)**2

            Amn = (4.0 * F / (Lx * Ly)) * np.sin(alpha_m * x0) * np.sin(beta_n * y0) / denom

            Xm = np.sin(alpha_m * XX)
            Yn = np.sin(beta_n * YY)

            w += Amn * Xm * Yn
            d2w_dx2 += -Amn * alpha_m**2 * Xm * Yn
            d2w_dy2 += -Amn * beta_n**2 * Xm * Yn
            d2w_dxdy += Amn * alpha_m * beta_n * np.cos(alpha_m * XX) * np.cos(beta_n * YY)

    # Stress on bottom surface
    z = -t / 2.0
    factor = -E * z / (1.0 - nu**2)
    sigma_x = factor * (d2w_dx2 + nu * d2w_dy2)
    sigma_y = factor * (d2w_dy2 + nu * d2w_dx2)
    tau_xy = E * z / (1.0 + nu) * d2w_dxdy

    # Von Mises
    sigma_vm = np.sqrt(sigma_x**2 + sigma_y**2 - sigma_x * sigma_y + 3.0 * tau_xy**2)
    return sigma_vm


def _cantilever_beam_stress_grid(
    F: float,        # transverse force [N]
    L: float,        # beam length [m]
    b: float,        # section width [m]
    h: float,        # section height [m]
    t_wall: float,   # wall thickness [m] (box section)
    load_x_norm: float,
    nx: int = GRID_N,
    ny: int = GRID_N,
) -> np.ndarray:
    """
    Box-section cantilever beam under transverse point load.
    Returns 2-D von Mises stress array (bending + shear).
    X-axis: along beam length, Y-axis: through section height.
    """
    # Second moment of area for hollow box section
    I_outer = b * h**3 / 12.0
    b_inner = max(0, b - 2 * t_wall)
    h_inner = max(0, h - 2 * t_wall)
    I = I_outer - b_inner * h_inner**3 / 12.0
    A_web = 2.0 * t_wall * h  # shear-carrying webs

    # Grid: x along length (0=root, L=tip), y along height (−h/2..h/2)
    x_arr = np.linspace(0, L, nx)   # position along beam from fixed end
    y_arr = np.linspace(-h/2, h/2, ny)
    XX, YY = np.meshgrid(x_arr, y_arr)

    # Load position (impact) mapped to x-coordinate
    x_load = (load_x_norm + 1.0) / 2.0 * L

    # Bending moment at each x: M(x) = F*(x_load - x) for x < x_load, else 0
    M = np.where(XX <= x_load, F * (x_load - XX), 0.0)

    # Shear force: V = F for x < x_load, else 0
    V = np.where(XX <= x_load, F, 0.0)

    # Bending stress
    sigma_b = M * YY / I

    # Shear stress (average over web area, zero at flanges)
    tau = V / A_web if A_web > 0 else np.zeros_like(V)

    sigma_vm = np.sqrt(sigma_b**2 + 3.0 * tau**2)
    return np.abs(sigma_vm)


def _bracket_stress_grid(
    F: float,         # force from console [N]
    L: float,         # bracket length [m]
    W: float,         # bracket width [m]
    t: float,         # bracket thickness [m]
    E: float,
    nu: float,
    n_bolts: int = 4,
    bolt_r: float = 0.006,  # 6 mm bolt radius
    nx: int = GRID_N,
    ny: int = GRID_N,
) -> np.ndarray:
    """
    Rear mounting bracket modelled as a clamped plate with bolt holes.
    Combines plate bending + stress concentration around bolt holes.
    """
    # Nominal bending stress from plate theory
    sigma_vm = _plate_bending_stress_grid(
        F, L/2, W/2, t, E, nu, 0.0, -0.5, nx, ny
    )

    # Superimpose stress concentration at bolt hole locations
    Kt = _stress_concentration_factor(bolt_r, W / 4.0)

    x_grid = np.linspace(-1, 1, nx)
    y_grid = np.linspace(-1, 1, ny)
    XX, YY = np.meshgrid(x_grid, y_grid)

    # Bolt positions (4-corner pattern normalised)
    bolt_positions = [
        (-0.7, -0.7), (0.7, -0.7), (-0.7, 0.7), (0.7, 0.7),
    ][:n_bolts]

    for bx, by in bolt_positions:
        r_field = np.sqrt((XX - bx)**2 + (YY - by)**2)
        r_norm = bolt_r / (L / 2)  # hole radius in normalised coords
        # Enhance stress near bolt holes
        influence = Kt * np.exp(-((r_field / (4.0 * r_norm))**2))
        sigma_vm = sigma_vm + sigma_vm * influence * 0.5

    return sigma_vm


# ──────────────────────────────────────────────────────────────────────────────
# Assembly Stiffness
# ──────────────────────────────────────────────────────────────────────────────

def calculate_assembly_stiffness(
    armrest_geo: ComponentGeometry, mat_arm: dict,
    console_geo: ComponentGeometry, mat_con: dict,
    bracket_geo: ComponentGeometry, mat_brk: dict,
) -> Tuple[float, float, float, float]:
    """
    Returns (k_total, k_armrest, k_console, k_bracket) [N/m].
    Series spring model: 1/k_total = 1/k1 + 1/k2 + 1/k3
    """
    # Armrest: simply-supported plate stiffness ≈ 48EI/L³ → plate formula
    # Using E*t³ / (12*(1-ν²) * α*b⁴/D) simplified
    E_arm = mat_arm["E"];  nu_arm = mat_arm["nu"]
    t_arm = armrest_geo.thickness
    a_arm = armrest_geo.width / 2;  b_arm = armrest_geo.length / 2
    D_arm = E_arm * t_arm**3 / (12.0 * (1.0 - nu_arm**2))
    k_arm = 48.0 * D_arm / (b_arm**3)   # simplified centre-load stiffness

    # Console: cantilever box beam stiffness = 3EI/L³
    E_con = mat_con["E"]; nu_con = mat_con["nu"]
    b_con = console_geo.width; h_con = console_geo.height
    t_con = console_geo.thickness; L_con = console_geo.length
    t_wall = t_con
    I_outer = b_con * h_con**3 / 12.0
    I_inner = max(0, b_con - 2*t_wall) * max(0, h_con - 2*t_wall)**3 / 12.0
    I_con = I_outer - I_inner
    k_con = 3.0 * E_con * I_con / (L_con**3)

    # Bracket: clamped plate centre-load stiffness ≈ 192 D / (L²·b²·...)
    E_brk = mat_brk["E"]; nu_brk = mat_brk["nu"]
    t_brk = bracket_geo.thickness
    a_brk = bracket_geo.width / 2; b_brk = bracket_geo.length / 2
    D_brk = E_brk * t_brk**3 / (12.0 * (1.0 - nu_brk**2))
    k_brk = 192.0 * D_brk / (a_brk * b_brk * (a_brk**2 + b_brk**2))

    # Series assembly stiffness
    k_total = 1.0 / (1.0/k_arm + 1.0/k_con + 1.0/k_brk)

    return k_total, k_arm, k_con, k_brk


# ──────────────────────────────────────────────────────────────────────────────
# Main solver entry point
# ──────────────────────────────────────────────────────────────────────────────

def solve_stresses(
    peak_force_N: float,
    impact_x_norm: float,
    impact_y_norm: float,
    angle_deg: float,
    armrest_geo: ComponentGeometry,
    console_geo: ComponentGeometry,
    bracket_geo: ComponentGeometry,
    mat_arm: dict,
    mat_con: dict,
    mat_brk: dict,
) -> List[StressResult]:
    """
    Compute stress fields for all three components.

    Force is distributed through the assembly:
      F_armrest = F_total (direct impact)
      F_console = F_total * (stiffness ratio from lever arm)
      F_bracket = F_console * (mounting load path)
    """
    angle_rad = np.radians(angle_deg)
    F_normal = peak_force_N * np.cos(angle_rad)
    F_shear = peak_force_N * np.sin(angle_rad)

    results = []

    # ── 1. ARMREST ──────────────────────────────────────────────────────────
    sigma_vm_arm = _plate_bending_stress_grid(
        F=F_normal,
        a=armrest_geo.length / 2,
        b=armrest_geo.width / 2,
        t=armrest_geo.thickness,
        E=mat_arm["E"],
        nu=mat_arm["nu"],
        px_norm=impact_x_norm,
        py_norm=impact_y_norm,
    )
    max_arm = float(np.max(sigma_vm_arm))
    idx = np.unravel_index(np.argmax(sigma_vm_arm), sigma_vm_arm.shape)
    cx_arm = (idx[1] / (GRID_N - 1)) * 2 - 1
    cy_arm = (idx[0] / (GRID_N - 1)) * 2 - 1
    sf_arm = mat_arm["sigma_y"] / max_arm if max_arm > 0 else 999
    failed_arm = max_arm > mat_arm["sigma_y"]

    if failed_arm:
        diag = f"파손 위험: 충격점 주변에서 항복 응력 초과 (σ_max={max_arm/1e6:.1f} MPa > σ_y={mat_arm['sigma_y']/1e6:.1f} MPa)"
    elif sf_arm < 1.5:
        diag = f"주의: 안전계수 {sf_arm:.2f} — 충격점 근방 응력 집중 (안전계수 1.5 미만)"
    else:
        diag = f"양호: 안전계수 {sf_arm:.2f} — 충격점 주변 구조 안전"

    results.append(StressResult(
        name="암레스트 (Armrest)",
        sigma_vm_grid=sigma_vm_arm,
        sigma_vm_max=max_arm,
        critical_x_norm=cx_arm,
        critical_y_norm=cy_arm,
        sigma_y=mat_arm["sigma_y"],
        safety_factor=sf_arm,
        failed=failed_arm,
        description=diag,
    ))

    # ── 2. CONSOLE ───────────────────────────────────────────────────────────
    # Force transferred to console = F_normal (vertical) + F_shear
    F_console = np.sqrt(F_normal**2 + F_shear**2) * 0.85  # 15% energy absorbed by armrest
    sigma_vm_con = _cantilever_beam_stress_grid(
        F=F_console,
        L=console_geo.length,
        b=console_geo.width,
        h=console_geo.height,
        t_wall=console_geo.thickness,
        load_x_norm=impact_x_norm,
    )
    max_con = float(np.max(sigma_vm_con))
    idx_c = np.unravel_index(np.argmax(sigma_vm_con), sigma_vm_con.shape)
    cx_con = (idx_c[1] / (GRID_N - 1)) * 2 - 1
    cy_con = (idx_c[0] / (GRID_N - 1)) * 2 - 1
    sf_con = mat_con["sigma_y"] / max_con if max_con > 0 else 999
    failed_con = max_con > mat_con["sigma_y"]

    if failed_con:
        diag_c = f"파손 위험: 콘솔 루트부 응력 초과 (σ_max={max_con/1e6:.1f} MPa > σ_y={mat_con['sigma_y']/1e6:.1f} MPa)"
    elif sf_con < 1.5:
        diag_c = f"주의: 콘솔-암레스트 연결부 응력 집중 — 안전계수 {sf_con:.2f}"
    else:
        diag_c = f"양호: 안전계수 {sf_con:.2f} — 콘솔 구조 안전"

    results.append(StressResult(
        name="콘솔 (Console)",
        sigma_vm_grid=sigma_vm_con,
        sigma_vm_max=max_con,
        critical_x_norm=cx_con,
        critical_y_norm=cy_con,
        sigma_y=mat_con["sigma_y"],
        safety_factor=sf_con,
        failed=failed_con,
        description=diag_c,
    ))

    # ── 3. REAR MOUNTING BRACKET ─────────────────────────────────────────────
    F_bracket = F_console * 0.90  # force reaching bracket
    sigma_vm_brk = _bracket_stress_grid(
        F=F_bracket,
        L=bracket_geo.length,
        W=bracket_geo.width,
        t=bracket_geo.thickness,
        E=mat_brk["E"],
        nu=mat_brk["nu"],
    )
    max_brk = float(np.max(sigma_vm_brk))
    idx_b = np.unravel_index(np.argmax(sigma_vm_brk), sigma_vm_brk.shape)
    cx_brk = (idx_b[1] / (GRID_N - 1)) * 2 - 1
    cy_brk = (idx_b[0] / (GRID_N - 1)) * 2 - 1
    sf_brk = mat_brk["sigma_y"] / max_brk if max_brk > 0 else 999
    failed_brk = max_brk > mat_brk["sigma_y"]

    if failed_brk:
        diag_b = f"파손 위험: 브라켓 볼트홀 주변 응력 초과 (σ_max={max_brk/1e6:.1f} MPa > σ_y={mat_brk['sigma_y']/1e6:.1f} MPa)"
    elif sf_brk < 1.5:
        diag_b = f"주의: 브라켓 볼트홀 응력 집중 — 안전계수 {sf_brk:.2f}"
    else:
        diag_b = f"양호: 안전계수 {sf_brk:.2f} — 브라켓 구조 안전"

    results.append(StressResult(
        name="리어 마운팅 브라켓 (Rear Mounting Bracket)",
        sigma_vm_grid=sigma_vm_brk,
        sigma_vm_max=max_brk,
        critical_x_norm=cx_brk,
        critical_y_norm=cy_brk,
        sigma_y=mat_brk["sigma_y"],
        safety_factor=sf_brk,
        failed=failed_brk,
        description=diag_b,
    ))

    return results
