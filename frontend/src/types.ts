export type { ActiveMovement } from './generated/ActiveMovement.js';
export type { Area } from './generated/Area.js';
export type { ClientUpdate } from './generated/ClientUpdate.js';
export type { Draw } from './generated/Draw.js';
export type { DrawMode } from './generated/DrawMode.js';
export type { Initiative } from './generated/Initiative.js';
export type { InitiativeOrder } from './generated/InitiativeOrder.js';
export type { InitiativeUpdate } from './generated/InitiativeUpdate.js';
export type { InitiativeSelectionUpdate } from './generated/InitiativeSelectionUpdate.js';
export type { StartMovementRequest } from './generated/StartMovementRequest.js';
export type { CancelMovementRequest } from './generated/CancelMovementRequest.js';
export type { MapState as SharedMapState } from './generated/MapState.js';
export type { Modification } from './generated/Modification.js';
export type { MovementPoint } from './generated/MovementPoint.js';
export type { Point } from './generated/Point.js';
export type { Stats } from './generated/Stats.js';
export type { Token } from './generated/Token.js';
export type { TokenMoveCell } from './generated/TokenMoveCell.js';
export type { TokenMovePreview } from './generated/TokenMovePreview.js';

import type { Point } from './generated/Point.js';
import type { Stats } from './generated/Stats.js';
import type { Token } from './generated/Token.js';
import type { TokenMovePreview } from './generated/TokenMovePreview.js';
import type KonvaNamespace from 'konva';

export type MouseAction = 'drag' | 'defog' | 'Remove' | 'draw' | 'modifyToken';

export interface TokenImage extends Token {
    readonly img: HTMLImageElement;
    isDragging: boolean;
}

export interface TokenPulseData {
    readonly node: KonvaNamespace.Circle;
    readonly baseSize: number;
}

export interface TokenGroupData {
    readonly group: KonvaNamespace.Group;
    layer: KonvaNamespace.Layer;
    readonly cross: KonvaNamespace.Group;
    readonly pulse: KonvaNamespace.Circle;
    pulseLayer: KonvaNamespace.Layer;
}

export interface ActiveTokenMove extends TokenMovePreview {
    readonly receivedAt: number;
}

export interface GridPosition {
    readonly column: number;
    readonly row: number;
}

export interface ViewportBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface FogState {
    readonly enabled: boolean;
}

export interface DrawingState {
    readonly mode: 'Brush' | 'Erase';
    readonly color: string;
    readonly width: number;
    readonly points: readonly Point[];
}

export interface SelectionState {
    readonly tokenId: string | null;
}

export interface CameraState {
    readonly zoom: number;
    readonly offset: Point;
}

export interface InitiativeState {
    readonly order: readonly import('./generated/Initiative.js').Initiative[];
    readonly selectedTokenId: string | null;
}

export interface MapState {
    readonly tokens: ReadonlyMap<string, TokenImage>;
    readonly tokenSize: number;
    readonly gridActive: boolean;
    readonly fog: FogState;
}

export interface ApplicationState {
    readonly map: MapState;
    readonly camera: CameraState;
    readonly selection: SelectionState;
    readonly initiative: InitiativeState;
    readonly statsByTokenId: ReadonlyMap<string, Stats>;
}

export type InteractionEvent =
    | { readonly kind: 'pointer-down'; readonly position: Point }
    | { readonly kind: 'pointer-move'; readonly position: Point }
    | { readonly kind: 'pointer-up'; readonly position: Point }
    | { readonly kind: 'cancel' }
    | { readonly kind: 'action-change'; readonly action: MouseAction };
