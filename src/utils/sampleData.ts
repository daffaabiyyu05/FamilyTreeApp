import type { FamilyTreeState } from '../types/family';

/**
 * Generates a rich sample family tree demonstrating:
 * - Multiple generations
 * - Married, widowed, divorced, and separated unions
 * - Single-parent union
 * - Dual parentage / adoption
 */
export function createSampleFamilyTree(): FamilyTreeState {
  const now = new Date().toISOString();

  return {
    schemaVersion: '1.0.0',
    treeName: 'Mercer–Lin Family Tree',
    members: {
      'm-arthur': {
        id: 'm-arthur',
        name: 'Arthur Mercer',
        photoId: null,
        birthYear: 1938,
        deathYear: 2016,
        notes: 'Retired marine architect from Portland.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-clara': {
        id: 'm-clara',
        name: 'Clara Lin',
        photoId: null,
        birthYear: 1941,
        deathYear: null,
        notes: 'Botanist and avid watercolor painter.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-daniel': {
        id: 'm-daniel',
        name: 'Daniel Mercer',
        photoId: null,
        birthYear: 1966,
        deathYear: null,
        notes: 'High school history teacher.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-elena': {
        id: 'm-elena',
        name: 'Elena Alvarez',
        photoId: null,
        birthYear: 1968,
        deathYear: null,
        notes: 'Software engineer.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-hannah': {
        id: 'm-hannah',
        name: 'Hannah Brooks',
        photoId: null,
        birthYear: 1970,
        deathYear: null,
        notes: 'Landscape photographer.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-mei': {
        id: 'm-mei',
        name: 'Mei Mercer',
        photoId: null,
        birthYear: 1971,
        deathYear: null,
        notes: 'Pediatrician.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-lucas': {
        id: 'm-lucas',
        name: 'Lucas Mercer',
        photoId: null,
        birthYear: 1995,
        deathYear: null,
        notes: 'Civil engineer.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-sofia': {
        id: 'm-sofia',
        name: 'Sofia Mercer',
        photoId: null,
        birthYear: 2001,
        deathYear: null,
        notes: 'Adopted into the Mercer–Brooks family in 2004.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
      'm-noah': {
        id: 'm-noah',
        name: 'Noah Mercer',
        photoId: null,
        birthYear: 2003,
        deathYear: null,
        notes: 'Cellist and university student.',
        position: null,
        createdAt: now,
        updatedAt: now,
      },
    },
    unions: {
      'u-arthur-clara': {
        id: 'u-arthur-clara',
        partnerIds: ['m-arthur', 'm-clara'],
        status: 'widowed',
      },
      'u-daniel-elena': {
        id: 'u-daniel-elena',
        partnerIds: ['m-daniel', 'm-elena'],
        status: 'divorced',
      },
      'u-daniel-hannah': {
        id: 'u-daniel-hannah',
        partnerIds: ['m-daniel', 'm-hannah'],
        status: 'married',
      },
      'u-mei-single': {
        id: 'u-mei-single',
        partnerIds: ['m-mei'],
        status: 'unknown',
      },
    },
    edges: {
      'e-daniel': {
        id: 'e-daniel',
        unionId: 'u-arthur-clara',
        childId: 'm-daniel',
        type: 'descendant',
      },
      'e-mei': {
        id: 'e-mei',
        unionId: 'u-arthur-clara',
        childId: 'm-mei',
        type: 'descendant',
      },
      'e-lucas': {
        id: 'e-lucas',
        unionId: 'u-daniel-elena',
        childId: 'm-lucas',
        type: 'descendant',
      },
      'e-sofia': {
        id: 'e-sofia',
        unionId: 'u-daniel-hannah',
        childId: 'm-sofia',
        type: 'adoption',
      },
      'e-noah': {
        id: 'e-noah',
        unionId: 'u-mei-single',
        childId: 'm-noah',
        type: 'descendant',
      },
    },
  };
}
