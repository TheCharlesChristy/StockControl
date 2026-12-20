/**
 * A van is a place stock sits that belongs to the engineers who drive it. It
 * has no map shape; what makes it useful is the level each part should usually
 * be at, so the gap to that level is what an engineer asks the office to top up.
 */

export interface VanDriverView {
  readonly userId: string;
  readonly displayName: string;
}

export interface VanSummaryView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly drivers: readonly VanDriverView[];
  /** How many different parts it holds right now. */
  readonly partsCount: number;
  /** How many parts are below the level the van should hold. */
  readonly belowLevelCount: number;
  /** When stock last arrived from a store, or null if it never has. */
  readonly lastTopUpAt: string | null;
}

/** One part on a van: what it holds, and what it should hold if a level is set. */
export interface VanLineView {
  readonly itemId: string;
  readonly itemReference: string;
  readonly itemName: string;
  readonly unit: string;
  readonly quantity: string;
  readonly level: string | null;
  /** How many more it takes to reach the level; "0" when it is at or above it. */
  readonly shortfall: string;
  readonly belowLevel: boolean;
}

export interface VanDetailView extends VanSummaryView {
  readonly lines: readonly VanLineView[];
}

export interface VanListResponse {
  readonly vans: readonly VanSummaryView[];
}

export interface VanResponse {
  readonly van: VanDetailView;
}

export interface CreateVanRequest {
  readonly name: string;
  /** Start from another van's usual levels, which can be edited afterwards. */
  readonly copyLevelsFromVanId?: string | null;
}

export interface UpdateVanRequest {
  readonly name?: string;
  readonly isActive?: boolean;
}

export interface SetVanDriversRequest {
  readonly userIds: readonly string[];
}

export interface VanLevelInput {
  readonly itemId: string;
  /** Zero or an empty level removes the part from the van's usual list. */
  readonly level: string;
}

export interface SetVanLevelsRequest {
  readonly levels: readonly VanLevelInput[];
}

/** Most parts a van's usual list can hold, so one request stays a sensible size. */
export const MAX_VAN_LEVELS = 200;
