"""
Headform Impact Physics Model
Based on Free-Motion Headform (FMH) per:
  - FMVSS 201U (Federal Motor Vehicle Safety Standard)
  - ECE Regulation No. 21 (European standard)
  - ISO 3958

Head Injury Criterion (HIC):
  HIC15 = max[(t2-t1) * (1/(t2-t1) * integral(a dt))^2.5]  over 15ms window
  Pass criterion: HIC15 ≤ 1000
  Internal G-value pass criterion: Peak G ≤ 64G
"""

import numpy as np
from typing import Tuple

# International Standard Defaults (FMVSS 201U / ECE R21)
DEFAULT_HEADFORM_MASS_KG = 6.8          # kg  — Free-Motion Headform
DEFAULT_IMPACT_VELOCITY_MS = 6.7        # m/s — 24.1 km/h (FMVSS 201U)
DEFAULT_IMPACT_ANGLE_DEG = 0.0          # degrees from armrest rear normal
GRAVITY = 9.81                          # m/s²
G_LIMIT = 64.0                          # peak G-value pass criterion
HIC_LIMIT = 1000.0                      # HIC15 pass criterion
HEADFORM_RADIUS = 0.082                 # m — 82mm radius sphere (standard FMH)


class HeadformConfig:
    """Headform configuration parameters"""

    def __init__(
        self,
        mass_kg: float = DEFAULT_HEADFORM_MASS_KG,
        velocity_ms: float = DEFAULT_IMPACT_VELOCITY_MS,
        angle_deg: float = DEFAULT_IMPACT_ANGLE_DEG,
        impact_pos_x: float = 0.0,   # normalised -1..1 along armrest width
        impact_pos_y: float = 0.0,   # normalised -1..1 along armrest length
    ):
        if not (0 <= angle_deg <= 90):
            raise ValueError("angle_deg must be between 0 and 90 degrees")
        if mass_kg <= 0 or velocity_ms <= 0:
            raise ValueError("mass and velocity must be positive")

        self.mass_kg = mass_kg
        self.velocity_ms = velocity_ms
        self.angle_deg = angle_deg
        self.impact_pos_x = max(-1.0, min(1.0, impact_pos_x))
        self.impact_pos_y = max(-1.0, min(1.0, impact_pos_y))

    @property
    def angle_rad(self) -> float:
        return np.radians(self.angle_deg)

    @property
    def kinetic_energy_J(self) -> float:
        return 0.5 * self.mass_kg * self.velocity_ms ** 2

    def velocity_components(self) -> Tuple[float, float]:
        """Returns (normal, tangential) velocity components"""
        v_normal = self.velocity_ms * np.cos(self.angle_rad)
        v_tangential = self.velocity_ms * np.sin(self.angle_rad)
        return v_normal, v_tangential

    def to_dict(self) -> dict:
        return {
            "mass_kg": self.mass_kg,
            "velocity_ms": self.velocity_ms,
            "angle_deg": self.angle_deg,
            "impact_pos_x": self.impact_pos_x,
            "impact_pos_y": self.impact_pos_y,
            "kinetic_energy_J": self.kinetic_energy_J,
        }


