import { createContext } from "react";
import type { EnergyUnit } from "@/solver/units/energy-form";

/** The document's energy unit setting, for blocks that run their own solver worker. */
export const EnergyUnitContext = createContext<EnergyUnit>("auto");
