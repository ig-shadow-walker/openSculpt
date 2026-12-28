// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// A mesh's look as one texture, for files other programs open. Vertex paint is lost on most of them (glTF's COLOR_0 is
// optional to show, and Blender, Unity and Unreal leave it out of the material), a picture on the surface never is.
//
// - boxUv: a layout made in a fraction of a second at a million triangles, where Auto UV (xatlas) takes from ten seconds
//   to minutes on a detailed sculpt. The surface is seen from the six sides of a box, cut where the side changes, and the
//   pieces are packed as rectangles. More islands and more seams than Auto UV's: for a texture that is filled from the
//   mesh, not for one somebody paints on flat.
// - paintIntoTexture: the vertex paint, on such a layout, as the texture.
// - packTextures: the textures of several meshes in one, side by side, their layouts moved along (no new layout, so
//   nothing is resampled that doesn't have to shrink, and tangent-space normal maps stay right).
#pragma once

#include "core/Mesh.h"
#include "core/Texture.h"

#include <memory>
#include <vector>

namespace sf {

constexpr int kMaxLookSize = 4096; // the largest texture made here: what browsers, phones and game engines all take

// Lays `mesh` out for a `size` x `size` texture: per triangle corner, in 0..1, nothing overlapping. `islands`: how many.
// False when there is nothing to lay out, or when so many islands had to shrink that the texture is too small for them
// (`uvs` is still filled).
bool boxUv(const Mesh& mesh, int size, std::vector<glm::vec2>& uvs, int* islands = nullptr);

// True when some point of the mesh has a colour of its own (all white is no paint).
bool hasVertexPaint(const Mesh& mesh);

// The vertex paint goes into the texture and off the points. Without a texture the mesh gets one (its own layout is used
// where the paint fits on it, else boxUv's), as large as its points need; one it has is multiplied by the paint, as it is
// shown (or left alone: PaintTexture::ignoreVertexColor), larger where the paint is finer than it. `always`: a mesh
// without paint gets a white one.
void paintIntoTexture(Mesh& mesh, bool always = false);

// The side of a texture that carries what `points` points can: 512 to kMaxLookSize.
int lookSize(size_t points);

// One texture for `parts` one after the other (as mergeMeshes puts them together), of at most `maxSize`, and the UVs that
// go with it. Every part needs a texture (paintIntoTexture). Layers are flattened. A layout that repeats its texture
// (corners outside 0..1 that no whole step brings back) is laid out anew.
struct PackedTextures {
    std::shared_ptr<PaintTexture> texture;
    std::vector<glm::vec2> uvs;
};
PackedTextures packTextures(const std::vector<const Mesh*>& parts, int maxSize = kMaxLookSize);

// mergeMeshes with the looks kept: one texture for all of them, when any part has one.
Mesh mergeWithLooks(const std::vector<const Mesh*>& parts);

} // namespace sf
