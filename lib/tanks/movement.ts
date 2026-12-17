// Shared by the comparison lineup and the editor. Classic leaves all three keys absent.
export const movementPresets = [
  { preferredGap: 1, pursuitMs: 2000, roamRadius: 8 },
  { preferredGap: 2, pursuitMs: 500, roamRadius: 6 },
  { preferredGap: 2, pursuitMs: 0, roamRadius: 1 },
] as const;
