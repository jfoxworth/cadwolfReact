import { StateGraph, StateSchema, START, END } from "@langchain/langgraph";
import { z } from "zod";
import { lookupMaterial } from "@/agents/partAgentTools";
import { evaluateSolution } from "@/app/api/chat/documentBuild";
import { db } from "@/utils/db";

const State = new StateSchema({ query: z.string(), material: z.string().optional(), users: z.number().optional(), solverLoaded: z.boolean().optional() });

export const graph = new StateGraph(State)
  .addNode("lookup", (s) => ({ material: lookupMaterial(s.query).slice(0, 120), solverLoaded: typeof evaluateSolution === "function" }))
  .addNode("count", async () => ({ users: await db.user.count() }))
  .addEdge(START, "lookup").addEdge("lookup", "count").addEdge("count", END)
  .compile();
