import { BadRequestException } from '@nestjs/common';

export const VALID_BANDS = ['2.4 GHz', '5 GHz', '6 GHz'] as const;
export type WifiBand = (typeof VALID_BANDS)[number];

export interface RoomDto {
  id: string;
  name: string;
  x: number;
  z: number;
  w: number;
  d: number;
  floor: number;
  kind: string;
}

export interface SpotDto {
  id?: number;
  name?: string;
  x: number;
  z: number;
  floor: number;
}

export interface WifiModelDto {
  layoutId: string;
  rooms: RoomDto[];
  router: SpotDto;
  activities: SpotDto[];
  band: WifiBand;
}

export interface SaveProjectDto {
  layoutId: string;
  band: WifiBand;
  router: SpotDto;
  activities: SpotDto[];
  rooms?: RoomDto[];
  recommendation?: Record<string, unknown>;
  name?: string;
}

export interface CoverageAlertRoomDto {
  id?: string;
  name?: string;
  floor?: number;
  dbm: number;
}

export interface CoverageAlertDto {
  layoutId: string;
  coverage: number;
  rooms: CoverageAlertRoomDto[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string, maxLen = 100): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BadRequestException(`${field} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    throw new BadRequestException(`${field} must be at most ${maxLen} characters`);
  }
  return trimmed;
}

function requireFiniteNumber(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BadRequestException(`${field} must be a finite number`);
  }
  if (value < min || value > max) {
    throw new BadRequestException(`${field} must be between ${min} and ${max}`);
  }
  return value;
}

function requireFloor(value: unknown, field: string): number {
  const floor = requireFiniteNumber(value, field, 0, 10);
  if (!Number.isInteger(floor)) {
    throw new BadRequestException(`${field} must be an integer`);
  }
  return floor;
}

function parseBand(value: unknown): WifiBand {
  if (typeof value !== 'string' || !VALID_BANDS.includes(value as WifiBand)) {
    throw new BadRequestException(`band must be one of: ${VALID_BANDS.join(', ')}`);
  }
  return value as WifiBand;
}

function parseRoom(value: unknown, index: number): RoomDto {
  if (!isPlainObject(value)) {
    throw new BadRequestException(`rooms[${index}] must be an object`);
  }
  return {
    id: requireString(value.id, `rooms[${index}].id`, 64),
    name: requireString(value.name, `rooms[${index}].name`, 80),
    x: requireFiniteNumber(value.x, `rooms[${index}].x`, -50, 100),
    z: requireFiniteNumber(value.z, `rooms[${index}].z`, -50, 100),
    w: requireFiniteNumber(value.w, `rooms[${index}].w`, 0.2, 100),
    d: requireFiniteNumber(value.d, `rooms[${index}].d`, 0.2, 100),
    floor: requireFloor(value.floor, `rooms[${index}].floor`),
    kind: typeof value.kind === 'string' && value.kind.trim() ? value.kind.trim().slice(0, 32) : 'living',
  };
}

function parseSpot(value: unknown, field: string): SpotDto {
  if (!isPlainObject(value)) {
    throw new BadRequestException(`${field} must be an object`);
  }
  const spot: SpotDto = {
    x: requireFiniteNumber(value.x, `${field}.x`, -50, 100),
    z: requireFiniteNumber(value.z, `${field}.z`, -50, 100),
    floor: requireFloor(value.floor ?? 0, `${field}.floor`),
  };
  if (value.id !== undefined) {
    spot.id = requireFiniteNumber(value.id, `${field}.id`, 0, 1_000_000_000);
  }
  if (value.name !== undefined) {
    spot.name = requireString(value.name, `${field}.name`, 80);
  }
  return spot;
}

export function parseWifiModel(body: unknown): WifiModelDto {
  if (!isPlainObject(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  if (!Array.isArray(body.rooms) || body.rooms.length === 0) {
    throw new BadRequestException('rooms must be a non-empty array');
  }
  if (body.rooms.length > 50) {
    throw new BadRequestException('rooms cannot exceed 50 entries');
  }
  const activitiesRaw = body.activities ?? [];
  if (!Array.isArray(activitiesRaw)) {
    throw new BadRequestException('activities must be an array');
  }
  if (activitiesRaw.length > 50) {
    throw new BadRequestException('activities cannot exceed 50 entries');
  }

  return {
    layoutId: requireString(body.layoutId, 'layoutId', 64),
    band: parseBand(body.band),
    rooms: body.rooms.map((room, index) => parseRoom(room, index)),
    router: parseSpot(body.router, 'router'),
    activities: activitiesRaw.map((spot, index) => parseSpot(spot, `activities[${index}]`)),
  };
}

export function parseSaveProject(body: unknown): SaveProjectDto {
  if (!isPlainObject(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const activitiesRaw = body.activities ?? [];
  if (!Array.isArray(activitiesRaw) || activitiesRaw.length > 50) {
    throw new BadRequestException('activities must be an array with at most 50 entries');
  }
  const dto: SaveProjectDto = {
    layoutId: requireString(body.layoutId, 'layoutId', 64),
    band: parseBand(body.band),
    router: parseSpot(body.router, 'router'),
    activities: activitiesRaw.map((spot, index) => parseSpot(spot, `activities[${index}]`)),
  };
  if (body.rooms !== undefined) {
    if (!Array.isArray(body.rooms) || body.rooms.length > 50) {
      throw new BadRequestException('rooms must be an array with at most 50 entries');
    }
    dto.rooms = body.rooms.map((room, index) => parseRoom(room, index));
  }
  if (body.name !== undefined) {
    dto.name = requireString(body.name, 'name', 80);
  }
  if (body.recommendation !== undefined) {
    if (!isPlainObject(body.recommendation)) {
      throw new BadRequestException('recommendation must be an object');
    }
    dto.recommendation = body.recommendation;
  }
  return dto;
}

export function parseCoverageAlert(body: unknown): CoverageAlertDto {
  if (!isPlainObject(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const roomsRaw = body.rooms ?? [];
  if (!Array.isArray(roomsRaw) || roomsRaw.length > 50) {
    throw new BadRequestException('rooms must be an array with at most 50 entries');
  }
  return {
    layoutId: requireString(body.layoutId, 'layoutId', 64),
    coverage: requireFiniteNumber(body.coverage, 'coverage', 0, 100),
    rooms: roomsRaw.map((room, index) => {
      if (!isPlainObject(room)) {
        throw new BadRequestException(`rooms[${index}] must be an object`);
      }
      return {
        id: typeof room.id === 'string' ? room.id.slice(0, 64) : undefined,
        name: typeof room.name === 'string' ? room.name.slice(0, 80) : undefined,
        floor: room.floor !== undefined ? requireFloor(room.floor, `rooms[${index}].floor`) : undefined,
        dbm: requireFiniteNumber(room.dbm, `rooms[${index}].dbm`, -120, 0),
      };
    }),
  };
}
