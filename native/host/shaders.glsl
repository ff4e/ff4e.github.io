// Vulkan (SPIR-V) ports of shaders.metal, for SDL GPU's Vulkan driver (Android). Each entry
// point of the Metal file is one section here, chosen by a -D define of its name in capitals
// (native/CMakeLists.txt compiles one SPIR-V module per entry with the NDK's glslc). The
// arithmetic is shaders.metal's, line for line: read the two side by side, and change both.
//
// What differs, and only this:
//   - Nothing about y. SDL GPU flips Vulkan's viewport (a negative height, SDL_gpu_vulkan.c)
//     so that NDC +1 is the TOP row on every backend, as on Metal: the vertex shaders map
//     pixels to NDC exactly as shaders.metal's do. `gl_FragCoord` is framebuffer space, top-left
//     with centres at .5, as Metal's [[position]] is, and textures are top-down in both, so
//     every fragment shader reads exactly what its Metal twin does.
//   - Resources go where SDL GPU's Vulkan driver binds them (SDL_CreateGPUShader): a vertex
//     shader's uniform buffers in set 1; a fragment shader's samplers in set 2, its uniform
//     buffers in set 3. A Metal `texture.read` with no sampler is a combined sampler here,
//     read with `texelFetch` (SDL binds a sampler with every texture: main.c binds nearest).
//   - Uniform blocks are std140, which lays out each block exactly as the Metal struct is
//     (every member is a 4-byte scalar, a vec2 at an 8-byte offset or a vec4 at 16).
#version 450

#if defined(VS_RECT)
layout(set = 1, binding = 0, std140) uniform RectU { vec4 rect; vec2 size; vec2 _pad; } u;
void main() {
  vec2 c = vec2(gl_VertexIndex & 1, gl_VertexIndex >> 1); // triangle strip: (0,0) (1,0) (0,1) (1,1)
  vec2 p = mix(u.rect.xy, u.rect.zw, c);
  gl_Position = vec4(p.x / u.size.x * 2.0 - 1.0, 1.0 - p.y / u.size.y * 2.0, 0.0, 1.0);
}
#endif

