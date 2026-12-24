import type { ExecutionContext } from "./execution-context";

// PA-03, Phase 1 section 5.7: the brand on every context a script runtime creates. It is private
// to the platform: only the script runtime brands, and modules can only ask. A copy, a literal
// or a context from createSystemContext is not branded.

const branded = new WeakSet<object>();

export function brandScriptContext(context: ExecutionContext): ExecutionContext {
  branded.add(context);
  return context;
}

/** True only for a context made by a script runtime's `createContext`. */
export function isScriptRuntimeContext(context: unknown): boolean {
  return typeof context === "object" && context !== null && branded.has(context);
}
