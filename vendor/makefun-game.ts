// Local shim created for this offline build.
// This is NOT copied from any make.fun kit; it only provides the small
// constants/helpers that main.ts needs so the build stays self-contained.

export const GAME_NAME: string = "Emberfall Survival";

export function buildBanner(): string {
  return "Building " + GAME_NAME + " static files...";
}