#if defined(VS_FULL)
void main() {
  vec2 p = vec2((gl_VertexIndex == 1) ? 3.0 : -1.0, (gl_VertexIndex == 2) ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}
#endif

#if defined(FS_FILL)
layout(set = 3, binding = 0, std140) uniform FillU { vec4 color; } u;
layout(location = 0) out vec4 o;
void main() { o = vec4(u.color.rgb, 1.0); }
#endif

#if defined(FS_BG)
#define RIPPLE_GPU_SLOTS 3
layout(set = 2, binding = 0) uniform sampler2D uBg;
layout(set = 2, binding = 1) uniform sampler2D uWall;
layout(set = 2, binding = 2) uniform sampler2D uBands;
layout(set = 3, binding = 0, std140) uniform BgU {
  int scale; int bgW; int wobble; int ripN;
  float amp; float per; float phase; int zx;
  vec4 rip[RIPPLE_GPU_SLOTS];
  vec4 ripPh;
} u;
layout(location = 0) out vec4 o;
void main() {
  int x = int(gl_FragCoord.x);
  int y = int(gl_FragCoord.y);
  vec3 bg;
  if (u.wobble == 1) {
    float row = (float(y) + 0.5) / float(u.scale) - 0.5;
    float sh = u.amp * sin(row / u.per + u.phase);
    for (int i = 0; i < RIPPLE_GPU_SLOTS; i++) {
      if (i >= u.ripN) break;
      float e = (row - u.rip[i].x) / u.rip[i].y;
      sh += u.rip[i].z * exp(-0.5 * e * e) * sin(row * u.rip[i].w + u.ripPh[i]);
    }
    sh *= float(u.scale);
    float f = floor(sh);
    int s0 = clamp(x + int(f), 0, u.bgW - 1);
    int s1 = clamp(x + int(f) + 1, 0, u.bgW - 1);
    bg = mix(texelFetch(uBg, ivec2(s0, y), 0).rgb, texelFetch(uBg, ivec2(s1, y), 0).rgb, sh - f);
  } else {
    bg = texelFetch(uBg, ivec2(x, y), 0).rgb;
  }
  vec4 w = texelFetch(uWall, ivec2(x, y), 0);
  vec3 wrgb = (u.zx == 1) ? texelFetch(uBands, ivec2(y / u.scale, 0), 0).rgb : w.rgb;
  o = vec4(wrgb * w.a + bg * (1.0 - w.a), 1.0);
}
#endif

#if defined(FS_SPRITE)
layout(set = 2, binding = 0) uniform sampler2D uSprite;
layout(set = 3, binding = 0, std140) uniform SpriteU { int x; int y; int w; int mirror; } u;
layout(location = 0) out vec4 o;
void main() {
  int fx = int(gl_FragCoord.x);
  int fy = int(gl_FragCoord.y);
  int j = (u.mirror == 1) ? (u.x + u.w - 1 - fx) : (fx - u.x);
  o = texelFetch(uSprite, ivec2(j, fy - u.y), 0);
}
#endif

#if defined(FS_DISINT)
layout(set = 2, binding = 0) uniform sampler2D uSprite;
layout(set = 2, binding = 1) uniform usampler2D uRand;
layout(set = 3, binding = 0, std140) uniform DisintU { int x; int y; int scale; int nativeW; int rozpad; int _p0; int _p1; int _p2; } u;
layout(location = 0) out vec4 o;
void main() {
  int col = int(gl_FragCoord.x) - u.x;
  int row = int(gl_FragCoord.y) - u.y;
  int p = ((((row / u.scale) * u.nativeW) & 255) + col / u.scale) & 255;
  if (int(texelFetch(uRand, ivec2(p, 0), 0).r) >= u.rozpad) discard;
  o = texelFetch(uSprite, ivec2(col, row), 0);
}
#endif

#if defined(FS_MIRROR)
layout(set = 2, binding = 0) uniform sampler2D uSrc;
layout(set = 2, binding = 1) uniform sampler2D uMask;
layout(set = 3, binding = 0, std140) uniform MirrorU { int rx0; int rx1; int ry0; int ry1; int dx0; int dx1; int k; int mx; int my; int mw; int mh; int _p; } u;
layout(location = 0) out vec4 o;
void main() {
  int D = int(gl_FragCoord.x);
  int sy = int(gl_FragCoord.y);
  vec4 col = texelFetch(uSrc, ivec2(D, sy), 0);
  int my = sy - u.my;
  int mx = D - u.mx;
  if (sy >= u.ry0 && sy < u.ry1 && D >= u.dx0 && D < u.dx1 &&
      my >= 0 && my < u.mh && mx >= 0 && mx < u.mw) {
    float g = texelFetch(uMask, ivec2(mx, my), 0).r;
    int sX = u.k - D;
    if (g > 0.0 && sX >= u.rx0 && sX < u.rx1) {
      vec4 src = texelFetch(uSrc, ivec2(sX, sy), 0);
      col = vec4(g >= 1.0 ? src.rgb : src.rgb * g + col.rgb * (1.0 - g), 1.0);
    }
  }
  o = col;
}
#endif

#if defined(FS_PRESENT)
vec3 css_grade(vec3 c, vec3 g) {
  c = clamp(c * g.x + (0.5 - 0.5 * g.x), 0.0, 1.0);
  float s = g.y;
  vec3 r0 = vec3(0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s);
  vec3 r1 = vec3(0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s);
  vec3 r2 = vec3(0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s);
  c = clamp(vec3(dot(r0, c), dot(r1, c), dot(r2, c)), 0.0, 1.0);
  return clamp(c * g.z, 0.0, 1.0);
}
layout(set = 2, binding = 0) uniform sampler2D uTex;
layout(set = 3, binding = 0, std140) uniform PresentU { vec2 size; vec2 origin; vec2 footprint; int taps; int graded; vec4 grade; } u;
layout(location = 0) out vec4 o;
void main() {
  vec2 uv = (gl_FragCoord.xy - u.origin) / u.size;
  float n = float(u.taps);
  vec3 acc = vec3(0.0);
  for (int j = 0; j < u.taps; j++) {
    for (int i = 0; i < u.taps; i++) {
      vec2 off = (vec2(float(i), float(j)) + 0.5) / n - 0.5;
      acc += texture(uTex, uv + off * u.footprint).rgb;
    }
  }
  vec3 c = acc / (n * n);
  if (u.graded == 1) c = css_grade(c, u.grade.xyz);
  o = vec4(c, 1.0);
}
#endif

#if defined(FS_OVERLAY)
layout(set = 2, binding = 0) uniform sampler2D uTex;
layout(set = 3, binding = 0, std140) uniform OverlayU { vec2 origin; ivec2 size; } u;
layout(location = 0) out vec4 o;
void main() {
  ivec2 p = ivec2(floor(gl_FragCoord.xy - u.origin));
  if (p.x < 0 || p.y < 0 || p.x >= u.size.x || p.y >= u.size.y) { o = vec4(0.0); return; }
  o = texelFetch(uTex, p, 0);
}
#endif

#if defined(VS_SURF)
layout(location = 0) in vec2 inPos;
layout(location = 1) in vec2 inUv;
layout(location = 2) in vec4 inCol;
layout(location = 0) out vec2 uv;
layout(location = 1) out vec4 col;
layout(set = 1, binding = 0, std140) uniform SurfU { vec2 size; vec2 _pad; } u;
void main() {
  gl_Position = vec4(inPos.x / u.size.x * 2.0 - 1.0, 1.0 - inPos.y / u.size.y * 2.0, 0.0, 1.0);
  uv = inUv;
  col = inCol;
}
#endif

#if defined(FS_SURF)
layout(location = 0) in vec2 uv;
layout(location = 1) in vec4 col;
layout(set = 2, binding = 0) uniform sampler2D uTex;
layout(location = 0) out vec4 o;
void main() { o = texture(uTex, uv) * col; }
#endif
