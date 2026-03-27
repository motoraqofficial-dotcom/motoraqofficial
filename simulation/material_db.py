"""
Material Property Database
Automotive interior components - typical material specifications
"""

MATERIALS = {
    # Thermoplastics (Armrest, Console Cover)
    "PP+GF20": {
        "name": "PP+GF20 (Polypropylene + 20% Glass Fiber)",
        "E": 5.0e9,          # Young's Modulus [Pa]
        "nu": 0.35,          # Poisson's ratio
        "rho": 1100,         # Density [kg/m³]
        "sigma_y": 60e6,     # Yield Strength [Pa]
        "sigma_uts": 90e6,   # Ultimate Tensile Strength [Pa]
        "color": "#D4A574",
        "type": "plastic",
    },
    "PP+GF30": {
        "name": "PP+GF30 (Polypropylene + 30% Glass Fiber)",
        "E": 7.5e9,
        "nu": 0.33,
        "rho": 1150,
        "sigma_y": 80e6,
        "sigma_uts": 115e6,
        "color": "#C49464",
        "type": "plastic",
    },
    "ABS": {
        "name": "ABS (Acrylonitrile Butadiene Styrene)",
        "E": 2.5e9,
        "nu": 0.38,
        "rho": 1050,
        "sigma_y": 45e6,
        "sigma_uts": 55e6,
        "color": "#B8B8B8",
        "type": "plastic",
    },
    "ABS+GF15": {
        "name": "ABS+GF15 (ABS + 15% Glass Fiber)",
        "E": 5.5e9,
        "nu": 0.35,
        "rho": 1200,
        "sigma_y": 75e6,
        "sigma_uts": 95e6,
        "color": "#A0A0A0",
        "type": "plastic",
    },
    "PC+ABS": {
        "name": "PC+ABS (Polycarbonate + ABS Blend)",
        "E": 3.2e9,
        "nu": 0.36,
        "rho": 1130,
        "sigma_y": 55e6,
        "sigma_uts": 65e6,
        "color": "#C8C8C8",
        "type": "plastic",
    },
    # Metals (Brackets, Mounting Hardware)
    "STEEL_S235": {
        "name": "Steel S235 (Mild Steel)",
        "E": 210e9,
        "nu": 0.30,
        "rho": 7850,
        "sigma_y": 235e6,
        "sigma_uts": 360e6,
        "color": "#7A7A7A",
        "type": "metal",
    },
    "STEEL_S355": {
        "name": "Steel S355 (High Strength Steel)",
        "E": 210e9,
        "nu": 0.30,
        "rho": 7850,
        "sigma_y": 355e6,
        "sigma_uts": 510e6,
        "color": "#6A6A6A",
        "type": "metal",
    },
    "STEEL_DC04": {
        "name": "Steel DC04 (Deep Drawing Steel)",
        "E": 210e9,
        "nu": 0.30,
        "rho": 7850,
        "sigma_y": 180e6,
        "sigma_uts": 290e6,
        "color": "#8A8A8A",
        "type": "metal",
    },
    "ALUMINUM_6061": {
        "name": "Aluminum 6061-T6",
        "E": 68.9e9,
        "nu": 0.33,
        "rho": 2700,
        "sigma_y": 276e6,
        "sigma_uts": 310e6,
        "color": "#A8B8C8",
        "type": "metal",
    },
}

# Default material assignments per component
DEFAULT_MATERIALS = {
    "armrest": "PP+GF20",
    "console": "PP+GF30",
    "bracket": "STEEL_DC04",
}

def get_material(name: str) -> dict:
    if name not in MATERIALS:
        raise ValueError(f"Unknown material: {name}. Available: {list(MATERIALS.keys())}")
    return MATERIALS[name]

def get_material_list() -> list:
    return [{"id": k, **v} for k, v in MATERIALS.items()]
