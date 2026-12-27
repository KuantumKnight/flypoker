// Table coordinates in the plane of the cloth. The six seats run clockwise.
export const seats = [
  { x: -2.94, z: 0, yaw: Math.PI / 2, cards: [-2.23, 0.24], stack: [-2.43, -0.45], wager: [-1.61, -0.08] },
  { x: -1.24, z: -1.56, yaw: 0.23, cards: [-1.08, -0.99], stack: [-1.83, -1.05], wager: [-1.03, -0.5] },
  { x: 1.24, z: -1.56, yaw: -0.23, cards: [1.08, -0.99], stack: [1.83, -1.05], wager: [1.03, -0.5] },
  { x: 2.94, z: 0, yaw: -Math.PI / 2, cards: [2.23, 0.24], stack: [2.43, -0.45], wager: [1.61, -0.08] },
  { x: 1.24, z: 1.56, yaw: Math.PI - 0.23, cards: [1.08, 0.99], stack: [1.83, 1.05], wager: [1.03, 0.51] },
  { x: -1.24, z: 1.56, yaw: Math.PI + 0.23, cards: [-1.08, 0.99], stack: [-1.83, 1.05], wager: [-1.03, 0.51] },
] as const;

export const straight = 1.42;
export const feltRadius = 1.84;
export const chipDiameter = 0.172;
export const chipHeight = 0.016;
export const potPosition = [0, -0.53] as const;
export type Point = readonly [number, number];
