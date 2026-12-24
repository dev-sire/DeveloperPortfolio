export function createSnowFloor(
  flakeCanvas: HTMLCanvasElement,
  settings: Record<string, number | boolean>,
): { sweep(clientX: number, clientY: number, taken: number, dir: number): void; destroy(): void }
