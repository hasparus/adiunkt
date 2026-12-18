import { AsyncLocalStorage } from "node:async_hooks";

export type Usage = {
  calls: number;
  nano: number;
  missing: number;
  input: number;
  cached: number;
  output: number;
};
export const meter = new AsyncLocalStorage<Usage>();
export const usage = () => ({ calls: 0, nano: 0, missing: 0, input: 0, cached: 0, output: 0 });
export function addUsage(total: Usage, delta: Usage) {
  total.input += delta.input;
  total.cached += delta.cached;
  total.output += delta.output;
  total.calls += delta.calls;
  total.nano += delta.nano;
  total.missing += delta.missing;
}
