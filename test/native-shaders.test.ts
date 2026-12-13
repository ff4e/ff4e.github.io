/**
 * The native host's two shader sources stay one set: shaders.metal (Apple, MSL) and its Vulkan
 * twin shaders.glsl (Android TV, compiled per entry point by native/CMakeLists.txt). A Metal
 * entry point with no GLSL section, or one CMake does not compile, would fail only on a TV, at
 * start, with "no SPIR-V module" — so the three lists are held equal here.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../native/${path}`, import.meta.url), 'utf8');

describe('native shaders', () => {
  it('has a GLSL section and a CMake entry for every Metal entry point', () => {
    const metal = [...read('host/shaders.metal').matchAll(/^(?:vertex|fragment) \w+ (\w+)\(/gm)].map((m) => m[1]).sort();
    const glsl = [...read('host/shaders.glsl').matchAll(/^#if defined\((\w+)\)$/gm)].map((m) => m[1]!.toLowerCase()).sort();
    const cmake = [...(/foreach\(entry ([^)]*)\)/.exec(read('CMakeLists.txt'))?.[1] ?? '').matchAll(/(\w+):(vert|frag)/g)]
      .map((m) => m[1]).sort();
    expect(metal.length).toBeGreaterThan(0);
    expect(glsl).toEqual(metal);
    expect(cmake).toEqual(metal);
  });
});
