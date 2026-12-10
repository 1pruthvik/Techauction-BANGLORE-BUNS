import { Injectable, signal } from '@angular/core';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FURNITURE_SPECS, MODEL_FILES, type FurnitureKind } from './furnish';

/**
 * Cached glTF furniture.
 *
 * Each Kenney model is normalised once into a real-world footprint
 * (`FURNITURE_SPECS`), its pivot moved to the centre of the base, and its
 * materials tuned for the studio lighting. Instances are cheap clones that
 * share geometry and materials, so a fully furnished duplex adds a few dozen
 * draw calls and no extra GPU memory.
 */
/**
 * Some Kenney pieces are authored at inconsistent relative scales. For these
 * the height is the honest reference dimension, so they are fitted to the room
 * rather than shrunk to fit their own bounding box.
 */
const FIT_HEIGHT: Partial<Record<FurnitureKind, true>> = {
  bookcase: true,
  fridge: true,
  cabinet: true,
  stove: true,
  sink: true,
  nightstand: true,
};

@Injectable({ providedIn: 'root' })
export class ModelLibrary {
  /** Bumps whenever a template finishes loading so the scene can rebuild. */
  readonly version = signal(0);
  readonly failed = signal<string[]>([]);

  private loader = new GLTFLoader();
  private cache = new Map<FurnitureKind, Promise<THREE.Group | null>>();
  private templates = new Map<FurnitureKind, THREE.Group>();

  ready(kind: FurnitureKind): boolean {
    return this.templates.has(kind);
  }

  instantiate(kind: FurnitureKind): THREE.Group | null {
    const template = this.templates.get(kind);
    if (!template) return null;
    const clone = template.clone(true);
    clone.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = kind !== 'rug';
        mesh.receiveShadow = true;
        mesh.userData['shared'] = true;
      }
    });
    return clone;
  }

  preload(kinds: Iterable<FurnitureKind>): void {
    for (const kind of kinds) void this.load(kind);
  }

  load(kind: FurnitureKind): Promise<THREE.Group | null> {
    const existing = this.cache.get(kind);
    if (existing) return existing;
    const url = new URL(`models/${MODEL_FILES[kind]}`, document.baseURI).href;
    const promise = this.loader
      .loadAsync(url)
      .then((gltf) => {
        const template = this.normalize(gltf.scene, kind);
        this.templates.set(kind, template);
        this.version.update((v) => v + 1);
        return template;
      })
      .catch((err: unknown) => {
        console.warn(`Furniture model ${kind} failed to load`, err);
        this.failed.update((list) => (list.includes(kind) ? list : [...list, kind]));
        return null;
      });
    this.cache.set(kind, promise);
    return promise;
  }

  private normalize(scene: THREE.Object3D, kind: FurnitureKind): THREE.Group {
    const spec = FURNITURE_SPECS[kind];
    scene.updateMatrixWorld(true);
    const raw = new THREE.Box3().setFromObject(scene);
    const size = raw.getSize(new THREE.Vector3());
    const scale = FIT_HEIGHT[kind]
      ? spec.h / Math.max(size.y, 1e-3)
      : Math.min(
          spec.w / Math.max(size.x, 1e-3),
          spec.d / Math.max(size.z, 1e-3),
          spec.h / Math.max(size.y, 1e-3),
        );
    scene.scale.setScalar(scale);
    scene.updateMatrixWorld(true);
    const fitted = new THREE.Box3().setFromObject(scene);
    const centre = fitted.getCenter(new THREE.Vector3());
    scene.position.x -= centre.x;
    scene.position.z -= centre.z;
    scene.position.y -= fitted.min.y;

    scene.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (!material) return;
      material.side = THREE.FrontSide;
      if ('roughness' in material) material.roughness = Math.min(0.95, Math.max(0.35, material.roughness ?? 0.8));
      if ('metalness' in material) material.metalness = Math.min(0.35, material.metalness ?? 0.05);
      if ('envMapIntensity' in material) material.envMapIntensity = 0.6;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    });

    const wrapper = new THREE.Group();
    wrapper.name = `furniture:${kind}`;
    wrapper.add(scene);
    return wrapper;
  }
}
