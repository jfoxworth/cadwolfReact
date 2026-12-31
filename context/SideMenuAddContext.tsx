"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export interface AddItem {
  label: string;
  icon: LucideIcon;
}

export interface AddConfig {
  items: AddItem[];
  onAdd: (label: string) => void;
}

export interface SaveConfig {
  onSave: () => void;
  saving?: boolean;
}

export interface DocPropertyItem {
  label: string;
  icon: LucideIcon;
  onAction: () => void;
  /** Lights the item, for the page the user is on. */
  active?: boolean;
}

export interface DocConfig {
  items: DocPropertyItem[];
  /** "profile": the items open from the existing Profile hex and no Doc hex is added. */
  anchor?: "profile";
}

export interface ConnectConfig {
  onConnect: () => void;
}

interface SideMenuAddContextValue {
  /** True while the document page is solving with the Python solver on the user's computer: the Doc hex gets a green outline. */
  pythonActive: boolean;
  setPythonActive: (active: boolean) => void;
  addConfig: AddConfig | null;
  setAddConfig: (config: AddConfig | null) => void;
  saveConfig: SaveConfig | null;
  setSaveConfig: (config: SaveConfig | null) => void;
  docConfig: DocConfig | null;
  setDocConfig: (config: DocConfig | null) => void;
  connectConfig: ConnectConfig | null;
  setConnectConfig: (config: ConnectConfig | null) => void;
}

const SideMenuAddContext = createContext<SideMenuAddContextValue>({
  pythonActive: false,
  setPythonActive: () => {},
  addConfig: null,
  setAddConfig: () => {},
  saveConfig: null,
  setSaveConfig: () => {},
  docConfig: null,
  setDocConfig: () => {},
  connectConfig: null,
  setConnectConfig: () => {},
});

export function SideMenuAddProvider({ children }: { children: ReactNode }) {
  const [addConfig, setAddConfig] = useState<AddConfig | null>(null);
  const [saveConfig, setSaveConfig] = useState<SaveConfig | null>(null);
  const [docConfig, setDocConfig] = useState<DocConfig | null>(null);
  const [connectConfig, setConnectConfig] = useState<ConnectConfig | null>(null);
  const [pythonActive, setPythonActive] = useState(false);
  return (
    <SideMenuAddContext.Provider value={{ pythonActive, setPythonActive, addConfig, setAddConfig, saveConfig, setSaveConfig, docConfig, setDocConfig, connectConfig, setConnectConfig }}>
      {children}
    </SideMenuAddContext.Provider>
  );
}

export function useSideMenuAdd() {
  return useContext(SideMenuAddContext);
}
