import type {
  CadPart,
  DatasetCellMap,
  ImportedFunction,
  OrderedBlock,
  ResolvedEquation,
  SolveContext,
} from "./types";
import type { EnergyUnit } from "./units/energy-form";
import { CONSTANT_MAP } from "./units/constant-data";

// ─── Build a blank SolveContext for a given block ─────────────────────────────

export function makeContext(
  block: OrderedBlock,
  resolvedMap: ResolvedEquation[],
  cadParts: Record<string, CadPart> = {},
  importedFunctions: ImportedFunction[] = [],
  displayRaw?: string,
  datasets?: DatasetCellMap,
  energyUnit?: EnergyUnit,
): SolveContext {
  const emptyMatrix = { "0-0": 0 };
  const emptyBase: [number,number,number,number,number,number,number,number] = [0,0,0,0,0,0,0,0];

  return {
    eqId:   block.id,
    fileId: "",

    rawEquation:      block.definition.raw ?? "",
    displayRaw:       displayRaw,
    variableName:     block.definition.variableName ?? "",
    rhsString:        "",

    documentEquations: resolvedMap,
    currentBlockOrder: block.order,

    constants:         CONSTANT_MAP,
    unitList:          [],
    scaleUnits:        [],
    importedFunctions,
    cadParts,
    datasets: datasets ?? new Map(),
    energyUnit,
    displayUnit: (block.definition.displayOptions as { displayUnit?: string } | undefined)?.displayUnit,

    workingString:  block.definition.raw ?? "",
    tokens:         [],
    keyArray:       [],
    variableArray:  [],
    postfixArray:   [],

    solution: {
      real:       emptyMatrix,
      imag:       emptyMatrix,
      size:       "1x1",
      units:      block.definition.unit ?? "",
      baseUnits:  emptyBase,
      multiplier: 1,
      quantity:   "",
    },

    display: {
      equation: "",
      solution: "",
      numericalModel:  "",
      unitsModel:      "",
      dimensionsModel: "",
      quantitiesModel: "",
    },

    errors: [],
  };
}
