// SculptForge - open source digital sculpting
// SPDX-License-Identifier: GPL-3.0-or-later
//
// A model rebuilt with few, even polygons that still looks like itself: the surface from Quad Remesh (quads) or Decimate
// (triangles), a new layout, and on it the colours and maps of the original together with a normal map of the shape it
// lost. For the page's Retopologize, which has one button and no settings to try again with: it must come back with
// something for any model a browser tab can open.
#pragma once

#include "core/Mesh.h"
#include "core/QRemesh.h"

#include <functional>
#include <string>
#include <vector>

namespace sf {

struct RetopologizeOptions {
    bool quads = true;
    int polygons = 8000; // about how many, quads or triangles
    bool bake = true;    // the look and the lost shape as textures; else only the bare surface with its layout
    std::vector<QRemeshGuide> guides; // lines the rows of quads follow, in the source's space (core/QRemeshGuides.h)
};

// Fraction 0..1 of the whole job, from any thread; return false to cancel.
using RetopologizeProgress = std::function<bool(float fraction)>;

// How it went. Quad Remesh lays even rows of quads and needs a surface to lay them on: a woven seat, or a costume of
// thin layers, loses parts to it (skin showing through a cape). Then the quads are made from the triangles that follow
// the original instead (`followed`): the shape is right, the rows are not even.
struct RetopologizeReport {
    float lost = 0.0f; // the share of the original's surface the even quads lost
    bool followed = false;
};

// `source` is taken as it is shown (layers baked, looks as a texture: mergedWithLooks). False with `error` on failure or
// cancel (then `error` is "Cancelled").
bool retopologize(Mesh source, const RetopologizeOptions& options, Mesh& out, std::string& error, const RetopologizeProgress& progress = {},
                  RetopologizeReport* report = nullptr);

// The last part of it, for any new surface of `source`: a layout for `out` and, with `look`, the colours and maps of `source`
// on it together with a normal map of the shape it lost. `source` may get a texture from its paint. `lay` (optional) lays `out` out
// instead of Auto UV, for a texture of the size it is given.
using LayOut = std::function<bool(Mesh& mesh, int size, std::string& error, const RetopologizeProgress& progress)>;
bool layAndBake(Mesh& source, Mesh& out, bool look, std::string& error, const RetopologizeProgress& progress = {}, const LayOut& lay = {}, float under = 0.0f);

// Gives `mesh` the quads of `quads`, the same model from another file (one kept the quads, the other the look): its triangles are
// paired where the two halves of one of those quads are. Sizes may differ, the box around both is the measure. Returns the pairs.
size_t pairAsIn(Mesh& mesh, const Mesh& quads);

// The share (0..1) of `source`'s surface that `result` has nothing near by for, facing the same way. Near by: a little of the model's size.
// With `within`, that far, and whichever way it faces: a solid has no lining inside a coat, and misses nothing for it.
float lostSurface(const Mesh& source, const Mesh& result, float within = 0.0f);

// Pairs neighbouring triangles that make a good quad (flat, convex, corners near square), the best first.
void pairIntoQuads(Mesh& mesh);

// Orders the triangles of a bare mesh for programs that have only them to go by (a viewer drawing an FBX or a GLB finds the
// quads as two neighbours in a row): the quads first, half beside half, then the rest, no two neighbours in a row.
void quadsFirst(Mesh& mesh);

} // namespace sf