class ImpactSimulator:
    """
    Spring-mass contact model for headform impact dynamics.

    Models the headform as a rigid sphere contacting a deformable structure
    represented by a spring-damper system. Uses Runge-Kutta 4th order ODE
    integration.

    Energy balance: KE_headform → strain energy in structure + damping losses
    Contact stiffness: k = (structural stiffness) derived from FEM solver
    Damping: c = 2 * zeta * sqrt(k * m), zeta ~ 0.05 for automotive plastics
    """

    DT = 1.0e-5          # 10 µs integration step
    T_MAX = 0.060        # 60 ms simulation window
    DAMPING_RATIO = 0.05 # ζ for typical plastic interior parts

    def __init__(self, headform: HeadformConfig, structural_stiffness: float):
        """
        Args:
            headform: HeadformConfig instance
            structural_stiffness: total assembly stiffness [N/m]
        """
        self.headform = headform
        self.k = structural_stiffness
        m = headform.mass_kg
        self.c = 2.0 * self.DAMPING_RATIO * np.sqrt(self.k * m)
        self.v_normal, self.v_tangential = headform.velocity_components()

    def _ode(self, state: np.ndarray) -> np.ndarray:
        """State = [x, xdot] — normal direction only"""
        x, xdot = state
        if x <= 0:
            # No contact — free flight
            xddot = 0.0
        else:
            # Contact: spring-damper force opposes motion
            F_contact = self.k * x + self.c * xdot
            xddot = -F_contact / self.headform.mass_kg
        return np.array([xdot, xddot])

    def _rk4_step(self, state: np.ndarray, dt: float) -> np.ndarray:
        k1 = self._ode(state)
        k2 = self._ode(state + 0.5 * dt * k1)
        k3 = self._ode(state + 0.5 * dt * k2)
        k4 = self._ode(state + dt * k3)
        return state + (dt / 6.0) * (k1 + 2*k2 + 2*k3 + k4)

    def run(self) -> dict:
        """
        Run impact simulation.

        Returns dict with:
          time, displacement, velocity, acceleration, force, G_value,
          peak_G, HIC15, peak_force, duration_contact_ms
        """
        n_steps = int(self.T_MAX / self.DT)
        t = np.zeros(n_steps)
        x = np.zeros(n_steps)
        xdot = np.zeros(n_steps)
        F = np.zeros(n_steps)
        acc = np.zeros(n_steps)

        state = np.array([0.0, self.v_normal])  # start at contact point

        for i in range(n_steps):
            t[i] = i * self.DT
            x[i] = state[0]
            xdot[i] = state[1]

            if x[i] > 0:
                F[i] = self.k * x[i] + self.c * xdot[i]
            else:
                F[i] = 0.0

            acc[i] = F[i] / self.headform.mass_kg  # m/s²

            state = self._rk4_step(state, self.DT)

            # Stop after headform rebounds and separates
            if i > 100 and x[i] <= 0 and xdot[i] < 0:
                t = t[:i+1]
                x = x[:i+1]
                xdot = xdot[:i+1]
                F = F[:i+1]
                acc = acc[:i+1]
                break

        G_value = acc / GRAVITY
        peak_G = float(np.max(G_value))
        peak_force = float(np.max(F))

        # Contact duration
        contact_mask = F > 0
        if np.any(contact_mask):
            t_contact = t[contact_mask]
            contact_duration_ms = (t_contact[-1] - t_contact[0]) * 1000
        else:
            contact_duration_ms = 0.0

        # HIC15 calculation over 15ms sliding window
        hic15 = self._calculate_hic(t, acc, window_ms=15)

        return {
            "time_ms": (t * 1000).tolist(),
            "displacement_mm": (x * 1000).tolist(),
            "velocity_ms": xdot.tolist(),
            "force_N": F.tolist(),
            "acceleration_ms2": acc.tolist(),
            "G_value": G_value.tolist(),
            "peak_G": peak_G,
            "HIC15": hic15,
            "peak_force_N": peak_force,
            "contact_duration_ms": contact_duration_ms,
            "pass_G": peak_G <= G_LIMIT,
            "pass_HIC": hic15 <= HIC_LIMIT,
            "pass": peak_G <= G_LIMIT and hic15 <= HIC_LIMIT,
        }

    def _calculate_hic(self, t: np.ndarray, acc: np.ndarray, window_ms: float = 15) -> float:
        """
        HIC = max[(t2-t1) * (avg_acc)^2.5]
        Uses sliding window approach.
        """
        window_s = window_ms / 1000.0
        hic_max = 0.0
        n = len(t)

        # Stride for performance
        stride = max(1, n // 500)

        for i in range(0, n - 2, stride):
            t1 = t[i]
            # Find index for t1 + window
            j_end = min(n - 1, i + int(window_s / self.DT))
            t2 = t[j_end]
            dt = t2 - t1
            if dt < 1e-9:
                continue
            # Average acceleration in window
            avg_acc = np.trapezoid(acc[i:j_end+1], t[i:j_end+1]) / dt
            if avg_acc > 0:
                hic = dt * (avg_acc / GRAVITY) ** 2.5
                if hic > hic_max:
                    hic_max = hic

        return float(hic_max)
