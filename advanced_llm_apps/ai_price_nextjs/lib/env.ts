export type Env = "prod" | "sim";
export function isEnv(v: unknown): v is Env {
  return v === "prod" || v === "sim";
}
